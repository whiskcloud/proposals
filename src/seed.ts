//purity:shell
import { sql } from "./db.js";
import { io } from "./io.js";
import { fingerprint, freeze } from "./model.js";
import { liveDoc } from "./proposals.js";
import { defaultSelections } from "./pricing.js";
import { activityOf, brand, fitout, owner, photos, priceList, proposalRow, sampleSignature, sectionRows, seo, template, timelineRow, webQuestions, website, type Happening, type ProposalSeed, type Timeline } from "./seed-data.js";
import { inTurn } from "./in-turn.js";
import * as store from "./store.js";

const addSection = async (id: number, row: ReturnType<typeof sectionRows>[number]) => {
  const sid = await store.addSection(id, row.section);
  if (row.items) await store.saveItems(sid, row.items);
};

const make = async (p: ProposalSeed, opts: { template?: boolean; expires?: number } = {}): Promise<number> => {
  const id = await store.createProposal(proposalRow(p, Date.now(), opts));
  await inTurn(sectionRows(p), (row) => addSection(id, row));
  await store.refreshValue(id);
  return id;
};

const hoursAgo = (h: number) => new Date(Date.now() - h * 3600000);

const at = (id: number, f: Timeline) => {
  const t = timelineRow(f, Date.now());
  return sql`update proposals set
    created_at = ${t.created}, updated_at = ${t.updated},
    status = case when ${t.sentHours}::int is null then status else 'sent' end,
    sent_at = ${t.sent},
    first_viewed_at = ${t.firstViewed}, last_viewed_at = ${t.lastViewed},
    view_count = ${t.views}
    where id = ${id}`;
};

const tell = (id: number, rows: Happening[]) =>
  inTurn(rows, ([kind, actor, hours, detail = ""]) => sql`insert into activity (proposal_id, kind, actor, detail, at) values (${id}, ${kind}, ${actor}, ${detail}, ${hoursAgo(hours)})`);

const ask = (id: number, body: string) => store.ask(id, { asked_by: "Sarah Mitchell", asked_email: "sarah@maplestreetdental.example.com", body });

const answeredQuestion = async (id: number) => {
  const q = await ask(id, webQuestions.first);
  await store.answer(id, q, "We can bring your existing patients and booking types across. It's included in Growth and Practice.", owner.owner_name);
  await sql`update questions set asked_at = ${hoursAgo(29)}, answered_at = ${hoursAgo(26)} where id = ${q}`;
};

const signSample = async (id: number) => {
  const secs = await store.sectionsFor(id);
  const p = (await store.proposalById(id))!;
  const doc = await liveDoc(io, p);
  const frozen = freeze(doc, defaultSelections(secs), sampleSignature(hoursAgo(170)));
  await store.accept(id, frozen, fingerprint(frozen));
  await sql`update proposals set decided_at = ${hoursAgo(170)}, updated_at = ${hoursAgo(170)} where id = ${id}`;
  await sql`update acceptances set created_at = ${hoursAgo(170)} where proposal_id = ${id}`;
};

const declineSample = async (id: number) => {
  await store.decline(id, "We've decided to shoot in-house this season.");
  await sql`update proposals set decided_at = ${hoursAgo(300)}, updated_at = ${hoursAgo(300)} where id = ${id}`;
};

export const seed = async (): Promise<boolean> => {
  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from proposals`;
  if (n) return false;
  await store.saveSettings({ business_name: "Fern & Field", accent: "#1d6b57", notify_email: owner.owner_email, currency: "USD", tax_mode: "exclusive", gst_rate_bp: 800 });

  const web = await make(website, { expires: 21 });
  await at(web, { created: 52, sent: 48, viewed: [30, 2, 4] });
  await tell(web, activityOf.webStart);
  await answeredQuestion(web);
  await tell(web, activityOf.webAnswered);
  const q2 = await ask(web, webQuestions.second);
  await sql`update questions set asked_at = ${hoursAgo(2)} where id = ${q2}`;
  await tell(web, activityOf.webAsked);

  const coffee = await make(brand);
  await at(coffee, { created: 200, sent: 190, viewed: [180, 170, 3], decided: 170 });
  await signSample(coffee);
  await tell(coffee, activityOf.coffee);

  const office = await make(fitout);
  await at(office, { created: 3 });
  await tell(office, activityOf.office);

  const retainer = await make(seo, { expires: 12 });
  await at(retainer, { created: 30, sent: 28 });
  await tell(retainer, activityOf.retainer);

  const shoot = await make(photos);
  await at(shoot, { created: 400, sent: 390, viewed: [380, 300, 2], decided: 300 });
  await declineSample(shoot);
  await tell(shoot, activityOf.shoot);

  await make(template, { template: true });
  await inTurn(priceList, (i) => store.savePriceItem(null, i));
  return true;
};
