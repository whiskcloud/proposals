import { missingChoices, normalise, type Section, type Selections } from "./pricing.js";
import { asBody } from "./requests.js";
import { acceptProblems, fingerprint, freeze, isOpenToClient, strokesToPath, text, type Proposal, type ProposalDoc, type Signature } from "./model.js";

export const jsonObject = (v: unknown): Readonly<Record<string, unknown>> => asBody(v) ?? {};

export const openTo = (p: Proposal | undefined, now: Date) => (p && isOpenToClient(p, now) ? p : undefined);

export const ipFrom = (forwarded: string | undefined, real: string | undefined) => (forwarded ?? real ?? "").split(",")[0].trim().slice(0, 64);

export const pdfName = (title: string) => title.replace(/[^\w .-]+/g, "").slice(0, 60) || "proposal";

export const tooManyOpen = (questions: readonly { answer: string }[]) => questions.filter((q) => !q.answer).length >= 20;

const signatureOf = (raw: unknown): Signature | undefined => {
  const sig = (raw ?? {}) as { kind?: string; text?: unknown; strokes?: unknown };
  if (sig.kind === "typed") return { kind: "typed", text: text(sig.text, 120) };
  if (sig.kind !== "drawn") return undefined;
  const path = strokesToPath(sig.strokes);
  return path ? { kind: "drawn", path } : undefined;
};

export const acceptForm = (b: Readonly<Record<string, unknown>>) => {
  const form = { name: text(b.name, 120), email: text(b.email, 254).toLowerCase(), signature: signatureOf(b.signature) };
  return { ...form, incomplete: acceptProblems(form).join(" ") };
};

const chosen = (sections: Section[], selections: Selections) => {
  const [unchosen] = missingChoices(sections, selections);
  return unchosen ? { ok: false as const, message: `Choose one option in "${unchosen.heading || "the packages"}".` } : { ok: true as const };
};

export const clientNames = (name: string) => ({ logged: name || "Client", told: name || "Your client" });

export const questionFrom = (b: Readonly<Record<string, unknown>>, body: string, p: Pick<Proposal, "client_name">) => {
  const name = text(b.name, 120) || p.client_name;
  return { row: { asked_by: name, asked_email: text(b.email, 254), body }, ...clientNames(name) };
};

type Signing = { doc: ProposalDoc; b: Readonly<Record<string, unknown>>; form: ReturnType<typeof acceptForm>; ip: string; userAgent: string | undefined; now: Date };

export const acceptance = (p: Signing) => {
  const selections = normalise(p.doc.sections, p.b.selections);
  const choice = chosen(p.doc.sections, selections);
  if (!choice.ok) return { missing: choice.message };
  const frozen = freeze(p.doc, selections, {
    name: p.form.name,
    email: p.form.email,
    signature: p.form.signature!,
    ip: p.ip,
    user_agent: (p.userAgent ?? "").slice(0, 300),
    accepted_at: p.now.toISOString(),
  });
  const fp = fingerprint(frozen);
  const told = { accepted_by: { name: p.form.name, email: p.form.email }, total_cents: frozen.quote.once.total, monthly_cents: frozen.quote.month.total, lines: frozen.quote.lines, fingerprint: fp };
  return { frozen, fingerprint: fp, told };
};
