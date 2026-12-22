//purity:shell
import { serve as nodeServe } from "@hono/node-server";
import { Hono, type Context } from "hono";
import { serve as inngestServe } from "inngest/hono";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { api } from "./api.js";
import { sql } from "./db.js";
import { demoRoutes, isDemo } from "./demo.js";
import { functions } from "./functions.js";
import { gate, isApiPath, reference, uploadedFile, wantsJson } from "./gate.js";
import { clientRoutes } from "./routes/client.js";
import { staffRoutes } from "./routes/staff.js";
import * as store from "./store.js";
import { landing } from "./views/landing.js";
import { message } from "./views/parts.js";
import { css } from "./views/styles.js";
import { notFound, render, who } from "./web.js";
import { devStub, env, inngest, isStaff, log } from "./whisk.js";

if (process.env.SENTRY_DSN) {
  const Sentry = await import("@sentry/node");
  Sentry.init({ dsn: process.env.SENTRY_DSN, environment: process.env.WHISK_ENV });
}

const app = new Hono();

app.use("*", async (c, next) => {
  const started = Date.now();
  await next();
  const id = who(c);
  log.info({ request_id: id.requestId, method: c.req.method, path: c.req.path, status: c.res.status, audience: id.audience, ms: Date.now() - started }, "request");
});

app.get("/health", async (c) => {
  try {
    await sql`select 1`;
    return c.json({ ok: true });
  } catch (err) {
    return c.json({ ok: false, error: String(err) }, 503);
  }
});

const dist = (p: string) => new URL(p, import.meta.url);
const scripts = { proposal: await readFile(dist("./public/proposal.js")), staff: await readFile(dist("./public/staff.js")) };
const fonts = new Map(
  await Promise.all(
    [
      "figtree-latin-wght-normal.woff2",
      "figtree-latin-ext-wght-normal.woff2",
      "figtree-latin-wght-italic.woff2",
      "jetbrains-mono-latin-400-normal.woff2",
      "jetbrains-mono-latin-600-normal.woff2",
      "caveat-latin-600-normal.woff2",
      "caveat-latin-ext-600-normal.woff2",
    ].map(async (f) => [f, await readFile(dist(`./fonts/${f}`))] as const),
  ),
);

const longCache = (c: Context) => c.header("Cache-Control", "public, max-age=31536000, immutable");
app.get("/assets/app.css", (c) => (longCache(c), c.body(css, 200, { "content-type": "text/css; charset=utf-8" })));
app.get("/assets/:name{(proposal|staff)\\.js}", (c) => {
  longCache(c);
  return c.body(new Uint8Array(scripts[c.req.param("name").replace(".js", "") as keyof typeof scripts]), 200, { "content-type": "text/javascript; charset=utf-8" });
});
app.get("/assets/fonts/:file", (c) => {
  const font = fonts.get(c.req.param("file"));
  if (!font) return c.notFound();
  longCache(c);
  return c.body(new Uint8Array(font), 200, { "content-type": "font/woff2" });
});

const inngestHandler = inngestServe({ client: inngest, functions });
app.on(["GET", "POST", "PUT"], "/.whisk/inngest", (c) => inngestHandler(c));

const stubbed = devStub();
if (stubbed) {
  const dir = "/tmp/proposals-dev-storage";
  await mkdir(dir, { recursive: true });
  const file = (id: string) => `${dir}/${id.replace(/[^A-Za-z0-9_-]/g, "")}`;
  app.post("/.dev/storage/:id", async (c) => {
    const upload = uploadedFile((await c.req.parseBody()).file);
    if (!upload) return c.text("no file", 400);
    await writeFile(file(c.req.param("id")), new Uint8Array(await upload.arrayBuffer()));
    return c.body(null, 204);
  });
  app.get("/.dev/storage/:id", async (c) => {
    const data = await readFile(file(c.req.param("id"))).catch(() => undefined);
    return data ? c.body(new Uint8Array(data), 200, { "content-type": "application/octet-stream" }) : c.notFound();
  });
}

demoRoutes(app);
clientRoutes(app);

app.route("/api/v1", api);

app.use("*", async (c, next) => {
  const decision = gate({ path: c.req.path, method: c.req.method, staff: isStaff(who(c)), demo: isDemo() });
  const answers = {
    pass: () => next(),
    "demo-home": async () => c.redirect("/", 303),
    "demo-landing": async () => {
      const sample = (await store.proposals(false)).find((p) => p.status === "sent");
      return render(c, (await store.settings()).business_name, landing((await store.settings()).business_name, sample?.token));
    },
    login: async () => c.redirect(`/.whisk/login?return=${encodeURIComponent(c.req.path)}`, 302),
    "sign-in": () => render(c, "Sign in", message("Sign in to continue", "", { href: "/.whisk/login?return=/", label: "Sign in" }), { status: 403 }),
  };
  return answers[decision]();
});
staffRoutes(app);

app.notFound((c) => {
  const forApi = isApiPath(c.req.path);
  return forApi ? c.json({ error: { code: "NOT_FOUND", message: "There is no such API endpoint.", fix: "GET /api/v1 lists the endpoints." } }, 404) : notFound(c);
});

app.onError(async (err, c) => {
  log.error({ request_id: who(c).requestId, err: err.message, stack: err.stack }, "unhandled error");
  if (process.env.SENTRY_DSN) (await import("@sentry/node")).captureException(err);
  const ref = reference(who(c).requestId);
  const asJson = wantsJson(c.req.path, c.req.header("accept"), c.req.header("content-type"));
  if (asJson)
    return c.json({ error: { code: "INTERNAL", message: "Something went wrong.", fix: `Try again. If it keeps happening, quote ${ref}.` } }, 500);
  return c.html(
    `<!doctype html><title>Something went wrong</title><body style="font-family:system-ui;max-width:36rem;margin:4rem auto;padding:0 1rem"><h1>Something went wrong</h1><p>Try again in a moment. If it keeps happening, quote this reference: ${ref}.</p><p><a href="/">Back</a></p></body>`,
    500,
  );
});

const server = nodeServe({ fetch: app.fetch, port: Number(env("PORT", "8080")), hostname: "0.0.0.0" }, (info) => log.info({ port: info.port }, "listening"));

const shutdown = () => {
  log.info("shutting down");
  server.close(async () => {
    await sql.end({ timeout: 5 });
    process.exit(0);
  });
  setTimeout(() => process.exit(1), (Number(process.env.WHISK_STOP_GRACE ?? 28) - 2) * 1000).unref();
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
