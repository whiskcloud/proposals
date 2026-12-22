//purity:shell
import type { Context, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { asGuest } from "./guest.js";
import { log, type Identity } from "./whisk.js";

export const isDemo = () => process.env.DEMO === "1";

const COOKIE = "guest";

export const guestFor = (c: Context, id: Identity): Identity => asGuest(id, isDemo(), getCookie(c, COOKIE));

export const demoRoutes = (app: Hono) => {
  app.post("/demo/start", (c) => {
    const demo = isDemo();
    if (!demo) return c.notFound();
    setCookie(c, COOKIE, "1", { httpOnly: true, secure: true, sameSite: "Lax", path: "/", maxAge: 60 * 60 * 24 * 7 });
    return c.redirect("/", 303);
  });
  app.post("/demo/leave", (c) => {
    const demo = isDemo();
    if (!demo) return c.notFound();
    deleteCookie(c, COOKIE, { path: "/", secure: true });
    return c.redirect("/", 303);
  });
};

export const resetDemo = async () => {
  const demo = isDemo();
  if (!demo) return { reset: false };
  const { emptyAll } = await import("./store.js");
  const { seed } = await import("./seed.js");
  await emptyAll();
  await seed();
  log.info("demo data reset");
  return { reset: true };
};
