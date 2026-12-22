import { isExpired, type Frozen, type Proposal, type ProposalDoc } from "./model.js";
import { defaultSelections, quote, type Quote, type Section, type Selections } from "./pricing.js";
import type { Settings } from "./store.js";
import type { DocState } from "./views/proposal.js";

export type View = { doc: ProposalDoc; state: DocState; selections: Selections; quote: Quote };

export const isAccepted = (p: Pick<Proposal, "status">) => p.status === "accepted";

export const docOf = (p: Proposal, settings: Settings, sections: Section[]): ProposalDoc => ({
  brand: { business_name: settings.business_name, accent: settings.accent, logo_upload_id: settings.logo_upload_id },
  proposal: {
    id: p.id, title: p.title, subtitle: p.subtitle, client_name: p.client_name, client_company: p.client_company, cover_upload_id: p.cover_upload_id,
    expires_on: p.expires_on, currency: p.currency, tax_mode: p.tax_mode, gst_rate_bp: p.gst_rate_bp, discount_bp: p.discount_bp,
    deposit_bp: p.deposit_bp, owner_name: p.owner_name, owner_email: p.owner_email,
  },
  sections,
});

export const acceptedView = (a: { frozen: Frozen; fingerprint: string }): View => ({
  doc: a.frozen.doc,
  state: { kind: "accepted", frozen: a.frozen, fingerprint: a.fingerprint },
  selections: a.frozen.selections,
  quote: a.frozen.quote,
});

const stateOf = (p: Proposal, now: Date, preview: boolean): DocState => {
  if (preview) return { kind: "preview" };
  if (p.status === "declined") return { kind: "declined", reason: p.decline_reason, at: p.decided_at };
  if (p.status === "draft") return { kind: "draft" };
  return isExpired(p, now) ? { kind: "expired" } : { kind: "open" };
};

export const currentView = (p: Proposal, doc: ProposalDoc, now: Date, preview: boolean): View => {
  const selections = defaultSelections(doc.sections);
  return { doc, state: stateOf(p, now, preview), selections, quote: quote(doc.sections, selections, doc.proposal) };
};
