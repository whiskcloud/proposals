import type { Hono } from "hono";
import { html } from "hono/html";
import { failed, json, type Answer, type Answering, type On, type PageHandler, type PageRequest } from "../answers.js";
import { acceptance, acceptForm, clientNames, ipFrom, jsonObject, openTo, pdfName, questionFrom, tooManyOpen } from "../client-rules.js";
import { acceptedReceipt } from "../emails.js";
import { email } from "../events.js";
import { readIf } from "../in-turn.js";
import { text, type Proposal } from "../model.js";
import type { Io } from "../ports.js";
import { alert, liveDoc, view, webhook } from "../proposals.js";
import { accentOf, docLayout } from "../views/layout.js";
import { proposalPage } from "../views/proposal.js";

const done = json({ ok: true });

const bodyOf = (req: PageRequest) => req.json().then(jsonObject);

const byToken = (io: Io, req: PageRequest) => io.store.proposalByToken(req.param("token") ?? "");

const openProposal = (io: Io, req: PageRequest) => byToken(io, req).then((p) => openTo(p, io.now()));

const notReady = (io: Io, status: 404 | 200, title: string): Promise<Answer> =>
  io.store.settings().then((s) => ({
    doc: docLayout({ title, accent: accentOf(s), data: {}, body: html`<div class="closed" style="max-width:520px;margin:18vh auto 0"><h2>${title}</h2><p class="muted" style="margin:0">${s.business_name}</p></div>` }),
    status,
  }));

const show = (io: Io, req: PageRequest, p: Proposal): Promise<Answer> =>
  view(io, p, io.now()).then((v) =>
    io.store.questions(p.id).then((questions) => ({
      doc: proposalPage({ ...v, questions, token: p.token, img: io.img, justAccepted: req.query("accepted") === "1" }),
      headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
    })),
  );

const proposal: PageHandler = (io, req) =>
  byToken(io, req).then((p) => {
    if (!p) return notReady(io, 404, "This link doesn't work");
    if (p.status === "draft") return notReady(io, 200, "This proposal isn't ready yet");
    return show(io, req, p);
  });

const noPdf: Answer = { raw: "Not found", status: 404, headers: { "content-type": "text/plain; charset=UTF-8" } };

export const pdf: PageHandler = (io, req) =>
  byToken(io, req).then((p) =>
    readIf(p?.status === "accepted" && p.id, io.store.acceptance).then((a) => {
      if (!p || !a) return noPdf;
      return io.pdf(a.frozen, a.fingerprint, io.link(p.token)).then(
        (file): Answer => ({
          raw: new Uint8Array(file),
          status: 200,
          headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="${pdfName(p.title)}.pdf"`, "cache-control": "private, max-age=3600" },
        }),
      );
    }),
  );

const tellViewed = (io: Io, p: Proposal) => {
  const names = clientNames(p.client_name);
  return io.store
    .log(p.id, "viewed", names.logged, "Opened for the first time")
    .then(() => alert(io, p, { kind: "viewed", who: names.told, detail: "" }))
    .then(() => webhook(io, "proposal.viewed", p));
};

export const viewed: PageHandler = (io, req) =>
  openProposal(io, req).then((p) => {
    if (!p) return done;
    return io.store
      .recordView(p.id)
      .then((first) => (first ? tellViewed(io, p) : undefined))
      .then(() => done);
  });

const saveQuestion = (io: Io, p: Proposal, b: Readonly<Record<string, unknown>>, body: string) => {
  const q = questionFrom(b, body, p);
  return io.store
    .ask(p.id, q.row)
    .then(() => io.store.log(p.id, "question", q.logged, body))
    .then(() => alert(io, p, { kind: "question", who: q.told, detail: body }))
    .then(() => json({ ok: true }, 201));
};

const questionFor = (io: Io, req: PageRequest, p: Proposal) =>
  bodyOf(req).then((b): Answering => {
    const body = text(b.body, 2000);
    if (body.length < 2) return failed(400, "QUESTION_EMPTY", "Type your question.");
    return io.store.questions(p.id).then((waiting) => {
      if (tooManyOpen(waiting)) return failed(409, "TOO_MANY_QUESTIONS", "There are already 20 questions waiting. We'll answer those first.");
      return saveQuestion(io, p, b, body);
    });
  });

export const ask: PageHandler = (io, req) => openProposal(io, req).then((p) => (p ? questionFor(io, req, p) : failed(404, "NOT_OPEN", "This proposal isn't taking questions.")));

const cannotAccept = failed(409, "NOT_OPEN", "This proposal can no longer be accepted.");

type Signed = { readonly name: string; readonly email: string };

const announceAccepted = (io: Io, p: Proposal, by: Signed, told: Record<string, unknown>) =>
  io.store
    .log(p.id, "accepted", by.name, "")
    .then(() => io.store.settings())
    .then((s) => email(io, "receipt", acceptedReceipt(s, p, by.email, by.name, io.link(p.token))))
    .then(() => alert(io, p, { kind: "accepted", who: by.name, detail: "" }))
    .then(() => webhook(io, "proposal.accepted", p, told))
    .then(() => done);

const sign = (io: Io, req: PageRequest, p: Proposal) =>
  bodyOf(req).then((b): Answering => {
    const form = acceptForm(b);
    if (form.incomplete) return failed(400, "ACCEPT_INCOMPLETE", form.incomplete);
    return liveDoc(io, p).then((doc) => {
      const ip = ipFrom(req.header("x-forwarded-for"), req.header("x-real-ip"));
      const signed = acceptance({ doc, b, form, ip, userAgent: req.header("user-agent"), now: io.now() });
      if (!signed.frozen) return failed(400, "CHOICE_MISSING", signed.missing);
      return io.store.accept(p.id, signed.frozen, signed.fingerprint).then((accepted) => (accepted ? announceAccepted(io, p, form, signed.told) : cannotAccept));
    });
  });

export const accept: PageHandler = (io, req) =>
  byToken(io, req).then((p) => {
    if (!p) return failed(404, "NOT_FOUND", "This link doesn't work.");
    return openTo(p, io.now()) ? sign(io, req, p) : cannotAccept;
  });

const cannotDecline = failed(409, "NOT_OPEN", "This proposal can no longer be declined.");

const announceDeclined = (io: Io, p: Proposal, reason: string) => {
  const names = clientNames(p.client_name);
  return io.store
    .log(p.id, "declined", names.logged, reason)
    .then(() => alert(io, p, { kind: "declined", who: names.told, detail: reason }))
    .then(() => webhook(io, "proposal.declined", p, { reason }))
    .then(() => done);
};

export const decline: PageHandler = (io, req) =>
  openProposal(io, req).then((p) => {
    if (!p) return cannotDecline;
    return bodyOf(req).then((b) => {
      const reason = text(b.reason, 1000);
      return io.store.decline(p.id, reason).then((declined) => (declined ? announceDeclined(io, p, reason) : cannotDecline));
    });
  });

export const clientRoutes = (app: Hono, on: On) => {
  app.get("/p/:token", on.page(proposal));
  app.get("/p/:token/pdf", on.page(pdf));
  app.post("/p/:token/viewed", on.page(viewed));
  app.post("/p/:token/questions", on.page(ask));
  app.post("/p/:token/accept", on.page(accept));
  app.post("/p/:token/decline", on.page(decline));
};
