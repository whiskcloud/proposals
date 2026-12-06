import type { Context, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { html } from "hono/html";
import { log, type Identity } from "./whisk.js";

export const isDemo = () => process.env.DEMO === "1";

const COOKIE = "guest";

export const guestFor = (c: Context, id: Identity): Identity =>
  isDemo() && id.audience === "anonymous" && getCookie(c, COOKIE) === "1"
    ? { ...id, audience: "team", userId: "demo-guest", email: "guest@example.com", name: "Guest", roles: ["admin"], groups: [] }
    : id;

export const demoRoutes = (app: Hono) => {
  app.post("/demo/start", (c) => {
    if (!isDemo()) return c.notFound();
    setCookie(c, COOKIE, "1", { httpOnly: true, secure: true, sameSite: "Lax", path: "/", maxAge: 60 * 60 * 24 * 7 });
    return c.redirect("/", 303);
  });
  app.post("/demo/leave", (c) => {
    if (!isDemo()) return c.notFound();
    deleteCookie(c, COOKIE, { path: "/", secure: true });
    return c.redirect("/", 303);
  });
};

export const landing = (business: string, sampleToken?: string) => html`<div class="wrap" style="max-width:560px;padding-top:12vh;padding-bottom:12vh">
  <div class="accept-card" style="margin:0"><div class="art"></div>
    <h2>${business}</h2>
    <p style="margin:0 0 22px;opacity:.85">Proposals and quotes</p>
    <form method="post" action="/demo/start" class="inline"><button class="btn primary big" type="submit">Look around</button></form>
    ${sampleToken ? html`<p style="margin:16px 0 0"><a href="/p/${sampleToken}" style="color:inherit">A client's view</a></p>` : ""}
  </div>
</div>`;

export const resetDemo = async () => {
  if (!isDemo()) return { reset: false };
  const { emptyAll } = await import("./store.js");
  const { seed } = await import("./seed.js");
  await emptyAll();
  await seed();
  log.info("demo data reset");
  return { reset: true };
};
