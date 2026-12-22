import { json, notFound, redirect, type Answer, type On, type PageRequest } from "../answers.js";
import { isApiPath, reference, wantsJson, type Gate } from "../gate.js";
import type { Io } from "../ports.js";
import { landing } from "../views/landing.js";
import { message } from "../views/parts.js";

export const landingPage = (io: Io): Promise<Answer> =>
  io.store.proposals(false).then((all) => {
    const sample = all.find((p) => p.status === "sent");
    return io.store.settings().then((titled) =>
      io.store.settings().then((shown) => ({ title: titled.business_name, body: landing(shown.business_name, sample?.token) })),
    );
  });

export const gateAnswer = (decision: Exclude<Gate, "pass" | "demo-landing">, path: string): Answer => {
  const answers = {
    "demo-home": () => redirect("/"),
    login: () => redirect(`/.whisk/login?return=${encodeURIComponent(path)}`, 302),
    "sign-in": (): Answer => ({ title: "Sign in", body: message("Sign in to continue", "", { href: "/.whisk/login?return=/", label: "Sign in" }), status: 403 }),
  };
  return answers[decision]();
};

export const missing = (path: string): Answer =>
  isApiPath(path) ? json({ error: { code: "NOT_FOUND", message: "There is no such API endpoint.", fix: "GET /api/v1 lists the endpoints." } }, 404) : notFound();

export const crashed = (req: Pick<PageRequest, "path" | "header">, requestId: string): Answer => {
  const ref = reference(requestId);
  if (wantsJson(req.path, req.header("accept"), req.header("content-type")))
    return json({ error: { code: "INTERNAL", message: "Something went wrong.", fix: `Try again. If it keeps happening, quote ${ref}.` } }, 500);
  return {
    doc: `<!doctype html><title>Something went wrong</title><body style="font-family:system-ui;max-width:36rem;margin:4rem auto;padding:0 1rem"><h1>Something went wrong</h1><p>Try again in a moment. If it keeps happening, quote this reference: ${ref}.</p><p><a href="/">Back</a></p></body>`,
    status: 500,
  };
};
