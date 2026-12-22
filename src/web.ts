//purity:shell
import type { Context } from "hono";
import { guestFor, isDemo } from "./demo.js";
import * as store from "./store.js";
import { layout, type Html, type Tab } from "./views/layout.js";
import { message } from "./views/parts.js";
import { imageUrl, lastValues, posInt } from "./values.js";
import { devStub, identity, type Identity } from "./whisk.js";

export const who = (c: Context): Identity => guestFor(c, identity((n) => c.req.header(n)));

export const actor = (id: Identity) => id.name?.trim() || id.email || "Someone";

export const render = async (c: Context, title: string, body: Html, opts: { tab?: Tab; status?: 200 | 400 | 403 | 404 | 409 } = {}) =>
  c.html(layout({ s: await store.settings(), id: who(c), title, tab: opts.tab, body, unanswered: await store.unansweredCount(), demo: isDemo() }), opts.status ?? 200);

export const notFound = (c: Context, what = "page") =>
  render(c, "Not found", message(`No such ${what}`, "", { href: "/", label: "All proposals" }), { status: 404 });

export { posInt };

export const idParam = (c: Context, name = "id") => posInt(c.req.param(name));

const flashes: Record<string, string> = {
  saved: "Saved.",
  sent: "Sent.",
  marked: "Marked as sent. Copy the link and send it yourself.",
  draft: "Back to draft. The link shows it as not ready until you send it again.",
  copied: "Copy made.",
  template: "Saved as a template.",
  answered: "Answer sent.",
  followed: "Follow-up sent.",
  deleted: "Deleted.",
  test: "Test sent. It shows below in a moment.",
  key_off: "Key turned off. Anything using it stops working now.",
};
export const flash = (c: Context) => flashes[c.req.query("ok") ?? ""];

export const form = async (c: Context) => lastValues(await c.req.parseBody({ all: true }));

export const img = (uploadId: string, w: number) => imageUrl(uploadId, w, devStub());

export const baseUrl = () => (process.env.WHISK_PUBLIC_URL ?? `http://localhost:${process.env.PORT ?? 8080}`).replace(/\/$/, "");
export const clientLink = (token: string) => `${baseUrl()}/p/${token}`;
