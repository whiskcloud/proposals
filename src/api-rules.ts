import { blankItem, items, type Fields, type NewKind } from "./editing.js";
import { isEmail, isLocked, type Proposal, type Shown } from "./model.js";
import type { Section } from "./pricing.js";
import { asBody, type Body, type Checked, type Problem } from "./requests.js";
import type { Question } from "./store.js";
import type { ItemInput } from "./store-rules.js";
import { posInt } from "./values.js";

export const endpoints = [
  "GET /api/v1/proposals?status=draft|sent|viewed|expired|accepted|declined&limit=&offset=",
  "POST /api/v1/proposals {template_id?, title?, subtitle?, client?: {name, company, email}, currency?, tax_mode?: exclusive|inclusive|none, tax_rate?, discount?, deposit?, expires_on?: YYYY-MM-DD}",
  "GET /api/v1/proposals/:id   (with sections, items, totals, questions and the share_url)",
  "PATCH /api/v1/proposals/:id {title?, subtitle?, client?, currency?, tax_mode?, tax_rate?, discount?, deposit?, expires_on?}",
  "DELETE /api/v1/proposals/:id",
  "POST /api/v1/proposals/:id/send {how?: email|link, client?: {name, email}, note?}",
  "POST /api/v1/proposals/:id/withdraw   (back to draft; the link shows it as not ready)",
  "POST /api/v1/proposals/:id/follow-up {note?}",
  "POST /api/v1/proposals/:id/duplicate {title?}",
  "POST /api/v1/proposals/:id/questions/:question_id/answer {answer}",
  "GET /api/v1/proposals/:id/acceptance",
  "POST /api/v1/proposals/:id/sections {kind: text|pricing|packages|image, heading?, body?, items?}",
  "PATCH /api/v1/sections/:id {heading?, body?, items?: [{id?, name, description?, unit_price_cents, quantity?, unit?, mode?: fixed|optional, selected?, recommended?, client_quantity?: {min, max}, recurring?: once|month}]}",
  "POST /api/v1/sections/:id/move {by: -1|1}",
  "DELETE /api/v1/sections/:id",
  "GET /api/v1/templates?limit=&offset=",
  "POST /api/v1/templates {from_proposal_id, title?}",
  "GET /api/v1/templates/:id",
  "PATCH /api/v1/templates/:id {title?, subtitle?, currency?, tax_mode?, tax_rate?, discount?, deposit?}",
  "DELETE /api/v1/templates/:id",
  "GET /api/v1/price-items?limit=&offset=",
  "POST /api/v1/price-items {name, description?, unit_price_cents, unit?, recurring?: once|month}",
  "GET /api/v1/price-items/:id",
  "PATCH /api/v1/price-items/:id {name?, description?, unit_price_cents?, unit?, recurring?}",
  "DELETE /api/v1/price-items/:id",
  "GET /api/v1/acceptances?limit=&offset=   (newest first: who signed, what they chose, the totals)",
];

export const idOf = (v: string | undefined) => posInt(v);

export type Kind = { path: "proposals" | "templates"; template: boolean; noun: string };
export const kinds: Record<Kind["path"], Kind> = {
  proposals: { path: "proposals", template: false, noun: "proposal" },
  templates: { path: "templates", template: true, noun: "template" },
};

export const ofKind = (p: Proposal | undefined, k: Kind) => (p && p.is_template === k.template ? p : undefined);

export const notFoundProblem = (k: Kind): Problem => ({ code: `${k.noun.toUpperCase()}_NOT_FOUND`, message: `No ${k.noun} has that id.`, fix: `GET /api/v1/${k.path} lists each ${k.noun}'s id.` });

export const keyProblem = (raw: string): Problem => ({
  code: raw ? "API_KEY_INVALID" : "API_KEY_REQUIRED",
  message: raw ? "That API key is not valid, or it was turned off." : "This needs an API key.",
  fix: "An owner or admin makes keys under Settings > API keys. Send one as Authorization: Bearer <key>.",
});

export const keyActor = (label: string) => `API key "${label}"`;

export const keyOwner = (key: { created_by: string; label: string }) => ({ email: key.created_by.includes("@") ? key.created_by : "", name: keyActor(key.label) });

export const parseBody = (text: string): Checked<Body> => {
  if (!text.trim()) return { ok: true, value: {} };
  const invalid: Checked<Body> = { ok: false, problem: { code: "BODY_INVALID", message: "The body is not a JSON object.", fix: "Send Content-Type: application/json and a body like {\"title\": \"…\"}." } };
  try {
    const parsed = asBody(JSON.parse(text));
    return parsed ? { ok: true, value: parsed } : invalid;
  } catch {
    return invalid;
  }
};

export const wantsTemplate = (b: Body) => b.template_id !== undefined;

export const templateMissing: Problem = { code: "TEMPLATE_NOT_FOUND", message: "No template has that template_id.", fix: "GET /api/v1/templates lists each template's id." };

export const lockedProblem = (p: Proposal): Problem | undefined =>
  isLocked(p)
    ? { code: "PROPOSAL_LOCKED", message: `This proposal was ${p.status} and can't change: what the client decided stays as it was.`, fix: "POST /api/v1/proposals/:id/duplicate makes an editable copy." }
    : undefined;

export const withdrawProblem = (p: Proposal): Problem | undefined =>
  p.status === "sent" ? undefined : { code: "PROPOSAL_NOT_SENT", message: "Only a sent proposal can be withdrawn; this one is a draft.", fix: "POST /api/v1/proposals/:id/send sends it." };

export const followUpProblem = (p: Proposal): Problem | undefined => {
  if (p.status !== "sent") return { code: "PROPOSAL_NOT_SENT", message: `Only a sent proposal gets a follow-up; this one is ${p.status}.`, fix: "Send it first with POST /api/v1/proposals/:id/send." };
  if (isEmail(p.client_email)) return undefined;
  return { code: "CLIENT_EMAIL_MISSING", message: "This proposal has no client email to follow up.", fix: 'PATCH /api/v1/proposals/:id {"client": {"email": "…"}} first.' };
};

export const notAcceptedProblem = (shown: Shown): Problem => ({ code: "NOT_ACCEPTED", message: `This proposal is ${shown}, not accepted.`, fix: "GET /api/v1/acceptances lists the accepted ones." });

export const strangerProblem = (b: Body, section: Pick<Section, "items">): Problem | undefined => {
  const known = new Set(section.items.map((i) => i.id));
  const stranger = ((b.items as { id?: number }[] | undefined) ?? []).find((i) => i.id !== undefined && !known.has(i.id));
  return stranger ? { code: "ITEM_INVALID", message: `Item ${stranger.id} is not in this section.`, fix: "Leave id out for a new item, or use an id from GET /api/v1/proposals/:id." } : undefined;
};

export const moveBy = (b: Body): Checked<-1 | 1> =>
  b.by === -1 || b.by === 1 ? { ok: true, value: b.by } : { ok: false, problem: { code: "MOVE_INVALID", message: "by must be -1 (up) or 1 (down).", fix: 'Send {"by": -1}.' } };

export const starterItems = (kind: NewKind): ItemInput[] | undefined => {
  if (kind === "packages") return [{ ...blankItem(true), name: "Essentials" }, { ...blankItem(true), name: "Complete", recommended: true }];
  return kind === "pricing" ? [blankItem(false)] : undefined;
};

export const firstItems = (kind: NewKind, given: Fields | null, section: Section): ItemInput[] | undefined => (given ? items(given, section) : starterItems(kind));

export const byLatestDecision = (proposals: readonly Proposal[]) =>
  proposals
    .filter((p) => p.status === "accepted")
    .toSorted((a, b) => new Date(b.decided_at ?? 0).getTime() - new Date(a.decided_at ?? 0).getTime());

export const questionJson = (q: Question) => ({ id: q.id, asked_by: q.asked_by, asked_email: q.asked_email, body: q.body, answer: q.answer || null, answered_by: q.answered_by || null, asked_at: q.asked_at, answered_at: q.answered_at });
