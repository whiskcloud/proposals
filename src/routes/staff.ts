import type { Hono } from "hono";
import { actor, failed, flash, idOf, json, noContent, notFound, redirect, type Answer, type Answering, type On, type Page, type PageHandler, type PageRequest } from "../answers.js";
import { answerTo, replyTo, sectionById, starterItems } from "../api-rules.js";
import * as edit from "../editing.js";
import { answerEmail, followUpEmail, proposalEmail, testEmail } from "../emails.js";
import { email, emit } from "../events.js";
import { canAdmin } from "../identity.js";
import { readIf } from "../in-turn.js";
import { addDays, dayIn, isEmail, isLocked, slugify, text, type Proposal } from "../model.js";
import type { Io } from "../ports.js";
import { isAccepted } from "../proposal-view.js";
import { starterSections, view, webhook } from "../proposals.js";
import { back, canFollowUp, editedSettings, exportCsv, formFields, homeList, itemById, listPick, moveDirection, newKind, proposalChange, sectionEdit, sending, uploadRequest, type UploadBody } from "../staff-rules.js";
import { posInt } from "../values.js";
import { message } from "../views/parts.js";
import { proposalPage } from "../views/proposal.js";
import * as views from "../views/staff.js";

type Then = (p: Proposal) => Answering;

const fields = (req: PageRequest) => req.form().then(formFields);
const isAutosave = (req: PageRequest) => req.header("x-autosave") === "1";
const saved = (req: PageRequest, to: string) => (isAutosave(req) ? noContent : redirect(to));
const owner = (req: PageRequest) => ({ email: req.who.email ?? "", name: actor(req.who) });
const today = (io: Io) => dayIn(io.now());

const withProposal = (io: Io, req: PageRequest, what: string, next: Then) => io.store.proposalById(idOf(req)).then((p) => (p ? next(p) : notFound(what)));

const gone = failed(404, "NOT_FOUND", "That proposal no longer exists.");
const decided = failed(409, "LOCKED", "This proposal has been decided and can't change.");

const editable = (io: Io, req: PageRequest, id: number, next: Then): Promise<Answer> =>
  io.store.proposalById(id).then((p) => {
    if (!p) return isAutosave(req) ? gone : notFound("proposal");
    if (isLocked(p)) return isAutosave(req) ? decided : redirect(`/proposals/${p.id}`);
    return next(p);
  });

const editing =
  (handler: (io: Io, req: PageRequest, p: Proposal) => Answering): PageHandler =>
  (io, req) =>
    editable(io, req, idOf(req), (p) => handler(io, req, p));

const refuseUpload = (code: string, why: string, status: 400 | 502 = 400) => failed(status, code, why);

const signUpload = (io: Io, req: PageRequest, r: { filename: string; content_type: string; max_bytes: number }) =>
  io
    .whiskApi<{ id: string; url: string; fields: Record<string, string> }>("/uploads", { filename: r.filename, content_type: r.content_type, max_bytes: r.max_bytes, visibility: "public" })
    .then((up) => json({ id: up.id, url: up.url, fields: up.fields }))
    .catch((err: unknown) => {
      io.log.warn({ request_id: req.who.requestId, err: String(err) }, "upload not authorised");
      return refuseUpload("UPLOAD_UNAVAILABLE", "Whisk could not start the upload. Try again in a minute.", 502);
    });

const upload = (io: Io, req: PageRequest, save: (uploadId: string) => Promise<unknown>): Answering => {
  if (io.demo) return refuseUpload("DEMO", "Pictures can't be added in the demo.");
  return req.json().then((body): Answering => {
    const r = uploadRequest(body as UploadBody);
    if (r.kind === "refuse") return refuseUpload(r.code, r.message);
    if (r.kind === "save") return save(r.uploadId).then(() => json({ ok: true }));
    return signUpload(io, req, r);
  });
};

const home: PageHandler = (io, req) => {
  const now = io.now();
  return io.store.proposals(false).then((all) => {
    const { filter, list } = homeList(all, req.query("show"), now);
    return io.all([io.store.settings(), io.store.recentActivity(8)]).then(([s, feed]): Page => ({
      title: "Proposals",
      body: views.home({ list, all, filter, feed, currency: s.currency, now, flash: flash(req) }),
      tab: "proposals",
    }));
  });
};

const create: PageHandler = (io, req) =>
  io.store
    .settings()
    .then((s) => io.store.createProposal({ ...edit.blankProposal(s, today(io), addDays), owner_email: owner(req).email, owner_name: owner(req).name }))
    .then((id) =>
      starterSections(io, id)
        .then(() => io.store.log(id, "created", actor(req.who)))
        .then(() => redirect(`/proposals/${id}`)),
    );

const startFrom = (io: Io, req: PageRequest, t: Proposal, id: number) =>
  io.store
    .settings()
    .then((s) => io.store.updateProposal(id, { expires_on: addDays(today(io), s.valid_days) }))
    .then(() => io.store.log(id, "created", actor(req.who), `From the template ${t.title}`))
    .then(() => redirect(`/proposals/${id}`));

const useTemplate: PageHandler = (io, req) =>
  withProposal(io, req, "template", (t) => io.store.duplicate(t.id, false, owner(req)).then((id) => (id ? startFrom(io, req, t, id) : notFound("template"))));

const editor: PageHandler = (io, req) =>
  withProposal(io, req, "proposal", (p) =>
    io
      .all([io.store.sectionsFor(p.id), io.store.activity(p.id), io.store.questions(p.id), io.store.priceList(), readIf(isAccepted(p) && p.id, io.store.acceptance)])
      .then(([sections, activity, questions, prices, accepted]): Page => ({
        title: p.title,
        body: views.editor({ p, sections, activity, questions, prices, link: io.link(p.token), now: io.now(), flash: flash(req), accepted, img: io.img }),
        tab: p.is_template ? "templates" : "proposals",
      })),
  );

const update = editing((io, req, p) =>
  fields(req)
    .then((f) => io.store.updateProposal(p.id, proposalChange(f, p)))
    .then(() => io.store.refreshValue(p.id))
    .then(() => saved(req, back(p))),
);

const cover = editing((io, req, p) => upload(io, req, (uploadId) => io.store.updateProposal(p.id, { cover_upload_id: uploadId })));

const createSection = (io: Io, p: Proposal, kind: edit.NewKind) =>
  io.store.addSection(p.id, edit.newSection(kind)).then((sid) => {
    const rows = starterItems(kind);
    return (rows ? io.store.saveItems(sid, rows) : Promise.resolve())
      .then(() => io.store.updateProposal(p.id, {}))
      .then(() => redirect(back(p, undefined, `#s${sid}`)));
  });

const addSection = editing((io, req, p) =>
  fields(req).then((f) => {
    const kind = newKind(edit.one(f, "kind"));
    return kind ? createSection(io, p, kind) : redirect(back(p));
  }),
);

type SectionRef = { readonly id: number; readonly proposal_id: number; readonly kind: "text" | "pricing" | "image" };

const onSection =
  (handler: (io: Io, req: PageRequest, s: SectionRef, p: Proposal) => Answering): PageHandler =>
  (io, req) =>
    io.store.sectionOf(idOf(req)).then((s) => {
      if (!s) return isAutosave(req) ? failed(404, "NOT_FOUND", "That section no longer exists.") : notFound("section");
      return editable(io, req, s.proposal_id, (p) => handler(io, req, s, p));
    });

const saveLines = (io: Io, proposalId: number, sectionId: number, f: edit.Fields) =>
  io.store.sectionsFor(proposalId).then((all) => {
    const section = sectionById(all, sectionId);
    return readIf(listPick(f), io.store.priceItem).then((fromList) => (section ? io.store.saveItems(sectionId, edit.items(f, section, fromList)) : undefined));
  });

const updateSection = onSection((io, req, s, p) =>
  fields(req).then((f) => {
    const { pricing, reshaped, to } = sectionEdit(f, s, p);
    return io.store
      .updateSection(s.id, edit.sectionFields(f, s))
      .then(() => (pricing ? saveLines(io, p.id, s.id, f) : undefined))
      .then(() => io.store.refreshValue(p.id))
      .then(() => (reshaped ? redirect(to) : saved(req, to)));
  }),
);

const moveSection = onSection((io, req, s, p) =>
  fields(req)
    .then((f) => io.store.moveSection(p.id, s.id, moveDirection(edit.one(f, "by"))))
    .then(() => redirect(back(p, undefined, `#s${s.id}`))),
);

const deleteSection = onSection((io, _req, s, p) =>
  io.store
    .deleteSection(s.id)
    .then(() => io.store.refreshValue(p.id))
    .then(() => redirect(back(p))),
);

const sectionImage = onSection((io, req, s) => upload(io, req, (uploadId) => io.store.updateSection(s.id, { image_upload_id: uploadId })));

const preview: PageHandler = (io, req) =>
  withProposal(io, req, "proposal", (p) =>
    view(io, p, io.now(), true).then((v) => ({ doc: proposalPage({ ...v, questions: [], token: p.token, img: io.img, justAccepted: false }), headers: { "Cache-Control": "no-store" } })),
  );

const sendPage = editing((io, _req, p) => (p.is_template ? redirect(back(p)) : { title: "Send", body: views.sendPage(p, io.link(p.token)) }));

const deliver = (io: Io, p: Proposal, by: ReturnType<typeof owner>, send: ReturnType<typeof sending>) =>
  io.store
    .updateProposal(p.id, send.fields)
    .then(() => io.store.markSent(p.id))
    .then(() => io.store.log(p.id, "sent", by.name, send.detail))
    .then(() => io.store.settings())
    .then((s) => (send.byEmail ? email(io, "proposal", proposalEmail(s, send.next, io.link(p.token), send.note, send.replyTo)) : undefined))
    .then(() => io.store.proposalById(p.id))
    .then((sent) => webhook(io, "proposal.sent", sent!))
    .then(() => redirect(back(p, send.done)));

const sendOut = editing((io, req, p) => {
  if (p.is_template) return redirect(back(p));
  const by = owner(req);
  return fields(req).then((f): Answering => {
    const send = sending(f, p, by);
    if (send.error) return { title: "Send", body: views.sendPage(send.next, io.link(p.token), send.error), status: 400 };
    return deliver(io, p, by, send);
  });
});

const followUp = editing((io, req, p) => {
  if (!canFollowUp(p)) return redirect(back(p));
  const by = owner(req);
  return fields(req).then((f) => {
    const note = text(edit.one(f, "note"), 2000);
    return io.store
      .settings()
      .then((s) => email(io, "follow_up", followUpEmail(s, p, io.link(p.token), note, replyTo(by, p))))
      .then(() => io.store.markFollowedUp(p.id))
      .then(() => io.store.log(p.id, "follow_up", by.name, note))
      .then(() => redirect(back(p, "followed")));
  });
});

const toDraft = editing((io, req, p) =>
  io.store
    .backToDraft(p.id)
    .then(() => io.store.log(p.id, "draft", actor(req.who)))
    .then(() => redirect(back(p, "draft"))),
);

const mailAnswer = (io: Io, p: Proposal, to: string, asked: { body: string; answer: string; by: string }) =>
  io.store.settings().then((s) => email(io, "answer", answerEmail(s, p, to, io.link(p.token), asked)));

const saveAnswer = (io: Io, req: PageRequest, p: Proposal, body: string) => {
  const by = actor(req.who);
  return io.store.answer(p.id, idOf(req, "qid"), body, by).then((q) => {
    if (!q) return redirect(back(p, undefined, "#questions"));
    const to = answerTo(q, p);
    return io.store
      .log(p.id, "answer", by, body)
      .then(() => (to ? mailAnswer(io, p, to, { body: q.body, answer: body, by }) : undefined))
      .then(() => redirect(back(p, "answered", "#questions")));
  });
};

const answer = editing((io, req, p) =>
  fields(req).then((f) => {
    const body = text(edit.one(f, "answer"), 2000);
    return body ? saveAnswer(io, req, p, body) : redirect(back(p, undefined, "#questions"));
  }),
);

const freshExpiry = (io: Io, id: number) => io.store.settings().then((s) => io.store.updateProposal(id, { expires_on: addDays(today(io), s.valid_days) }));

const copied = (io: Io, req: PageRequest, p: Proposal, id: number) =>
  (p.is_template ? Promise.resolve() : freshExpiry(io, id))
    .then(() => io.store.log(id, "created", actor(req.who), `Copied from ${p.title}`))
    .then(() => redirect(`/proposals/${id}?ok=copied`));

const duplicate: PageHandler = (io, req) =>
  withProposal(io, req, "proposal", (p) =>
    io.store.duplicate(p.id, p.is_template, owner(req), `${p.title} (copy)`).then((id) => (id ? copied(io, req, p, id) : notFound("proposal"))),
  );

const saveAsTemplate: PageHandler = (io, req) =>
  withProposal(io, req, "proposal", (p) => io.store.duplicate(p.id, true, owner(req)).then((id) => redirect(id ? `/proposals/${id}?ok=template` : "/templates")));

const remove: PageHandler = (io, req) =>
  withProposal(io, req, "proposal", (p) => io.store.deleteProposal(p.id).then(() => redirect(p.is_template ? "/templates?ok=deleted" : "/?ok=deleted")));

const templates: PageHandler = (io, req) => io.store.proposals(true).then((all) => ({ title: "Templates", body: views.templatesPage(all, flash(req)), tab: "templates" }));

const prices: PageHandler = (io, req) =>
  io.all([io.store.priceList(), io.store.settings()]).then(([items, s]) => ({
    title: "Price list",
    body: views.pricesPage(items, s.currency, itemById(items, posInt(req.query("edit"))), flash(req)),
    tab: "prices",
  }));

const savePrice = (io: Io, req: PageRequest, id: number | null) =>
  fields(req).then((body) => {
    const f = edit.priceFields(body);
    return (f ? io.store.savePriceItem(id, f) : Promise.resolve()).then(() => redirect(f ? "/prices?ok=saved" : "/prices"));
  });
const addPrice: PageHandler = (io, req) => savePrice(io, req, null);
const changePrice: PageHandler = (io, req) => savePrice(io, req, idOf(req) || null);
const deletePrice: PageHandler = (io, req) => io.store.deletePriceItem(idOf(req)).then(() => redirect("/prices?ok=deleted"));

export const adminOnly = (req: PageRequest): Answer | undefined =>
  canAdmin(req.who) ? undefined : { title: "Not allowed", body: message("Settings are for owners and admins", ""), status: 403 };

const settingsView = (io: Io, req: PageRequest, error?: string, newKey?: string) =>
  io.all([io.store.settings(), io.store.recentEmails(12), io.store.recentDeliveries(12), io.store.apiKeys()]).then(([s, emails, deliveries, keys]): Page => {
    const api = { keys, base: `${io.baseUrl()}/api/v1`, newKey };
    const logoUrl = s.logo_upload_id ? io.img(s.logo_upload_id, 200) : null;
    return { title: "Settings", body: views.settingsPage({ s, emails, deliveries, api, logoUrl, demo: io.demo, flash: flash(req), error, now: io.now() }), tab: "settings", status: error ? 400 : 200 };
  });

const settings: PageHandler = (io, req) => settingsView(io, req);

const saveSettings: PageHandler = (io, req) =>
  io.store.settings().then((s) =>
    fields(req).then((f): Answering => {
      const edited = editedSettings(f, s, io.demo, io.newSecret);
      if (!edited.save) return settingsView(io, req, edited.error);
      return io.store.saveSettings(edited.save).then(() => redirect("/settings?ok=saved"));
    }),
  );

const makeKey = (io: Io, req: PageRequest, label: string) =>
  io.store.createKey(label, req.who.email || actor(req.who)).then((key) => {
    io.log.info({ request_id: req.who.requestId, key: label }, "API key made");
    return settingsView(io, req, undefined, key);
  });

const createKey: PageHandler = (io, req) =>
  fields(req).then((f) => {
    const label = text(edit.one(f, "label"), 80);
    return label ? makeKey(io, req, label) : settingsView(io, req, "Give the key a name, like the system that will use it.");
  });

const revokeKey: PageHandler = (io, req) =>
  io.store.revokeKey(idOf(req)).then((k) => {
    if (k) io.log.info({ request_id: req.who.requestId, key: k.label }, "API key turned off");
    return redirect("/settings?ok=key_off#api");
  });

const logo: PageHandler = (io, req) => upload(io, req, (uploadId) => io.store.saveSettings({ logo_upload_id: uploadId }));

const webhookTest: PageHandler = (io) => emit(io, "ping", { message: "A test from your proposals app." }).then(() => redirect("/settings?ok=test"));

const mailTest = (io: Io, to: string) => io.store.settings().then((s) => email(io, "test", testEmail(s, to)));

const emailTest: PageHandler = (io, req) => {
  const to = req.who.email ?? "";
  return (isEmail(to) ? mailTest(io, to) : Promise.resolve()).then(() => redirect("/settings?ok=test"));
};

const download: PageHandler = (io) => {
  const now = io.now();
  return io.store.proposals(false).then((all) => ({
    raw: exportCsv(all, now, io.link),
    status: 200,
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${slugify("proposals " + today(io))}.csv"` },
  }));
};

export const staffRoutes = (app: Hono, on: On) => {
  app.get("/", on.page(home));
  app.post("/proposals/new", on.page(create));
  app.post("/templates/:id/use", on.page(useTemplate));
  app.get("/proposals/:id", on.page(editor));
  app.post("/proposals/:id", on.page(update));
  app.post("/proposals/:id/cover", on.page(cover));
  app.post("/proposals/:id/sections", on.page(addSection));
  app.post("/sections/:id", on.page(updateSection));
  app.post("/sections/:id/move", on.page(moveSection));
  app.post("/sections/:id/delete", on.page(deleteSection));
  app.post("/sections/:id/image", on.page(sectionImage));
  app.get("/proposals/:id/preview", on.page(preview));
  app.get("/proposals/:id/send", on.page(sendPage));
  app.post("/proposals/:id/send", on.page(sendOut));
  app.post("/proposals/:id/follow-up", on.page(followUp));
  app.post("/proposals/:id/draft", on.page(toDraft));
  app.post("/proposals/:id/questions/:qid", on.page(answer));
  app.post("/proposals/:id/duplicate", on.page(duplicate));
  app.post("/proposals/:id/template", on.page(saveAsTemplate));
  app.post("/proposals/:id/delete", on.page(remove));
  app.get("/templates", on.page(templates));
  app.get("/prices", on.page(prices));
  app.post("/prices", on.page(addPrice));
  app.post("/prices/:id", on.page(changePrice));
  app.post("/prices/:id/delete", on.page(deletePrice));
  app.use("/settings", on.guard(adminOnly));
  app.use("/settings/*", on.guard(adminOnly));
  app.use("/export.csv", on.guard(adminOnly));
  app.get("/settings", on.page(settings));
  app.post("/settings", on.page(saveSettings));
  app.post("/settings/keys", on.page(createKey));
  app.post("/settings/keys/:id/revoke", on.page(revokeKey));
  app.post("/settings/logo", on.page(logo));
  app.post("/settings/webhook-test", on.page(webhookTest));
  app.post("/settings/email-test", on.page(emailTest));
  app.get("/export.csv", on.page(download));
};
