import { missingChoices, type Section, type Selections } from "./pricing.js";
import { asBody } from "./requests.js";
import { acceptProblems, isOpenToClient, strokesToPath, text, type Proposal, type Signature } from "./model.js";

export const jsonObject = (v: unknown): Readonly<Record<string, unknown>> => asBody(v) ?? {};

export const openTo = (p: Proposal | undefined, now: Date) => (p && isOpenToClient(p, now) ? p : undefined);

export const isDraft = (p: Pick<Proposal, "status">) => p.status === "draft";

export const acceptedOnly = (p: Proposal | undefined) => (p?.status === "accepted" ? p : undefined);

export const ipFrom = (forwarded: string | undefined, real: string | undefined) => (forwarded ?? real ?? "").split(",")[0].trim().slice(0, 64);

export const pdfName = (title: string) => title.replace(/[^\w .-]+/g, "").slice(0, 60) || "proposal";

export const emptyQuestion = (body: string) => body.length < 2;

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

export const chosen = (sections: Section[], selections: Selections) => {
  const [unchosen] = missingChoices(sections, selections);
  return unchosen ? { ok: false as const, message: `Choose one option in "${unchosen.heading || "the packages"}".` } : { ok: true as const };
};
