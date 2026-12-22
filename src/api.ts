//purity:shell
import { Hono, type Context } from "hono";
import * as edit from "./editing.js";
import { byLatestDecision, endpoints, firstItems, followUpProblem, idOf, keyActor, keyOwner, keyProblem, kinds, lockedProblem, moveBy, notAcceptedProblem, notFoundProblem, ofKind, parseBody, questionJson, strangerProblem, templateMissing, wantsTemplate, withdrawProblem, type Kind } from "./api-rules.js";
import { answerEmail, followUpEmail, proposalEmail } from "./emails.js";
import { email } from "./events.js";
import { addDays, dayIn, isEmail, shownStatus, type Proposal } from "./model.js";
import { defaultSelections, quote, type Section } from "./pricing.js";
import { isAccepted } from "./proposal-view.js";
import { webhook } from "./proposals.js";
import * as rq from "./requests.js";
import * as store from "./store.js";
import { baseUrl, clientLink } from "./web.js";

type Env = { Variables: { key: store.ApiKey } };
export const api = new Hono<Env>();

type Status = 400 | 401 | 404 | 409 | 422;
const problem = (c: Context, p: rq.Problem, status: Status = 422) => c.json({ error: p }, status);

api.get("/", (c) =>
  c.json({
    endpoints,
    auth: "Authorization: Bearer prp_… (or Basic auth with the key as the user name, X-Api-Key, or ?token=). Owners and admins make keys under Settings > API keys.",
    money: "Whole cents. Percentages (tax_rate, discount, deposit) are numbers: 8.5 is 8.5%.",
    errors: '{"error": {"code", "message", "fix"}}',
  }),
);

api.use("*", async (c, next) => {
  const raw = rq.keyFrom((n) => c.req.header(n), c.req.query("token"));
  const shaped = rq.looksLikeKey(raw);
  const key = shaped ? await store.keyFor(raw) : undefined;
  if (!key) return problem(c, keyProblem(raw), 401);
  c.set("key", key);
  c.header("Cache-Control", "no-store");
  await next();
});

const actor = (c: Context<Env>) => keyActor(c.get("key").label);
const owner = (c: Context<Env>) => keyOwner(c.get("key"));
const today = () => dayIn(new Date());

const body = async (c: Context) => parseBody(await c.req.text());

const pageFrom = (c: Context) => rq.pageOf(c.req.query("limit"), c.req.query("offset"));

const notFound = (c: Context, k: Kind) => problem(c, notFoundProblem(k), 404);

const load = async (id: number, k: Kind) => ofKind(id ? await store.proposalById(id) : undefined, k);

const locked = (c: Context, p: rq.Problem) => problem(c, p, 409);

const summary = (p: Proposal) => rq.proposalJson(p, new Date(), clientLink(p.token));

const detail = async (p: Proposal) => {
  const decided = isAccepted(p);
  const [sections, questions, accepted] = await Promise.all([store.sectionsFor(p.id), store.questions(p.id), decided ? store.acceptance(p.id) : undefined]);
  return {
    ...summary(p),
    sections: sections.map(rq.sectionJson),
    totals: rq.quoteJson(accepted?.frozen.quote ?? quote(sections, defaultSelections(sections), p)),
    questions: questions.map(questionJson),
    acceptance: accepted ? rq.acceptanceJson(p.id, accepted, `${clientLink(p.token)}/pdf`) : null,
  };
};

const listOf = (k: Kind) => async (c: Context<Env>) => {
  const page = pageFrom(c);
  if (!page.ok) return problem(c, page.problem, 400);
  const status = rq.statusFilter(k.template ? undefined : c.req.query("status"));
  if (!status.ok) return problem(c, status.problem, 400);
  const now = new Date();
  const all = (await store.proposals(k.template)).filter((p) => !status.value || shownStatus(p, now) === status.value);
  const { items, total, next_offset } = rq.paginate(all, page.value);
  return c.json({ [k.path]: items.map(summary), total, next_offset });
};

const getOne = (k: Kind) => async (c: Context<Env>) => {
  const p = await load(idOf(c.req.param("id")), k);
  return p ? c.json({ [k.noun]: await detail(p) }) : notFound(c, k);
};

const patchOne = (k: Kind) => async (c: Context<Env>) => {
  const p = await load(idOf(c.req.param("id")), k);
  if (!p) return notFound(c, k);
  const refused = lockedProblem(p);
  if (refused) return locked(c, refused);
  const parsed = await body(c);
  if (!parsed.ok) return problem(c, parsed.problem, 400);
  const b = parsed.value;
  const f = rq.proposalBody(b);
  if (!f.ok) return problem(c, f.problem);
  await store.updateProposal(p.id, edit.proposalFields(f.value, p));
  await store.refreshValue(p.id);
  return c.json({ [k.noun]: await detail((await store.proposalById(p.id))!) });
};

const deleteOne = (k: Kind) => async (c: Context<Env>) => {
  const p = await load(idOf(c.req.param("id")), k);
  if (!p) return notFound(c, k);
  await store.deleteProposal(p.id);
  return c.body(null, 204);
};

for (const k of Object.values(kinds)) {
  api.get(`/${k.path}`, listOf(k));
  api.get(`/${k.path}/:id`, getOne(k));
  api.patch(`/${k.path}/:id`, patchOne(k));
  api.delete(`/${k.path}/:id`, deleteOne(k));
}

type Owner = ReturnType<typeof keyOwner>;
type Made = { ok: true; id: number } | { ok: false };

const fromTemplate = async (b: rq.Body, s: store.Settings, by: Owner): Promise<Made> => {
  const t = await load(idOf(String(b.template_id)), kinds.templates);
  if (!t) return { ok: false };
  const id = await store.duplicate(t.id, false, by);
  if (!id) return { ok: false };
  await store.updateProposal(id, { expires_on: addDays(today(), s.valid_days) });
  await store.log(id, "created", by.name, `From the template ${t.title}`);
  return { ok: true, id };
};

const blank = async (s: store.Settings, by: Owner): Promise<Made> => {
  const id = await store.createProposal({ ...edit.blankProposal(s, today(), addDays), owner_email: by.email, owner_name: by.name });
  await store.addSection(id, { kind: "text", heading: "The project", body: "", pick_one: false });
  await store.addSection(id, edit.newSection("pricing"));
  await store.log(id, "created", by.name);
  return { ok: true, id };
};

api.post("/proposals", async (c) => {
  const parsed = await body(c);
  if (!parsed.ok) return problem(c, parsed.problem, 400);
  const b = parsed.value;
  const f = rq.proposalBody(b);
  if (!f.ok) return problem(c, f.problem);
  const s = await store.settings();
  const by = owner(c);
  const templated = wantsTemplate(b);
  const made = await (templated ? fromTemplate(b, s, by) : blank(s, by));
  if (!made.ok) return problem(c, templateMissing, 404);
  const id = made.id;
  const p = (await store.proposalById(id))!;
  await store.updateProposal(id, edit.proposalFields(f.value, p));
  await store.refreshValue(id);
  return c.json({ proposal: await detail((await store.proposalById(id))!) }, 201);
});

api.post("/templates", async (c) => {
  const parsed = await body(c);
  if (!parsed.ok) return problem(c, parsed.problem, 400);
  const b = parsed.value;
  const title = rq.textBody(b, "title", 160, false, "TEMPLATE_INVALID");
  if (!title.ok) return problem(c, title.problem);
  const from = await store.proposalById(idOf(String(b.from_proposal_id ?? "")));
  if (!from) return problem(c, { code: "PROPOSAL_NOT_FOUND", message: "No proposal has that from_proposal_id.", fix: 'Send {"from_proposal_id": 12}. GET /api/v1/proposals lists the ids.' }, 404);
  const id = await store.duplicate(from.id, true, owner(c), title.value || undefined);
  if (!id) return problem(c, { code: "PROPOSAL_NOT_FOUND", message: "No proposal has that from_proposal_id.", fix: "GET /api/v1/proposals lists the ids." }, 404);
  return c.json({ template: await detail((await store.proposalById(id))!) }, 201);
});

api.post("/proposals/:id/duplicate", async (c) => {
  const p = await load(idOf(c.req.param("id")), kinds.proposals);
  if (!p) return notFound(c, kinds.proposals);
  const parsed = await body(c);
  if (!parsed.ok) return problem(c, parsed.problem, 400);
  const b = parsed.value;
  const title = rq.textBody(b, "title", 160, false, "PROPOSAL_INVALID");
  if (!title.ok) return problem(c, title.problem);
  const id = await store.duplicate(p.id, false, owner(c), title.value || `${p.title} (copy)`);
  if (!id) return notFound(c, kinds.proposals);
  await store.updateProposal(id, { expires_on: addDays(today(), (await store.settings()).valid_days) });
  await store.log(id, "created", actor(c), `Copied from ${p.title}`);
  return c.json({ proposal: await detail((await store.proposalById(id))!) }, 201);
});

api.post("/proposals/:id/send", async (c) => {
  const p = await load(idOf(c.req.param("id")), kinds.proposals);
  if (!p) return notFound(c, kinds.proposals);
  const refused = lockedProblem(p);
  if (refused) return locked(c, refused);
  const parsed = await body(c);
  if (!parsed.ok) return problem(c, parsed.problem, 400);
  const b = parsed.value;
  const s = rq.sendBody(b, p);
  if (!s.ok) return problem(c, s.problem);
  const next = { ...p, client_name: s.value.client_name ?? p.client_name, client_email: s.value.client_email ?? p.client_email };
  await store.updateProposal(p.id, { client_name: next.client_name, client_email: next.client_email });
  await store.markSent(p.id);
  const by = owner(c);
  const byEmail = s.value.how === "email";
  await store.log(p.id, "sent", by.name, byEmail ? `Emailed to ${next.client_email}` : "Link copied");
  if (byEmail) await email("proposal", proposalEmail(await store.settings(), next, clientLink(p.token), s.value.note, by.email || p.owner_email));
  const updated = (await store.proposalById(p.id))!;
  await webhook("proposal.sent", updated);
  return c.json({ proposal: summary(updated), emailed: byEmail });
});

api.post("/proposals/:id/withdraw", async (c) => {
  const p = await load(idOf(c.req.param("id")), kinds.proposals);
  if (!p) return notFound(c, kinds.proposals);
  const refused = lockedProblem(p);
  if (refused) return locked(c, refused);
  const unsent = withdrawProblem(p);
  if (unsent) return problem(c, unsent, 409);
  await store.backToDraft(p.id);
  await store.log(p.id, "draft", actor(c));
  return c.json({ proposal: summary((await store.proposalById(p.id))!) });
});

api.post("/proposals/:id/follow-up", async (c) => {
  const p = await load(idOf(c.req.param("id")), kinds.proposals);
  if (!p) return notFound(c, kinds.proposals);
  const refused = followUpProblem(p);
  if (refused) return problem(c, refused, 409);
  const parsed = await body(c);
  if (!parsed.ok) return problem(c, parsed.problem, 400);
  const b = parsed.value;
  const note = rq.textBody(b, "note", 2000, false, "FOLLOW_UP_INVALID");
  if (!note.ok) return problem(c, note.problem);
  const by = owner(c);
  await email("follow_up", followUpEmail(await store.settings(), p, clientLink(p.token), note.value, by.email || p.owner_email));
  await store.markFollowedUp(p.id);
  await store.log(p.id, "follow_up", by.name, note.value);
  return c.json({ proposal: summary((await store.proposalById(p.id))!) });
});

api.post("/proposals/:id/questions/:qid/answer", async (c) => {
  const p = await load(idOf(c.req.param("id")), kinds.proposals);
  if (!p) return notFound(c, kinds.proposals);
  const refused = lockedProblem(p);
  if (refused) return locked(c, refused);
  const parsed = await body(c);
  if (!parsed.ok) return problem(c, parsed.problem, 400);
  const b = parsed.value;
  const text = rq.textBody(b, "answer", 2000, true, "ANSWER_INVALID");
  if (!text.ok) return problem(c, text.problem);
  const by = actor(c);
  const q = await store.answer(p.id, idOf(c.req.param("qid")), text.value, by);
  if (!q) return problem(c, { code: "QUESTION_NOT_FOUND", message: "This proposal has no question with that id.", fix: "GET /api/v1/proposals/:id lists its questions." }, 404);
  await store.log(p.id, "answer", by, text.value);
  const to = q.asked_email || p.client_email;
  const emailed = isEmail(to);
  if (emailed) await email("answer", answerEmail(await store.settings(), p, to, clientLink(p.token), { body: q.body, answer: text.value, by }));
  return c.json({ question: { id: q.id, body: q.body, answer: q.answer, answered_by: q.answered_by, answered_at: q.answered_at }, emailed });
});

api.get("/proposals/:id/acceptance", async (c) => {
  const p = await load(idOf(c.req.param("id")), kinds.proposals);
  if (!p) return notFound(c, kinds.proposals);
  const decided = isAccepted(p);
  const a = decided ? await store.acceptance(p.id) : undefined;
  if (!a) return problem(c, notAcceptedProblem(shownStatus(p, new Date())), 404);
  return c.json({ acceptance: rq.acceptanceJson(p.id, a, `${clientLink(p.token)}/pdf`) });
});

api.get("/acceptances", async (c) => {
  const page = pageFrom(c);
  if (!page.ok) return problem(c, page.problem, 400);
  const accepted = byLatestDecision(await store.proposals(false));
  const { items, total, next_offset } = rq.paginate(accepted, page.value);
  const rows = await Promise.all(items.map(async (p) => ((a) => (a ? rq.acceptanceJson(p.id, a, `${clientLink(p.token)}/pdf`) : null))(await store.acceptance(p.id))));
  return c.json({ acceptances: rows.filter((r) => r !== null), total, next_offset });
});

api.post("/proposals/:id/sections", async (c) => {
  const p = await store.proposalById(idOf(c.req.param("id")));
  if (!p) return notFound(c, kinds.proposals);
  const refused = lockedProblem(p);
  if (refused) return locked(c, refused);
  const parsed = await body(c);
  if (!parsed.ok) return problem(c, parsed.problem, 400);
  const b = parsed.value;
  const kind = rq.newSectionKind(b);
  if (!kind.ok) return problem(c, kind.problem);
  const shape = edit.newSection(kind.value);
  const change = rq.sectionBody(b, shape);
  if (!change.ok) return problem(c, change.problem);
  const sid = await store.addSection(p.id, shape);
  await store.updateSection(sid, edit.sectionFields(change.value.fields, shape));
  const section = (await store.sectionsFor(p.id)).find((x) => x.id === sid)!;
  const rows = firstItems(kind.value, change.value.items, section);
  if (rows) await store.saveItems(sid, rows);
  await store.refreshValue(p.id);
  return c.json({ section: rq.sectionJson((await store.sectionsFor(p.id)).find((x) => x.id === sid)!) }, 201);
});

const sectionNotFound: rq.Problem = { code: "SECTION_NOT_FOUND", message: "No section has that id.", fix: "GET /api/v1/proposals/:id lists its sections." };

type Found = { ok: true; section: Section; p: Proposal } | { ok: false; status: 404 | 409; problem: rq.Problem };

const sectionFor = async (c: Context): Promise<Found> => {
  const missing = { ok: false, status: 404, problem: sectionNotFound } as const;
  const s = await store.sectionOf(idOf(c.req.param("id")));
  const p = s ? await store.proposalById(s.proposal_id) : undefined;
  if (!s || !p) return missing;
  const refused = lockedProblem(p);
  if (refused) return { ok: false, status: 409, problem: refused };
  const section = (await store.sectionsFor(p.id)).find((x) => x.id === s.id);
  return section ? { ok: true, section, p } : missing;
};

api.patch("/sections/:id", async (c) => {
  const found = await sectionFor(c);
  if (!found.ok) return problem(c, found.problem, found.status);
  const { section, p } = found;
  const parsed = await body(c);
  if (!parsed.ok) return problem(c, parsed.problem, 400);
  const b = parsed.value;
  const change = rq.sectionBody(b, section);
  if (!change.ok) return problem(c, change.problem);
  const stranger = strangerProblem(b, section);
  if (stranger) return problem(c, stranger);
  await store.updateSection(section.id, edit.sectionFields(change.value.fields, section));
  if (change.value.items) await store.saveItems(section.id, edit.items(change.value.items, section));
  await store.refreshValue(p.id);
  return c.json({ section: rq.sectionJson((await store.sectionsFor(p.id)).find((x) => x.id === section.id)!) });
});

api.post("/sections/:id/move", async (c) => {
  const found = await sectionFor(c);
  if (!found.ok) return problem(c, found.problem, found.status);
  const parsed = await body(c);
  if (!parsed.ok) return problem(c, parsed.problem, 400);
  const b = parsed.value;
  const by = moveBy(b);
  if (!by.ok) return problem(c, by.problem);
  await store.moveSection(found.p.id, found.section.id, by.value);
  return c.json({ sections: (await store.sectionsFor(found.p.id)).map(rq.sectionJson) });
});

api.delete("/sections/:id", async (c) => {
  const found = await sectionFor(c);
  if (!found.ok) return problem(c, found.problem, found.status);
  await store.deleteSection(found.section.id);
  await store.refreshValue(found.p.id);
  return c.body(null, 204);
});

const priceJson = (i: store.PriceItem) => ({ id: i.id, name: i.name, description: i.description, unit_price_cents: i.unit_price, unit: i.unit, recurring: i.recurring });
const priceNotFound = (c: Context) => problem(c, { code: "PRICE_ITEM_NOT_FOUND", message: "No price list item has that id.", fix: "GET /api/v1/price-items lists them." }, 404);

api.get("/price-items", async (c) => {
  const page = pageFrom(c);
  if (!page.ok) return problem(c, page.problem, 400);
  const { items, total, next_offset } = rq.paginate(await store.priceList(), page.value);
  return c.json({ price_items: items.map(priceJson), total, next_offset });
});

api.get("/price-items/:id", async (c) => {
  const i = await store.priceItem(idOf(c.req.param("id")));
  return i ? c.json({ price_item: priceJson(i) }) : priceNotFound(c);
});

const savePrice = async (c: Context, was?: store.PriceItem) => {
  const parsed = await body(c);
  if (!parsed.ok) return problem(c, parsed.problem, 400);
  const b = parsed.value;
  const f = rq.priceItemBody(b, was);
  if (!f.ok) return problem(c, f.problem);
  const row = edit.priceFields(f.value);
  if (!row) return problem(c, { code: "PRICE_ITEM_INVALID", message: "That price list item is not complete.", fix: 'Send {"name": "…", "unit_price_cents": 180000}.' });
  const id = await store.savePriceItem(was?.id ?? null, row);
  return c.json({ price_item: priceJson((await store.priceItem(id))!) }, was ? 200 : 201);
};

api.post("/price-items", (c) => savePrice(c));

api.patch("/price-items/:id", async (c) => {
  const was = await store.priceItem(idOf(c.req.param("id")));
  return was ? savePrice(c, was) : priceNotFound(c);
});

api.delete("/price-items/:id", async (c) => {
  const was = await store.priceItem(idOf(c.req.param("id")));
  if (!was) return priceNotFound(c);
  await store.deletePriceItem(was.id);
  return c.body(null, 204);
});

api.notFound((c) => problem(c, { code: "NOT_FOUND", message: "There is no such API endpoint.", fix: "GET /api/v1 lists the endpoints." }, 404));

export const apiBase = () => `${baseUrl()}/api/v1`;
