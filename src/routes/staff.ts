//purity:shell
import type { Context, Hono } from "hono";
import { randomBytes } from "node:crypto";
import { starterItems } from "../api-rules.js";
import * as edit from "../editing.js";
import { answerEmail, followUpEmail, proposalEmail, testEmail } from "../emails.js";
import { isDemo } from "../demo.js";
import { email, emit } from "../events.js";
import { addDays, dayIn, isEmail, slugify, text, type Proposal } from "../model.js";
import { isAccepted } from "../proposal-view.js";
import { view, webhook } from "../proposals.js";
import { addsFromList, back, canFollowUp, changesShape, exportCsv, formFields, homeList, isPricing, isTemplate, lockedOrNot, moveDirection, needsSecret, newKind, removes, sendForm, settingsError, uploadRequest, type UploadBody } from "../staff-rules.js";
import * as store from "../store.js";
import { message } from "../views/parts.js";
import { proposalPage } from "../views/proposal.js";
import * as views from "../views/staff.js";
import { actor, baseUrl, clientLink, flash, idParam, img, notFound, posInt, render, who } from "../web.js";
import { canAdmin, log, whiskApi } from "../whisk.js";

const fields = async (c: Context) => formFields(await c.req.parseBody({ all: true }));

const isAutosave = (c: Context) => c.req.header("x-autosave") === "1";
const saved = (c: Context, to: string) => {
  const autosave = isAutosave(c);
  return autosave ? c.body(null, 204) : c.redirect(to, 303);
};

const owner = (c: Context) => {
  const id = who(c);
  return { email: id.email ?? "", name: actor(id) };
};
const ownerFields = (c: Context) => ((o) => ({ owner_email: o.email, owner_name: o.name }))(owner(c));

const today = () => dayIn(new Date());

type Editable = { ok: true; p: Proposal } | { ok: false; response: Response };

const gone = (c: Context) => c.json({ error: { code: "NOT_FOUND", message: "That proposal no longer exists." } }, 404);
const decided = (c: Context) => c.json({ error: { code: "LOCKED", message: "This proposal has been decided and can't change." } }, 409);

const editable = async (c: Context, id: number): Promise<Editable> => {
  const found = await store.proposalById(id);
  const autosave = isAutosave(c);
  if (!found) return { ok: false, response: await (autosave ? gone(c) : notFound(c, "proposal")) };
  const { p, locked } = lockedOrNot(found);
  if (locked) return { ok: false, response: autosave ? decided(c) : c.redirect(`/proposals/${p.id}`, 303) };
  return { ok: true, p };
};

const refuseUpload = (c: Context, code: string, message: string, status: 400 | 502) => c.json({ error: { code, message } }, status);

const upload = async (c: Context, save: (uploadId: string) => Promise<unknown>) => {
  const demo = isDemo();
  if (demo) return refuseUpload(c, "DEMO", "Pictures can't be added in the demo.", 400);
  const request = uploadRequest((await c.req.json().catch(() => ({}))) as UploadBody);
  const answers = {
    refuse: async (r: { code: string; message: string }) => refuseUpload(c, r.code, r.message, 400),
    save: async (r: { uploadId: string }) => {
      await save(r.uploadId);
      return c.json({ ok: true });
    },
    sign: async (r: { filename: string; content_type: string; max_bytes: number }) => {
      try {
        const up = await whiskApi<{ id: string; url: string; fields: Record<string, string> }>("/uploads", { filename: r.filename, content_type: r.content_type, max_bytes: r.max_bytes, visibility: "public" });
        return c.json({ id: up.id, url: up.url, fields: up.fields });
      } catch (err) {
        log.warn({ request_id: who(c).requestId, err: String(err) }, "upload not authorised");
        return refuseUpload(c, "UPLOAD_UNAVAILABLE", "Whisk could not start the upload. Try again in a minute.", 502);
      }
    },
  };
  return answers[request.kind](request as never);
};

export const staffRoutes = (app: Hono) => {

  app.get("/", async (c) => {
    const now = new Date();
    const all = await store.proposals(false);
    const { filter, list } = homeList(all, c.req.query("show"), now);
    const [s, feed] = await Promise.all([store.settings(), store.recentActivity(8)]);
    return render(c, "Proposals", views.home({ list, all, filter, feed, currency: s.currency, now, flash: flash(c) }), { tab: "proposals" });
  });

  const starter = async (id: number) => {
    await store.addSection(id, { kind: "text", heading: "The project", body: "", pick_one: false });
    await store.addSection(id, edit.newSection("pricing"));
  };

  app.post("/proposals/new", async (c) => {
    const s = await store.settings();
    const id = await store.createProposal({ ...edit.blankProposal(s, today(), addDays), ...ownerFields(c) });
    await starter(id);
    await store.log(id, "created", actor(who(c)));
    return c.redirect(`/proposals/${id}`, 303);
  });

  app.post("/templates/:id/use", async (c) => {
    const t = await store.proposalById(idParam(c));
    if (!t) return notFound(c, "template");
    const id = await store.duplicate(t.id, false, owner(c));
    if (!id) return notFound(c, "template");
    const s = await store.settings();
    await store.updateProposal(id, { expires_on: addDays(today(), s.valid_days) });
    await store.log(id, "created", actor(who(c)), `From the template ${t.title}`);
    return c.redirect(`/proposals/${id}`, 303);
  });

  app.get("/proposals/:id", async (c) => {
    const p = await store.proposalById(idParam(c));
    if (!p) return notFound(c, "proposal");
    const wasAccepted = isAccepted(p);
    const [sections, activity, questions, prices, accepted] = await Promise.all([
      store.sectionsFor(p.id),
      store.activity(p.id),
      store.questions(p.id),
      store.priceList(),
      wasAccepted ? store.acceptance(p.id) : Promise.resolve(undefined),
    ]);
    return render(c, p.title, views.editor({ p, sections, activity, questions, prices, link: clientLink(p.token), now: new Date(), flash: flash(c), accepted, img }), {
      tab: p.is_template ? "templates" : "proposals",
    });
  });

  app.post("/proposals/:id", async (c) => {
    const found = await editable(c, idParam(c));
    if (!found.ok) return found.response;
    const { p } = found;
    const f = await fields(c);
    const dropCover = removes(f, "cover");
    await store.updateProposal(p.id, { ...edit.proposalFields(f, p), ...(dropCover ? { cover_upload_id: null } : {}) });
    await store.refreshValue(p.id);
    return saved(c, back(p));
  });

  app.post("/proposals/:id/cover", async (c) => {
    const found = await editable(c, idParam(c));
    if (!found.ok) return found.response;
    const { p } = found;
    return upload(c, (uploadId) => store.updateProposal(p.id, { cover_upload_id: uploadId }));
  });

  app.post("/proposals/:id/sections", async (c) => {
    const found = await editable(c, idParam(c));
    if (!found.ok) return found.response;
    const { p } = found;
    const kind = newKind(edit.one(await fields(c), "kind"));
    if (!kind) return c.redirect(back(p), 303);
    const sid = await store.addSection(p.id, edit.newSection(kind));
    const rows = starterItems(kind);
    if (rows) await store.saveItems(sid, rows);
    await store.updateProposal(p.id, {});
    return c.redirect(back(p, undefined, `#s${sid}`), 303);
  });

  type Found = { ok: true; s: NonNullable<Awaited<ReturnType<typeof store.sectionOf>>>; p: Proposal } | { ok: false; response: Response };

  const sectionAndProposal = async (c: Context): Promise<Found> => {
    const s = await store.sectionOf(idParam(c));
    const autosave = isAutosave(c);
    if (!s) return { ok: false, response: await (autosave ? c.json({ error: { code: "NOT_FOUND", message: "That section no longer exists." } }, 404) : notFound(c, "section")) };
    const found = await editable(c, s.proposal_id);
    return found.ok ? { ok: true, s, p: found.p } : found;
  };

  const saveLines = async (proposalId: number, sectionId: number, f: edit.Fields) => {
    const section = (await store.sectionsFor(proposalId)).find((x) => x.id === sectionId);
    const wantsList = addsFromList(f);
    const fromList = wantsList ? await store.priceItem(posInt(edit.one(f, "from_list"))) : undefined;
    if (section) await store.saveItems(sectionId, edit.items(f, section, fromList));
  };

  app.post("/sections/:id", async (c) => {
    const found = await sectionAndProposal(c);
    if (!found.ok) return found.response;
    const { s, p } = found;
    const f = await fields(c);
    await store.updateSection(s.id, edit.sectionFields(f, s));
    const pricing = isPricing(s);
    if (pricing) await saveLines(p.id, s.id, f);
    await store.refreshValue(p.id);
    const structural = changesShape(f);
    return structural ? c.redirect(back(p, undefined, `#s${s.id}`), 303) : saved(c, back(p, undefined, `#s${s.id}`));
  });

  app.post("/sections/:id/move", async (c) => {
    const found = await sectionAndProposal(c);
    if (!found.ok) return found.response;
    const by = moveDirection(edit.one(await fields(c), "by"));
    await store.moveSection(found.p.id, found.s.id, by);
    return c.redirect(back(found.p, undefined, `#s${found.s.id}`), 303);
  });

  app.post("/sections/:id/delete", async (c) => {
    const found = await sectionAndProposal(c);
    if (!found.ok) return found.response;
    await store.deleteSection(found.s.id);
    await store.refreshValue(found.p.id);
    return c.redirect(back(found.p), 303);
  });

  app.post("/sections/:id/image", async (c) => {
    const found = await sectionAndProposal(c);
    if (!found.ok) return found.response;
    return upload(c, (uploadId) => store.updateSection(found.s.id, { image_upload_id: uploadId }));
  });

  app.get("/proposals/:id/preview", async (c) => {
    const p = await store.proposalById(idParam(c));
    if (!p) return notFound(c, "proposal");
    const v = await view(p, new Date(), true);
    c.header("Cache-Control", "no-store");
    return c.html(proposalPage({ ...v, questions: [], token: p.token, img, justAccepted: false }));
  });

  app.get("/proposals/:id/send", async (c) => {
    const found = await editable(c, idParam(c));
    if (!found.ok) return found.response;
    const { p } = found;
    const template = isTemplate(p);
    if (template) return c.redirect(back(p), 303);
    return render(c, "Send", views.sendPage(p, clientLink(p.token)));
  });

  app.post("/proposals/:id/send", async (c) => {
    const found = await editable(c, idParam(c));
    if (!found.ok) return found.response;
    const { p } = found;
    const template = isTemplate(p);
    if (template) return c.redirect(back(p), 303);
    const f = await fields(c);
    const { name, to, byEmail, next, error } = sendForm(f, p);
    if (error) return render(c, "Send", views.sendPage(next, clientLink(p.token), error), { status: 400 });
    await store.updateProposal(p.id, { client_name: name, client_email: to });
    await store.markSent(p.id);
    const by = owner(c);
    await store.log(p.id, "sent", by.name, byEmail ? `Emailed to ${to}` : "Link copied");
    const s = await store.settings();
    if (byEmail) await email("proposal", proposalEmail(s, next, clientLink(p.token), text(edit.one(f, "note"), 4000), by.email || p.owner_email));
    const sent = (await store.proposalById(p.id))!;
    await webhook("proposal.sent", sent);
    return c.redirect(back(p, byEmail ? "sent" : "marked"), 303);
  });

  app.post("/proposals/:id/follow-up", async (c) => {
    const found = await editable(c, idParam(c));
    if (!found.ok) return found.response;
    const { p } = found;
    const sendable = canFollowUp(p);
    if (!sendable) return c.redirect(back(p), 303);
    const by = owner(c);
    const note = text(edit.one(await fields(c), "note"), 2000);
    await email("follow_up", followUpEmail(await store.settings(), p, clientLink(p.token), note, by.email || p.owner_email));
    await store.markFollowedUp(p.id);
    await store.log(p.id, "follow_up", by.name, note);
    return c.redirect(back(p, "followed"), 303);
  });

  app.post("/proposals/:id/draft", async (c) => {
    const found = await editable(c, idParam(c));
    if (!found.ok) return found.response;
    const { p } = found;
    await store.backToDraft(p.id);
    await store.log(p.id, "draft", actor(who(c)));
    return c.redirect(back(p, "draft"), 303);
  });

  app.post("/proposals/:id/questions/:qid", async (c) => {
    const found = await editable(c, idParam(c));
    if (!found.ok) return found.response;
    const { p } = found;
    const body = text(edit.one(await fields(c), "answer"), 2000);
    if (!body) return c.redirect(back(p, undefined, "#questions"), 303);
    const by = actor(who(c));
    const q = await store.answer(p.id, idParam(c, "qid"), body, by);
    if (!q) return c.redirect(back(p, undefined, "#questions"), 303);
    await store.log(p.id, "answer", by, body);
    const to = q.asked_email || p.client_email;
    const reachable = isEmail(to);
    if (reachable) await email("answer", answerEmail(await store.settings(), p, to, clientLink(p.token), { body: q.body, answer: body, by }));
    return c.redirect(back(p, "answered", "#questions"), 303);
  });

  app.post("/proposals/:id/duplicate", async (c) => {
    const p = await store.proposalById(idParam(c));
    if (!p) return notFound(c, "proposal");
    const id = await store.duplicate(p.id, p.is_template, owner(c), `${p.title} (copy)`);
    if (!id) return notFound(c, "proposal");
    const template = isTemplate(p);
    if (!template) await store.updateProposal(id, { expires_on: addDays(today(), (await store.settings()).valid_days) });
    await store.log(id, "created", actor(who(c)), `Copied from ${p.title}`);
    return c.redirect(`/proposals/${id}?ok=copied`, 303);
  });

  app.post("/proposals/:id/template", async (c) => {
    const p = await store.proposalById(idParam(c));
    if (!p) return notFound(c, "proposal");
    const id = await store.duplicate(p.id, true, owner(c));
    return c.redirect(id ? `/proposals/${id}?ok=template` : "/templates", 303);
  });

  app.post("/proposals/:id/delete", async (c) => {
    const p = await store.proposalById(idParam(c));
    if (!p) return notFound(c, "proposal");
    await store.deleteProposal(p.id);
    return c.redirect(p.is_template ? "/templates?ok=deleted" : "/?ok=deleted", 303);
  });

  app.get("/templates", async (c) => render(c, "Templates", views.templatesPage(await store.proposals(true), flash(c)), { tab: "templates" }));

  app.get("/prices", async (c) => {
    const [items, s] = await Promise.all([store.priceList(), store.settings()]);
    const editing = items.find((i) => i.id === posInt(c.req.query("edit")));
    return render(c, "Price list", views.pricesPage(items, s.currency, editing, flash(c)), { tab: "prices" });
  });

  const savePrice = async (c: Context, id: number | null) => {
    const f = edit.priceFields(await fields(c));
    if (f) await store.savePriceItem(id, f);
    return c.redirect(f ? "/prices?ok=saved" : "/prices", 303);
  };
  app.post("/prices", (c) => savePrice(c, null));
  app.post("/prices/:id", (c) => savePrice(c, idParam(c) || null));
  app.post("/prices/:id/delete", async (c) => {
    await store.deletePriceItem(idParam(c));
    return c.redirect("/prices?ok=deleted", 303);
  });

  const adminOnly = async (c: Context, next: () => Promise<void>) => {
    const admin = canAdmin(who(c));
    if (!admin) return render(c, "Not allowed", message("Settings are for owners and admins", ""), { status: 403 });
    await next();
  };
  app.use("/settings", adminOnly);
  app.use("/settings/*", adminOnly);
  app.use("/export.csv", adminOnly);

  const settingsView = async (c: Context, error?: string, newKey?: string) => {
    const [s, emails, deliveries, keys] = await Promise.all([store.settings(), store.recentEmails(12), store.recentDeliveries(12), store.apiKeys()]);
    const api = { keys, base: `${baseUrl()}/api/v1`, newKey };
    return render(c, "Settings", views.settingsPage({ s, emails, deliveries, api, logoUrl: s.logo_upload_id ? img(s.logo_upload_id, 200) : null, demo: isDemo(), flash: flash(c), error, now: new Date() }), {
      tab: "settings",
      status: error ? 400 : 200,
    });
  };

  app.get("/settings", (c) => settingsView(c));

  app.post("/settings", async (c) => {
    const s = await store.settings();
    const f = await fields(c);
    const next = edit.settingsFields(f, s, isDemo());
    const error = settingsError(next);
    if (error) return settingsView(c, error);
    const missing = needsSecret(next, s);
    const secret = missing ? { webhook_secret: `whsec_${randomBytes(24).toString("base64url")}` } : {};
    const dropLogo = removes(f, "logo");
    await store.saveSettings({ ...next, ...secret, ...(dropLogo ? { logo_upload_id: null } : {}) });
    return c.redirect("/settings?ok=saved", 303);
  });

  app.post("/settings/keys", async (c) => {
    const label = text(edit.one(await fields(c), "label"), 80);
    if (!label) return settingsView(c, "Give the key a name, like the system that will use it.");
    const id = who(c);
    const key = await store.createKey(label, id.email || actor(id));
    log.info({ request_id: id.requestId, key: label }, "API key made");
    return settingsView(c, undefined, key);
  });

  app.post("/settings/keys/:id/revoke", async (c) => {
    const k = await store.revokeKey(idParam(c));
    if (k) log.info({ request_id: who(c).requestId, key: k.label }, "API key turned off");
    return c.redirect("/settings?ok=key_off#api", 303);
  });

  app.post("/settings/logo", (c) => upload(c, (uploadId) => store.saveSettings({ logo_upload_id: uploadId })));

  app.post("/settings/webhook-test", async (c) => {
    await emit("ping", { message: "A test from your proposals app." });
    return c.redirect("/settings?ok=test", 303);
  });

  app.post("/settings/email-test", async (c) => {
    const to = who(c).email ?? "";
    const reachable = isEmail(to);
    if (reachable) await email("test", testEmail(await store.settings(), to));
    return c.redirect("/settings?ok=test", 303);
  });

  app.get("/export.csv", async (c) => {
    const now = new Date();
    const ps = await store.proposals(false);
    const body = exportCsv(ps, now, clientLink);
    return c.body(body, 200, { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${slugify("proposals " + today())}.csv"` });
  });
};
