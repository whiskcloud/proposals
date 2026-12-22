import * as edit from "./editing.js";
import { replyTo } from "./api-rules.js";
import { csv, isEmail, isPublicUrl, shownStatus, statusLabel, text, type Proposal } from "./model.js";
import type { Settings } from "./store.js";
import { posInt } from "./values.js";
import * as views from "./views/staff.js";

export const formFields = (body: Readonly<Record<string, unknown>>): edit.Fields =>
  Object.fromEntries(
    Object.entries(body).map(([k, v]) => [k, Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : typeof v === "string" ? v : ""]),
  );

export const back = (p: Pick<Proposal, "id">, ok?: string, anchor = "") => `/proposals/${p.id}${ok ? `?ok=${ok}` : ""}${anchor}`;

export type UploadBody = { filename?: unknown; content_type?: unknown; size?: unknown; upload_id?: unknown };

export type UploadRequest =
  | { kind: "save"; uploadId: string }
  | { kind: "sign"; filename: string; content_type: string; max_bytes: number }
  | { kind: "refuse"; code: string; message: string };

export const uploadRequest = (b: UploadBody): UploadRequest => {
  if (b.upload_id !== undefined) {
    const uploadId = text(b.upload_id, 80);
    return /^[A-Za-z0-9_-]{6,80}$/.test(uploadId) ? { kind: "save", uploadId } : { kind: "refuse", code: "UPLOAD_INVALID", message: "That upload id is not valid." };
  }
  const type = text(b.content_type, 100);
  if (!/^image\//.test(type)) return { kind: "refuse", code: "NOT_AN_IMAGE", message: "Choose a picture." };
  const size = Number(b.size);
  if (!Number.isFinite(size) || size <= 0 || size > 25 * 1024 ** 2) return { kind: "refuse", code: "TOO_LARGE", message: "The picture must be smaller than 25 MB." };
  return { kind: "sign", filename: text(b.filename, 200) || "picture", content_type: type, max_bytes: Math.ceil(size) };
};

export const homeList = (all: Proposal[], show: string | undefined, now: Date) => {
  const filter = views.filters.find((f) => f.key === show) ?? views.filters[0];
  return { filter: filter.key, list: all.filter((p) => filter.test(shownStatus(p, now))) };
};

export const moveDirection = (by: string | undefined): -1 | 1 => (by === "-1" ? -1 : 1);

export const newKind = (v: string | undefined) => (edit.isNewKind(v) ? v : undefined);

export const sendForm = (f: edit.Fields, p: Proposal) => {
  const name = text(edit.one(f, "client_name"), 120);
  const to = text(edit.one(f, "client_email"), 254).toLowerCase();
  const byEmail = edit.one(f, "how") !== "link";
  const next = { ...p, client_name: name, client_email: to };
  const error = byEmail && !isEmail(to) ? "Enter the client's email address." : to && !isEmail(to) ? "That email address doesn't look right." : "";
  return { name, to, byEmail, next, error };
};

export const canFollowUp = (p: Pick<Proposal, "status" | "client_email">) => p.status === "sent" && isEmail(p.client_email);

export const settingsError = (next: Partial<Settings>) => {
  if (next.email_from && !isEmail(next.email_from)) return "The from address doesn't look like an email address.";
  if (next.notify_email && !isEmail(next.notify_email)) return "The alerts address doesn't look like an email address.";
  if (next.webhook_url && !isPublicUrl(next.webhook_url)) return "The webhook URL must start with https:// and name a public website.";
  return "";
};

export const exportCsv = (proposals: readonly Proposal[], now: Date, link: (token: string) => string) =>
  csv(
    ["id", "title", "client", "company", "email", "status", "value", "currency", "sent", "first_opened", "views", "decided", "valid_until", "link"],
    proposals.map((p) => [p.id, p.title, p.client_name, p.client_company, p.client_email, statusLabel[shownStatus(p, now)], (p.value_cents / 100).toFixed(2), p.currency, p.sent_at ?? "", p.first_viewed_at ?? "", p.view_count, p.decided_at ?? "", p.expires_on ?? "", link(p.token)]),
  );

export const proposalChange = (f: edit.Fields, p: Proposal) => ({ ...edit.proposalFields(f, p), ...(edit.one(f, "cover") === "remove" ? { cover_upload_id: null } : {}) });

export const listPick = (f: edit.Fields) => (edit.one(f, "add") === "list" ? posInt(edit.one(f, "from_list")) : undefined);

export const sectionEdit = (f: edit.Fields, s: { id: number; kind: string }, p: Proposal) => ({
  pricing: s.kind === "pricing",
  reshaped: edit.one(f, "add") !== undefined || edit.one(f, "remove") !== undefined,
  to: back(p, undefined, `#s${s.id}`),
});

export const sending = (f: edit.Fields, p: Proposal, by: { email: string }) => {
  const form = sendForm(f, p);
  return {
    ...form,
    fields: { client_name: form.name, client_email: form.to },
    detail: form.byEmail ? `Emailed to ${form.to}` : "Link copied",
    note: text(edit.one(f, "note"), 4000),
    replyTo: replyTo(by, p),
    done: form.byEmail ? "sent" : "marked",
  };
};

export const editedSettings = (f: edit.Fields, current: Settings, demo: boolean, newSecret: () => string) => {
  const next = edit.settingsFields(f, current, demo);
  const error = settingsError(next);
  if (error) return { error };
  const secret = next.webhook_url && !current.webhook_secret ? { webhook_secret: newSecret() } : {};
  return { save: { ...next, ...secret, ...(edit.one(f, "logo") === "remove" ? { logo_upload_id: null } : {}) } };
};

export const itemById = <T extends { id: number }>(items: readonly T[], id: number) => items.find((i) => i.id === id);
