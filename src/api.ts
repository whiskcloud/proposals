//purity:shell
import { Hono, type Context } from "hono";
import * as calls from "./apiCalls.js";
import { endpoints, kinds } from "./api-rules.js";
import { io } from "./io.js";
import type { ApiKey } from "./store.js";
import { send } from "./web.js";

type Env = { Variables: { key: ApiKey } };
export const api = new Hono<Env>();

const on = (call: calls.ApiCall) => async (c: Context<Env>) =>
  send(c, await call(io, { key: c.get("key"), param: (name) => c.req.param(name), query: (name) => c.req.query(name), text: () => c.req.text() }));

api.get("/", (c) =>
  c.json({
    endpoints,
    auth: "Authorization: Bearer prp_… (or Basic auth with the key as the user name, X-Api-Key, or ?token=). Owners and admins make keys under Settings > API keys.",
    money: "Whole cents. Percentages (tax_rate, discount, deposit) are numbers: 8.5 is 8.5%.",
    errors: '{"error": {"code", "message", "fix"}}',
  }),
);

api.use("*", async (c, next) => {
  const found = await calls.authorise(io, (n) => c.req.header(n), c.req.query("token"));
  if (!found.key) return send(c, found.refused);
  c.set("key", found.key);
  c.header("Cache-Control", "no-store");
  await next();
});

for (const k of Object.values(kinds)) {
  api.get(`/${k.path}`, on(calls.list(k)));
  api.get(`/${k.path}/:id`, on(calls.getOne(k)));
  api.patch(`/${k.path}/:id`, on(calls.patchOne(k)));
  api.delete(`/${k.path}/:id`, on(calls.deleteOne(k)));
}

api.post("/proposals", on(calls.createProposal));
api.post("/templates", on(calls.createTemplate));
api.post("/proposals/:id/duplicate", on(calls.duplicateProposal));
api.post("/proposals/:id/send", on(calls.sendProposal));
api.post("/proposals/:id/withdraw", on(calls.withdraw));
api.post("/proposals/:id/follow-up", on(calls.followUp));
api.post("/proposals/:id/questions/:qid/answer", on(calls.answerQuestion));
api.get("/proposals/:id/acceptance", on(calls.getAcceptance));
api.get("/acceptances", on(calls.listAcceptances));
api.post("/proposals/:id/sections", on(calls.createSection));
api.patch("/sections/:id", on(calls.patchSection));
api.post("/sections/:id/move", on(calls.moveSection));
api.delete("/sections/:id", on(calls.deleteSection));
api.get("/price-items", on(calls.listPrices));
api.get("/price-items/:id", on(calls.getPrice));
api.post("/price-items", on(calls.createPrice));
api.patch("/price-items/:id", on(calls.patchPrice));
api.delete("/price-items/:id", on(calls.deletePrice));

api.notFound((c) => send(c, calls.noEndpoint()));
