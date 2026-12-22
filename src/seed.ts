//purity:shell
import { sql } from "./db.js";
import { fingerprint, freeze } from "./model.js";
import { liveDoc } from "./proposals.js";
import { defaultSelections } from "./pricing.js";
import { bodyOf, brand, expiryDay, fitout, hoursBefore, lastTouched, owner, photos, picksOne, priceList, pricedItems, seo, template, website, type ProposalSeed, type Timeline } from "./seed-data.js";
import * as store from "./store.js";

const make = async (p: ProposalSeed, opts: { template?: boolean; expires?: number } = {}): Promise<number> => {
  const id = await store.createProposal({
    title: p.title,
    subtitle: p.subtitle,
    client_name: p.client[0],
    client_company: p.client[1],
    client_email: p.client[2],
    currency: "USD",
    tax_mode: "exclusive",
    gst_rate_bp: 800,
    discount_bp: (p.discount ?? 0) * 100,
    deposit_bp: (p.deposit ?? 0) * 100,
    expires_on: expiryDay(Date.now(), opts.expires),
    is_template: opts.template ?? false,
    ...owner,
  });
  for (const s of p.sections) {
    const sid = await store.addSection(id, { kind: s.kind, heading: s.heading, body: bodyOf(s), pick_one: picksOne(s) });
    const items = pricedItems(s);
    if (items) await store.saveItems(sid, items);
  }
  await store.refreshValue(id);
  return id;
};

const hoursAgo = (h: number) => new Date(Date.now() - h * 3600000);

const at = (id: number, f: Timeline) =>
  sql`update proposals set
    created_at = ${hoursAgo(f.created ?? 1)}, updated_at = ${hoursAgo(lastTouched(f))},
    status = case when ${f.sent ?? null}::int is null then status else 'sent' end,
    sent_at = ${hoursBefore(Date.now(), f.sent)},
    first_viewed_at = ${f.viewed ? hoursAgo(f.viewed[0]) : null}, last_viewed_at = ${f.viewed ? hoursAgo(f.viewed[1]) : null},
    view_count = ${f.viewed?.[2] ?? 0}
    where id = ${id}`;

const happened = (id: number, kind: string, actor: string, hours: number, detail = "") =>
  sql`insert into activity (proposal_id, kind, actor, detail, at) values (${id}, ${kind}, ${actor}, ${detail}, ${hoursAgo(hours)})`;

export const seed = async (): Promise<boolean> => {
  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from proposals`;
  if (n) return false;
  await store.saveSettings({ business_name: "Fern & Field", accent: "#1d6b57", notify_email: owner.owner_email, currency: "USD", tax_mode: "exclusive", gst_rate_bp: 800 });

  const web = await make(website, { expires: 21 });
  await at(web, { created: 52, sent: 48, viewed: [30, 2, 4] });
  await happened(web, "created", owner.owner_name, 52);
  await happened(web, "sent", owner.owner_name, 48, "Emailed to sarah@maplestreetdental.example.com");
  await happened(web, "viewed", "Sarah Mitchell", 30, "Opened for the first time");
  const q1 = await store.ask(web, { asked_by: "Sarah Mitchell", asked_email: "sarah@maplestreetdental.example.com", body: "Can we move our current booking system across, or do we start fresh?" });
  await store.answer(web, q1, "We can bring your existing patients and booking types across. It's included in Growth and Practice.", owner.owner_name);
  await sql`update questions set asked_at = ${hoursAgo(29)}, answered_at = ${hoursAgo(26)} where id = ${q1}`;
  await happened(web, "question", "Sarah Mitchell", 29, "Can we move our current booking system across, or do we start fresh?");
  await happened(web, "answer", owner.owner_name, 26);
  const q2 = await store.ask(web, { asked_by: "Sarah Mitchell", asked_email: "sarah@maplestreetdental.example.com", body: "Does the care plan include changes to opening hours and holiday notices?" });
  await sql`update questions set asked_at = ${hoursAgo(2)} where id = ${q2}`;
  await happened(web, "question", "Sarah Mitchell", 2, "Does the care plan include changes to opening hours and holiday notices?");

  const coffee = await make(brand);
  await at(coffee, { created: 200, sent: 190, viewed: [180, 170, 3], decided: 170 });
  const secs = await store.sectionsFor(coffee);
  const p = (await store.proposalById(coffee))!;
  const doc = await liveDoc(p);
  const frozen = freeze(doc, defaultSelections(secs), {
    name: "Emily Brooks",
    email: "emily@tidewatercoffee.example.com",
    signature: { kind: "typed", text: "Emily Brooks" },
    ip: "203.0.113.24",
    user_agent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X)",
    accepted_at: hoursAgo(170).toISOString(),
  });
  await store.accept(coffee, frozen, fingerprint(frozen));
  await sql`update proposals set decided_at = ${hoursAgo(170)}, updated_at = ${hoursAgo(170)} where id = ${coffee}`;
  await sql`update acceptances set created_at = ${hoursAgo(170)} where proposal_id = ${coffee}`;
  await happened(coffee, "created", owner.owner_name, 200);
  await happened(coffee, "sent", owner.owner_name, 190);
  await happened(coffee, "viewed", "Emily Brooks", 180, "Opened for the first time");
  await happened(coffee, "accepted", "Emily Brooks", 170);

  const office = await make(fitout);
  await at(office, { created: 3 });
  await happened(office, "created", owner.owner_name, 3);

  const retainer = await make(seo, { expires: 12 });
  await at(retainer, { created: 30, sent: 28 });
  await happened(retainer, "created", owner.owner_name, 30);
  await happened(retainer, "sent", owner.owner_name, 28, "Emailed to olivia@lakesidept.example.com");

  const shoot = await make(photos);
  await at(shoot, { created: 400, sent: 390, viewed: [380, 300, 2], decided: 300 });
  await store.decline(shoot, "We've decided to shoot in-house this season.");
  await sql`update proposals set decided_at = ${hoursAgo(300)}, updated_at = ${hoursAgo(300)} where id = ${shoot}`;
  await happened(shoot, "sent", owner.owner_name, 390);
  await happened(shoot, "declined", "David Kim", 300, "We've decided to shoot in-house this season.");

  await make(template, { template: true });
  for (const i of priceList) await store.savePriceItem(null, i);
  return true;
};
