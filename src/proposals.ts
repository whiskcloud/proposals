//purity:shell
import { alertEmail, type Alert } from "./emails.js";
import { email, emit } from "./events.js";
import type { Proposal, ProposalDoc } from "./model.js";
import { acceptedView, currentView, docOf, isAccepted, type View } from "./proposal-view.js";
import * as store from "./store.js";
import { baseUrl, clientLink } from "./web.js";

export const liveDoc = async (p: Proposal, s?: store.Settings): Promise<ProposalDoc> => {
  const settings = s ?? (await store.settings());
  return docOf(p, settings, await store.sectionsFor(p.id));
};

export type { View } from "./proposal-view.js";

export const view = async (p: Proposal, now: Date, preview = false): Promise<View> => {
  const accepted = isAccepted(p);
  const a = accepted ? await store.acceptance(p.id) : undefined;
  if (a) return acceptedView(a);
  return currentView(p, await liveDoc(p), now, preview);
};

export const editLink = (p: Pick<Proposal, "id">) => `${baseUrl()}/proposals/${p.id}`;

export const alert = async (p: Proposal, a: Alert) => {
  const s = await store.settings();
  const to = s.notify_email || p.owner_email;
  if (to) await email(`alert.${a.kind}`, alertEmail(s, p, to, a, editLink(p)));
};

export const proposalRef = (p: Proposal, extra: Record<string, unknown> = {}) => ({
  id: p.id,
  title: p.title,
  client: { name: p.client_name, company: p.client_company, email: p.client_email },
  currency: p.currency,
  value_cents: p.value_cents,
  url: clientLink(p.token),
  ...extra,
});

export const webhook = (event: Parameters<typeof emit>[0], p: Proposal, extra: Record<string, unknown> = {}) => emit(event, { proposal: proposalRef(p, extra) });
