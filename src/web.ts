//purity:shell
import type { Context, MiddlewareHandler } from "hono";
import type { Answer, On, Page, PageRequest } from "./answers.js";
import { guestFor } from "./demo.js";
import { io } from "./io.js";
import { layout } from "./views/layout.js";
import { identity, type Identity } from "./whisk.js";

export const who = (c: Context): Identity => guestFor(c, identity((n) => c.req.header(n)));

const render = async (c: Context, page: Page) =>
  c.html(layout({ s: await io.store.settings(), id: who(c), title: page.title, tab: page.tab, body: page.body, unanswered: await io.store.unansweredCount(), demo: io.demo }), page.status ?? 200);

export const send = async (c: Context, answer: Answer) => {
  if (answer.body) return render(c, answer);
  if (answer.to) return c.redirect(answer.to, answer.status);
  if (answer.doc) return c.html(answer.doc, answer.status, answer.headers);
  return c.body(answer.raw as string, answer.status as 200, answer.headers);
};

const requestOf = (c: Context): PageRequest => ({
  who: who(c),
  path: c.req.path,
  header: (name) => c.req.header(name),
  param: (name) => c.req.param(name),
  query: (name) => c.req.query(name),
  form: () => c.req.parseBody({ all: true }),
  json: () => c.req.json().catch(() => ({})),
});

const guard =
  (check: (req: PageRequest) => Answer | undefined): MiddlewareHandler =>
  async (c, next) => {
    const answer = check(requestOf(c));
    if (answer) return send(c, answer);
    await next();
  };

export const on: On = { page: (handler) => async (c) => send(c, await handler(io, requestOf(c))), guard };
