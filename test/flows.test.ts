import assert from "node:assert/strict";
import { test } from "node:test";
import { patchOne } from "../src/apiCalls.js";
import { kinds } from "../src/api-rules.js";
import type { PageRequest } from "../src/answers.js";
import type { Io } from "../src/ports.js";
import { accept } from "../src/routes/client.js";
import { adminOnly, staffRoutes } from "../src/routes/staff.js";
import type { Proposal } from "../src/model.js";

const proposal = (status: Proposal["status"]) =>
  ({ id: 7, token: "t", status, is_template: false, client_name: "Ana", client_email: "ana@example.com", expires_on: null, currency: "USD", tax_mode: "none", gst_rate_bp: 0, discount_bp: 0, deposit_bp: 0 }) as unknown as Proposal;

const fake = (p: Proposal, won = true) => {
  const calls: string[] = [];
  const answers: Record<string, unknown> = { proposalByToken: p, proposalById: p, settings: { business_name: "Fern", accent: "" }, sectionsFor: [], accept: won };
  const store = new Proxy({}, { get: (_, name: string) => () => (calls.push(name), Promise.resolve(answers[name])) });
  return { calls, io: { store, now: () => new Date("2026-01-01T00:00:00Z"), link: (t: string) => t } as unknown as Io };
};

const request = (body: unknown, headers: Record<string, string> = {}) =>
  ({ param: () => "7", header: (n: string) => headers[n], json: () => Promise.resolve(body), who: { roles: [], audience: "team" } }) as unknown as PageRequest;

const signed = { name: "Ana", email: "ana@example.com", signature: { kind: "typed", text: "Ana" } };
const codeOf = (a: object) => JSON.parse((a as { raw: string }).raw).error.code;

test("an accepted proposal can't be accepted again, and a lost race tells nobody", async () => {
  const late = fake(proposal("accepted"));
  assert.equal(codeOf(await accept(late.io, request(signed))), "NOT_OPEN");
  assert.deepEqual(late.calls, ["proposalByToken"]);
  const raced = fake(proposal("sent"), false);
  assert.equal(codeOf(await accept(raced.io, request(signed))), "NOT_OPEN");
  assert.deepEqual(raced.calls, ["proposalByToken", "settings", "sectionsFor", "accept"]);
});

test("the API writes nothing to a decided proposal", async () => {
  const { io, calls } = fake(proposal("accepted"));
  const answer = await patchOne(kinds.proposals)(io, { key: { id: 1, label: "k" } as never, param: () => "7", query: () => undefined, text: () => Promise.resolve('{"title":"New"}') });
  assert.equal(codeOf(answer), "PROPOSAL_LOCKED");
  assert.deepEqual(calls, ["proposalById"]);
});

test("staff edits of a decided proposal only read it", async () => {
  const { io, calls } = fake(proposal("declined"));
  const routes: Record<string, (io: Io, req: PageRequest) => unknown> = {};
  const app = { get: () => {}, use: () => {}, post: (path: string, handler: never) => Object.assign(routes, { [path]: handler }) };
  staffRoutes(app as never, { page: (handler) => handler as never, guard: () => undefined as never });
  for (const path of ["/proposals/:id", "/proposals/:id/send", "/proposals/:id/draft"]) assert.deepEqual(await routes[path](io, request({})), { to: "/proposals/7", status: 303 }, path);
  assert.deepEqual(calls, ["proposalById", "proposalById", "proposalById"]);
});

test("settings are for owners and admins", () => {
  const as = (roles: string[]) => adminOnly({ who: { audience: "team", roles, groups: [], requestId: "" } } as unknown as PageRequest);
  assert.equal(as(["member"])?.status, 403);
  assert.equal(as(["admin"]), undefined);
});
