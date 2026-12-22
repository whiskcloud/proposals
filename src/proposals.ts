import { newSection } from "./editing.js";
import { alertEmail, type Alert } from "./emails.js";
import { email, emit } from "./events.js";
import type { Proposal, ProposalDoc } from "./model.js";
import type { Io } from "./ports.js";
import { acceptedView, currentView, docOf, isAccepted, type View } from "./proposal-view.js";
import { readIf } from "./in-turn.js";

export type { View } from "./proposal-view.js";

export const liveDoc = (io: Io, p: Proposal): Promise<ProposalDoc> =>
  io.store.settings().then((settings) => io.store.sectionsFor(p.id).then((sections) => docOf(p, settings, sections)));

export const view = (io: Io, p: Proposal, now: Date, preview = false): Promise<View> =>
  readIf(isAccepted(p) && p.id, io.store.acceptance).then((a) => (a ? acceptedView(a) : liveDoc(io, p).then((doc) => currentView(p, doc, now, preview))));

export const editLink = (base: string, p: Pick<Proposal, "id">) => `${base}/proposals/${p.id}`;

export const alert = (io: Io, p: Proposal, a: Alert): Promise<unknown> =>
  io.store.settings().then((s) => {
    const to = s.notify_email || p.owner_email;
    return to ? email(io, `alert.${a.kind}`, alertEmail(s, p, to, a, editLink(io.baseUrl(), p))) : undefined;
  });

export const proposalRef = (p: Proposal, url: string, extra: Record<string, unknown> = {}) => ({
  id: p.id,
  title: p.title,
  client: { name: p.client_name, company: p.client_company, email: p.client_email },
  currency: p.currency,
  value_cents: p.value_cents,
  url,
  ...extra,
});

export const webhook = (io: Io, event: Parameters<typeof emit>[1], p: Proposal, extra: Record<string, unknown> = {}) =>
  emit(io, event, { proposal: proposalRef(p, io.link(p.token), extra) });

export const starterSections = (io: Io, id: number) =>
  io.store.addSection(id, { kind: "text", heading: "The project", body: "", pick_one: false }).then(() => io.store.addSection(id, newSection("pricing")));
