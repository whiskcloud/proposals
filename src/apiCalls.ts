import { json, noContent, type Answer, type Answering } from "./answers.js";
import { acceptanceRows, answeredJson, answerTo, byLatestDecision, copyTitle, detailJson, editableSection, existing, firstItems, followable, idOf, keyActor, keyOwner, keyProblem, kinds, listed, listQuery, moveBy, newSectionRequest, notAcceptedProblem, notFoundProblem, ofKind, pickSection, priceJson, priceRequest, replyTo, requested, sectionById, sectionChange, sendPlan, templateMissing, unlocked, wantsTemplate, withdrawable, type Asked, type Kind, type Refusal } from "./api-rules.js";
import * as edit from "./editing.js";
import { answerEmail, followUpEmail, proposalEmail } from "./emails.js";
import { email } from "./events.js";
import { readIf } from "./in-turn.js";
import { addDays, dayIn, shownStatus, type Proposal } from "./model.js";
import type { Io } from "./ports.js";
import { isAccepted } from "./proposal-view.js";
import { starterSections, webhook } from "./proposals.js";
import * as rq from "./requests.js";
import type { ApiKey, PriceItem, Question, Settings } from "./store.js";

export type ApiRequest = {
  readonly key: ApiKey;
  readonly param: (name: string) => string | undefined;
  readonly query: (name: string) => string | undefined;
  readonly text: () => Promise<string>;
};

export type ApiCall = (io: Io, req: ApiRequest) => Answering;

type Status = 400 | 401 | 404 | 409 | 422;
const problem = (p: rq.Problem, status: Status = 422): Answer => json({ error: p }, status);
const refused = (r: Refusal) => problem(r.problem, r.status);

const given = <T>(r: Asked<T>, next: (value: T) => Answering): Answering => (r.refused ? refused(r.refused) : next(r.value));
const found = <T>(item: T | undefined, missing: () => Answer, next: (item: T) => Answering): Answering => (item ? next(item) : missing());
const asked = <T>(req: ApiRequest, check: (b: rq.Body) => rq.Checked<T>, next: (request: { b: rq.Body; value: T }) => Answering) =>
  req.text().then((text) => given(requested(text, check), next));

const actorOf = (req: ApiRequest) => keyActor(req.key.label);
const ownerOf = (req: ApiRequest) => keyOwner(req.key);
const pageFrom = (req: ApiRequest) => rq.pageOf(req.query("limit"), req.query("offset"));
const paramId = (req: ApiRequest, name = "id") => idOf(req.param(name));

export const authorise = (io: Io, header: (name: string) => string | undefined, token: string | undefined): Promise<{ key: ApiKey; refused?: never } | { key?: never; refused: Answer }> => {
  const raw = rq.keyFrom(header, token);
  return readIf(rq.looksLikeKey(raw) && raw, io.store.keyFor).then((key) => (key ? { key } : { refused: problem(keyProblem(raw), 401) }));
};

const missing = (k: Kind) => () => problem(notFoundProblem(k), 404);

const load = (io: Io, id: number, k: Kind) => readIf(id, io.store.proposalById).then((p) => ofKind(p, k));

const loadParam = (io: Io, req: ApiRequest, k: Kind) => load(io, paramId(req), k);

const summary = (io: Io, p: Proposal) => rq.proposalJson(p, io.now(), io.link(p.token));

const detail = (io: Io, p: Proposal) =>
  io
    .all([io.store.sectionsFor(p.id), io.store.questions(p.id), readIf(isAccepted(p) && p.id, io.store.acceptance)])
    .then(([sections, questions, accepted]) => detailJson(p, summary(io, p), sections, questions, accepted, io.link(p.token)));

const reloaded = (io: Io, id: number) => io.store.proposalById(id).then((p) => p!);

const detailed = (io: Io, id: number, noun: string, status: 200 | 201 = 200) =>
  reloaded(io, id)
    .then((p) => detail(io, p))
    .then((shown) => json({ [noun]: shown }, status));

export const list =
  (k: Kind): ApiCall =>
  (io, req) =>
    given(listQuery(k, { limit: req.query("limit"), offset: req.query("offset"), status: req.query("status") }), ({ page, status }) => {
      const now = io.now();
      return io.store.proposals(k.template).then((all) => {
        const { items, total, next_offset } = rq.paginate(listed(all, status, now), page);
        return json({ [k.path]: items.map((p) => summary(io, p)), total, next_offset });
      });
    });

export const getOne =
  (k: Kind): ApiCall =>
  (io, req) =>
    loadParam(io, req, k).then((p) => found(p, missing(k), (item) => detail(io, item).then((shown) => json({ [k.noun]: shown }))));

const applyChange = (io: Io, id: number, fields: edit.Fields, p: Proposal) =>
  io.store.updateProposal(id, edit.proposalFields(fields, p)).then(() => io.store.refreshValue(id));

export const patchOne =
  (k: Kind): ApiCall =>
  (io, req) =>
    loadParam(io, req, k).then((item) => given(unlocked(item, k), (p) => asked(req, rq.proposalBody, ({ value }) => applyChange(io, p.id, value, p).then(() => detailed(io, p.id, k.noun)))));

export const deleteOne =
  (k: Kind): ApiCall =>
  (io, req) =>
    loadParam(io, req, k).then((p) => found(p, missing(k), (item) => io.store.deleteProposal(item.id).then(() => noContent)));

const fromTemplate = (io: Io, b: rq.Body, s: Settings, by: ReturnType<typeof keyOwner>): Promise<number | undefined> =>
  load(io, idOf(String(b.template_id)), kinds.templates).then((t) => {
    if (!t) return undefined;
    return io.store.duplicate(t.id, false, by).then((id) => {
      if (!id) return undefined;
      return io.store
        .updateProposal(id, { expires_on: addDays(dayIn(io.now()), s.valid_days) })
        .then(() => io.store.log(id, "created", by.name, `From the template ${t.title}`))
        .then(() => id);
    });
  });

const blank = (io: Io, s: Settings, by: ReturnType<typeof keyOwner>) =>
  io.store.createProposal({ ...edit.blankProposal(s, dayIn(io.now()), addDays), owner_email: by.email, owner_name: by.name }).then((id) =>
    starterSections(io, id)
      .then(() => io.store.log(id, "created", by.name))
      .then(() => id),
  );

const fill = (io: Io, id: number, value: edit.Fields) =>
  reloaded(io, id)
    .then((p) => applyChange(io, id, value, p))
    .then(() => detailed(io, id, "proposal", 201));

export const createProposal: ApiCall = (io, req) =>
  asked(req, rq.proposalBody, ({ b, value }) =>
    io.store.settings().then((s) => {
      const by = ownerOf(req);
      const made = wantsTemplate(b) ? fromTemplate(io, b, s, by) : blank(io, s, by);
      return made.then((id) => (id ? fill(io, id, value) : problem(templateMissing, 404)));
    }),
  );

const noSource = (fix: string) => problem({ code: "PROPOSAL_NOT_FOUND", message: "No proposal has that from_proposal_id.", fix }, 404);

const templateFrom = (io: Io, req: ApiRequest, from: Proposal, title: string) =>
  io.store
    .duplicate(from.id, true, ownerOf(req), title || undefined)
    .then((id) => (id ? detailed(io, id, "template", 201) : noSource("GET /api/v1/proposals lists the ids.")));

export const createTemplate: ApiCall = (io, req) =>
  asked(req, (b) => rq.textBody(b, "title", 160, false, "TEMPLATE_INVALID"), ({ b, value: title }) =>
    io.store
      .proposalById(idOf(String(b.from_proposal_id ?? "")))
      .then((from) => (from ? templateFrom(io, req, from, title) : noSource('Send {"from_proposal_id": 12}. GET /api/v1/proposals lists the ids.'))),
  );

const copyOf = (io: Io, req: ApiRequest, p: Proposal, id: number) =>
  io.store
    .settings()
    .then((s) => io.store.updateProposal(id, { expires_on: addDays(dayIn(io.now()), s.valid_days) }))
    .then(() => io.store.log(id, "created", actorOf(req), `Copied from ${p.title}`))
    .then(() => detailed(io, id, "proposal", 201));

export const duplicateProposal: ApiCall = (io, req) =>
  loadParam(io, req, kinds.proposals).then((item) =>
    given(existing(item, kinds.proposals), (p) =>
      asked(req, (b) => rq.textBody(b, "title", 160, false, "PROPOSAL_INVALID"), ({ value }) =>
        io.store.duplicate(p.id, false, ownerOf(req), copyTitle(value, p)).then((id) => (id ? copyOf(io, req, p, id) : missing(kinds.proposals)())),
      ),
    ),
  );

const deliver = (io: Io, p: Proposal, by: ReturnType<typeof keyOwner>, plan: ReturnType<typeof sendPlan>) =>
  io.store
    .updateProposal(p.id, plan.fields)
    .then(() => io.store.markSent(p.id))
    .then(() => io.store.log(p.id, "sent", by.name, plan.detail))
    .then(() => (plan.byEmail ? io.store.settings().then((s) => email(io, "proposal", proposalEmail(s, plan.next, io.link(p.token), plan.note, plan.replyTo))) : undefined))
    .then(() => reloaded(io, p.id))
    .then((updated) => webhook(io, "proposal.sent", updated).then(() => json({ proposal: summary(io, updated), emailed: plan.byEmail })));

export const sendProposal: ApiCall = (io, req) =>
  loadParam(io, req, kinds.proposals).then((item) =>
    given(unlocked(item, kinds.proposals), (p) =>
      asked(req, (b) => rq.sendBody(b, p), ({ value }) => {
        const by = ownerOf(req);
        return deliver(io, p, by, sendPlan(value, p, by));
      }),
    ),
  );

const summarised = (io: Io, id: number) => reloaded(io, id).then((p) => json({ proposal: summary(io, p) }));

export const withdraw: ApiCall = (io, req) =>
  loadParam(io, req, kinds.proposals).then((item) =>
    given(withdrawable(item, kinds.proposals), (p) =>
      io.store
        .backToDraft(p.id)
        .then(() => io.store.log(p.id, "draft", actorOf(req)))
        .then(() => summarised(io, p.id)),
    ),
  );

const chase = (io: Io, req: ApiRequest, p: Proposal, note: string) => {
  const by = ownerOf(req);
  return io.store
    .settings()
    .then((s) => email(io, "follow_up", followUpEmail(s, p, io.link(p.token), note, replyTo(by, p))))
    .then(() => io.store.markFollowedUp(p.id))
    .then(() => io.store.log(p.id, "follow_up", by.name, note))
    .then(() => summarised(io, p.id));
};

export const followUp: ApiCall = (io, req) =>
  loadParam(io, req, kinds.proposals).then((item) =>
    given(followable(item, kinds.proposals), (p) => asked(req, (b) => rq.textBody(b, "note", 2000, false, "FOLLOW_UP_INVALID"), ({ value }) => chase(io, req, p, value))),
  );

const tellAsker = (io: Io, p: Proposal, to: string | undefined, told: { body: string; answer: string; by: string }) =>
  to ? io.store.settings().then((s) => email(io, "answer", answerEmail(s, p, to, io.link(p.token), told))) : Promise.resolve();

const answered = (io: Io, p: Proposal, q: Question, text: string, by: string) => {
  const to = answerTo(q, p);
  return io.store
    .log(p.id, "answer", by, text)
    .then(() => tellAsker(io, p, to, { body: q.body, answer: text, by }))
    .then(() => json({ question: answeredJson(q), emailed: !!to }));
};

const noQuestion = () => problem({ code: "QUESTION_NOT_FOUND", message: "This proposal has no question with that id.", fix: "GET /api/v1/proposals/:id lists its questions." }, 404);

export const answerQuestion: ApiCall = (io, req) =>
  loadParam(io, req, kinds.proposals).then((item) =>
    given(unlocked(item, kinds.proposals), (p) =>
      asked(req, (b) => rq.textBody(b, "answer", 2000, true, "ANSWER_INVALID"), ({ value: text }) => {
        const by = actorOf(req);
        return io.store.answer(p.id, paramId(req, "qid"), text, by).then((q) => found(q, noQuestion, (row) => answered(io, p, row, text, by)));
      }),
    ),
  );

const acceptanceOf = (io: Io, p: Proposal) =>
  readIf(isAccepted(p) && p.id, io.store.acceptance).then((a) =>
    a ? json({ acceptance: rq.acceptanceJson(p.id, a, `${io.link(p.token)}/pdf`) }) : problem(notAcceptedProblem(shownStatus(p, io.now())), 404),
  );

export const getAcceptance: ApiCall = (io, req) => loadParam(io, req, kinds.proposals).then((p) => found(p, missing(kinds.proposals), (item) => acceptanceOf(io, item)));

const acceptedRows = (io: Io, items: readonly Proposal[]) =>
  io.all(items.map((p) => io.store.acceptance(p.id).then((accepted) => ({ id: p.id, accepted, link: io.link(p.token) }))));

export const listAcceptances: ApiCall = (io, req) => {
  const page = pageFrom(req);
  if (!page.ok) return problem(page.problem, 400);
  return io.store.proposals(false).then((all) => {
    const { items, total, next_offset } = rq.paginate(byLatestDecision(all), page.value);
    return acceptedRows(io, items).then((rows) => json({ acceptances: acceptanceRows(rows), total, next_offset }));
  });
};

const shownSection = (io: Io, proposalId: number, sid: number, status: 200 | 201) =>
  io.store.sectionsFor(proposalId).then((all) => json({ section: rq.sectionJson(sectionById(all, sid)!) }, status));

type NewSection = Extract<ReturnType<typeof newSectionRequest>, { ok: true }>["value"];

const fillSection = (io: Io, proposalId: number, sid: number, { kind, shape, change }: NewSection) =>
  io.store
    .updateSection(sid, edit.sectionFields(change.fields, shape))
    .then(() => io.store.sectionsFor(proposalId))
    .then((all) => {
      const rows = firstItems(kind, change.items, sectionById(all, sid)!);
      return rows ? io.store.saveItems(sid, rows) : undefined;
    })
    .then(() => io.store.refreshValue(proposalId))
    .then(() => shownSection(io, proposalId, sid, 201));

export const createSection: ApiCall = (io, req) =>
  io.store.proposalById(paramId(req)).then((item) =>
    given(unlocked(item, kinds.proposals), (p) =>
      asked(req, newSectionRequest, ({ value }) => io.store.addSection(p.id, value.shape).then((sid) => fillSection(io, p.id, sid, value))),
    ),
  );

type Picked = ReturnType<typeof pickSection> extends Asked<infer T> ? T : never;

const sectionFor = (io: Io, req: ApiRequest, next: (picked: Picked) => Answering) =>
  io.store.sectionOf(paramId(req)).then((s) =>
    readIf(s?.proposal_id, io.store.proposalById).then((p) =>
      given(editableSection(s, p), (editable) => io.store.sectionsFor(editable.p.id).then((all) => given(pickSection(all, editable), next))),
    ),
  );

export const patchSection: ApiCall = (io, req) =>
  sectionFor(io, req, ({ section, p }) =>
    asked(req, (b) => sectionChange(b, section), ({ value: change }) =>
      io.store
        .updateSection(section.id, edit.sectionFields(change.fields, section))
        .then(() => (change.items ? io.store.saveItems(section.id, edit.items(change.items, section)) : undefined))
        .then(() => io.store.refreshValue(p.id))
        .then(() => shownSection(io, p.id, section.id, 200)),
    ),
  );

export const moveSection: ApiCall = (io, req) =>
  sectionFor(io, req, ({ section, p }) =>
    asked(req, moveBy, ({ value }) =>
      io.store
        .moveSection(p.id, section.id, value)
        .then(() => io.store.sectionsFor(p.id))
        .then((all) => json({ sections: all.map(rq.sectionJson) })),
    ),
  );

export const deleteSection: ApiCall = (io, req) =>
  sectionFor(io, req, ({ section, p }) =>
    io.store
      .deleteSection(section.id)
      .then(() => io.store.refreshValue(p.id))
      .then(() => noContent),
  );

const priceNotFound = () => problem({ code: "PRICE_ITEM_NOT_FOUND", message: "No price list item has that id.", fix: "GET /api/v1/price-items lists them." }, 404);

const priceOf = (io: Io, req: ApiRequest, next: (item: PriceItem) => Answering) => io.store.priceItem(paramId(req)).then((i) => found(i, priceNotFound, next));

export const listPrices: ApiCall = (io, req) => {
  const page = pageFrom(req);
  if (!page.ok) return problem(page.problem, 400);
  return io.store.priceList().then((all) => {
    const { items, total, next_offset } = rq.paginate(all, page.value);
    return json({ price_items: items.map(priceJson), total, next_offset });
  });
};

export const getPrice: ApiCall = (io, req) => priceOf(io, req, (i) => json({ price_item: priceJson(i) }));

const savePrice = (io: Io, req: ApiRequest, was?: PriceItem) =>
  asked(req, (b) => priceRequest(b, was), ({ value }) =>
    io.store
      .savePriceItem(was?.id ?? null, value)
      .then((id) => io.store.priceItem(id))
      .then((saved) => json({ price_item: priceJson(saved!) }, was ? 200 : 201)),
  );

export const createPrice: ApiCall = (io, req) => savePrice(io, req);

export const patchPrice: ApiCall = (io, req) => priceOf(io, req, (was) => savePrice(io, req, was));

export const deletePrice: ApiCall = (io, req) => priceOf(io, req, (was) => io.store.deletePriceItem(was.id).then(() => noContent));

export const noEndpoint = () => problem({ code: "NOT_FOUND", message: "There is no such API endpoint.", fix: "GET /api/v1 lists the endpoints." }, 404);
