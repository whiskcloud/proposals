//purity:shell
import type { Context, Hono } from "hono";
import { html } from "hono/html";
import { acceptForm, acceptedOnly, chosen, emptyQuestion, ipFrom, isDraft, jsonObject, openTo, pdfName, tooManyOpen } from "../client-rules.js";
import { acceptedReceipt } from "../emails.js";
import { email } from "../events.js";
import { freeze, fingerprint, text } from "../model.js";
import { normalise } from "../pricing.js";
import { pdfFor } from "../compiler.js";
import { alert, liveDoc, view, webhook } from "../proposals.js";
import * as store from "../store.js";
import { accentOf, docLayout } from "../views/layout.js";
import { proposalPage } from "../views/proposal.js";
import { clientLink, img } from "../web.js";

const fail = (c: Context, status: 400 | 404 | 409, code: string, message: string) => c.json({ error: { code, message } }, status);

const json = async (c: Context) => jsonObject(await c.req.json().catch(() => ({})));

const notReady = async (c: Context, status: 404 | 200, title: string) => {
  const s = await store.settings();
  return c.html(
    docLayout({ title, accent: accentOf(s), data: {}, body: html`<div class="closed" style="max-width:520px;margin:18vh auto 0"><h2>${title}</h2><p class="muted" style="margin:0">${s.business_name}</p></div>` }),
    status,
  );
};

const ipOf = (c: Context) => ipFrom(c.req.header("x-forwarded-for"), c.req.header("x-real-ip"));

export const clientRoutes = (app: Hono) => {
  app.get("/p/:token", async (c) => {
    const p = await store.proposalByToken(c.req.param("token"));
    if (!p) return notReady(c, 404, "This link doesn't work");
    const draft = isDraft(p);
    if (draft) return notReady(c, 200, "This proposal isn't ready yet");
    const v = await view(p, new Date());
    const page = proposalPage({ ...v, questions: await store.questions(p.id), token: p.token, img, justAccepted: c.req.query("accepted") === "1" });
    c.header("Cache-Control", "no-store");
    c.header("Referrer-Policy", "no-referrer");
    return c.html(page);
  });

  app.get("/p/:token/pdf", async (c) => {
    const p = await store.proposalByToken(c.req.param("token"));
    const decided = acceptedOnly(p);
    const a = decided ? await store.acceptance(decided.id) : undefined;
    if (!p || !a) return c.text("Not found", 404);
    const pdf = await pdfFor(a.frozen, a.fingerprint, clientLink(p.token));
    return c.body(new Uint8Array(pdf), 200, {
      "content-type": "application/pdf",
      "content-disposition": `inline; filename="${pdfName(p.title)}.pdf"`,
      "cache-control": "private, max-age=3600",
    });
  });

  app.post("/p/:token/viewed", async (c) => {
    const p = openTo(await store.proposalByToken(c.req.param("token")), new Date());
    if (!p) return c.json({ ok: true });
    const first = await store.recordView(p.id);
    if (first) {
      await store.log(p.id, "viewed", p.client_name || "Client", "Opened for the first time");
      await alert(p, { kind: "viewed", who: p.client_name || "Your client", detail: "" });
      await webhook("proposal.viewed", p);
    }
    return c.json({ ok: true });
  });

  app.post("/p/:token/questions", async (c) => {
    const p = openTo(await store.proposalByToken(c.req.param("token")), new Date());
    if (!p) return fail(c, 404, "NOT_OPEN", "This proposal isn't taking questions.");
    const b = await json(c);
    const body = text(b.body, 2000);
    const empty = emptyQuestion(body);
    if (empty) return fail(c, 400, "QUESTION_EMPTY", "Type your question.");
    const full = tooManyOpen(await store.questions(p.id));
    if (full) return fail(c, 409, "TOO_MANY_QUESTIONS", "There are already 20 questions waiting. We'll answer those first.");
    const name = text(b.name, 120) || p.client_name;
    await store.ask(p.id, { asked_by: name, asked_email: text(b.email, 254), body });
    await store.log(p.id, "question", name || "Client", body);
    await alert(p, { kind: "question", who: name || "Your client", detail: body });
    return c.json({ ok: true }, 201);
  });

  app.post("/p/:token/accept", async (c) => {
    const p = await store.proposalByToken(c.req.param("token"));
    if (!p) return fail(c, 404, "NOT_FOUND", "This link doesn't work.");
    const open = openTo(p, new Date());
    if (!open) return fail(c, 409, "NOT_OPEN", "This proposal can no longer be accepted.");
    const b = await json(c);
    const form = acceptForm(b);
    if (form.incomplete) return fail(c, 400, "ACCEPT_INCOMPLETE", form.incomplete);
    const doc = await liveDoc(p);
    const selections = normalise(doc.sections, b.selections);
    const choice = chosen(doc.sections, selections);
    if (!choice.ok) return fail(c, 400, "CHOICE_MISSING", choice.message);
    const frozen = freeze(doc, selections, {
      name: form.name,
      email: form.email,
      signature: form.signature!,
      ip: ipOf(c),
      user_agent: (c.req.header("user-agent") ?? "").slice(0, 300),
      accepted_at: new Date().toISOString(),
    });
    const fp = fingerprint(frozen);
    const accepted = await store.accept(p.id, frozen, fp);
    if (!accepted) return fail(c, 409, "NOT_OPEN", "This proposal can no longer be accepted.");
    const total = frozen.quote.once.total;
    await store.log(p.id, "accepted", form.name, "");
    const s = await store.settings();
    await email("receipt", acceptedReceipt(s, p, form.email, form.name, clientLink(p.token)));
    await alert(p, { kind: "accepted", who: form.name, detail: "" });
    await webhook("proposal.accepted", p, { accepted_by: { name: form.name, email: form.email }, total_cents: total, monthly_cents: frozen.quote.month.total, lines: frozen.quote.lines, fingerprint: fp });
    return c.json({ ok: true });
  });

  app.post("/p/:token/decline", async (c) => {
    const p = openTo(await store.proposalByToken(c.req.param("token")), new Date());
    if (!p) return fail(c, 409, "NOT_OPEN", "This proposal can no longer be declined.");
    const reason = text((await json(c)).reason, 1000);
    const declined = await store.decline(p.id, reason);
    if (!declined) return fail(c, 409, "NOT_OPEN", "This proposal can no longer be declined.");
    await store.log(p.id, "declined", p.client_name || "Client", reason);
    await alert(p, { kind: "declined", who: p.client_name || "Your client", detail: reason });
    await webhook("proposal.declined", p, { reason });
    return c.json({ ok: true });
  });
};
