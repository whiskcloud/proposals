import type { Context, MiddlewareHandler } from "hono";
import type { Identity } from "./identity.js";
import type { Io } from "./ports.js";
import type { Html, Tab } from "./views/layout.js";
import { message } from "./views/parts.js";
import { posInt } from "./values.js";

type Not<K extends string> = { readonly [k in K]?: undefined };
type Status = 200 | 201 | 204 | 400 | 401 | 403 | 404 | 409 | 422 | 500 | 502;
type Headers = Record<string, string>;

export type Page = Not<"to" | "doc" | "raw" | "headers"> & { readonly title: string; readonly body: Html; readonly tab?: Tab; readonly status?: 200 | 400 | 403 | 404 | 409 };
export type Answer =
  | Page
  | (Not<"body" | "doc" | "raw" | "headers"> & { readonly to: string; readonly status: 302 | 303 })
  | (Not<"body" | "to" | "raw"> & { readonly doc: Html | string; readonly status?: 200 | 404 | 500; readonly headers?: Headers })
  | (Not<"body" | "to" | "doc"> & { readonly raw: string | Uint8Array<ArrayBuffer> | null; readonly status: Status; readonly headers: Headers });

export type Answering = Answer | Promise<Answer>;

export type PageRequest = {
  readonly who: Identity;
  readonly path: string;
  readonly header: (name: string) => string | undefined;
  readonly param: (name: string) => string | undefined;
  readonly query: (name: string) => string | undefined;
  readonly form: () => Promise<Record<string, unknown>>;
  readonly json: () => Promise<unknown>;
};

export type PageHandler = (io: Io, req: PageRequest) => Answering;
export type On = {
  readonly page: (handler: PageHandler) => (c: Context) => Promise<Response>;
  readonly guard: (check: (req: PageRequest) => Answer | undefined) => MiddlewareHandler;
};

export const redirect = (to: string, status: 302 | 303 = 303): Answer => ({ to, status });

export const json = (value: object, status: Status = 200): Answer => ({ raw: JSON.stringify(value), status, headers: { "content-type": "application/json" } });

export const noContent: Answer = { raw: null, status: 204, headers: {} };

export const failed = (status: Status, code: string, message: string): Answer => json({ error: { code, message } }, status);

export const notFound = (what = "page"): Page => ({ title: "Not found", body: message(`No such ${what}`, "", { href: "/", label: "All proposals" }), status: 404 });

export const idOf = (req: Pick<PageRequest, "param">, name = "id") => posInt(req.param(name));

export const actor = (id: Pick<Identity, "name" | "email">) => id.name?.trim() || id.email || "Someone";

const flashes: Readonly<Record<string, string>> = {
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
export const flash = (req: Pick<PageRequest, "query">) => flashes[req.query("ok") ?? ""];
