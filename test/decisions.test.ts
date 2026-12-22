import assert from "node:assert/strict";
import { test } from "node:test";
import { answerTo, followable, kinds, requested, sendPlan, unlocked, withdrawable } from "../src/api-rules.js";
import { acceptance } from "../src/client-rules.js";
import type { Proposal, ProposalDoc } from "../src/model.js";
import { editedSettings } from "../src/staff-rules.js";
import type { Settings } from "../src/store.js";

const proposal = (status: Proposal["status"], client_email = "ana@example.com") => ({ status, client_email, client_name: "Ana", owner_email: "owner@example.com", is_template: false }) as Proposal;

test("what may still be done to a proposal", () => {
  const cases = [
    [unlocked, undefined, 404],
    [unlocked, proposal("accepted"), 409],
    [unlocked, proposal("draft"), undefined],
    [withdrawable, proposal("draft"), 409],
    [withdrawable, proposal("sent"), undefined],
    [followable, proposal("sent", ""), 409],
    [followable, proposal("sent"), undefined],
  ] as const;
  for (const [check, p, status] of cases) assert.equal(check(p, kinds.proposals).refused?.status, status);
});

test("a body is refused before what is in it", () => {
  const refuse = () => ({ ok: false as const, problem: { code: "X", message: "", fix: "" } });
  assert.equal(requested("[1]", refuse).refused?.status, 400);
  assert.equal(requested("{}", refuse).refused?.status, 422);
});

test("who is emailed", () => {
  const plan = sendPlan({ how: "email", client_email: "new@example.com", note: "" }, proposal("draft"), { email: "" });
  assert.equal(plan.byEmail, true);
  assert.equal(plan.next.client_email, "new@example.com");
  assert.equal(plan.replyTo, "owner@example.com");
  assert.equal(sendPlan({ how: "link", note: "" }, proposal("draft"), { email: "me@example.com" }).detail, "Link copied");
  assert.equal(answerTo({ asked_email: "" }, proposal("sent")), "ana@example.com");
  assert.equal(answerTo({ asked_email: "not an address" }, proposal("sent")), undefined);
});

test("a webhook secret is made only when the first address is saved", () => {
  const current = { business_name: "B", webhook_url: "", webhook_secret: "" } as Settings;
  const made = (url: string, secret: string) => editedSettings({ webhook_url: url }, { ...current, webhook_secret: secret }, false, () => "whsec_new").save;
  assert.equal(made("https://hooks.example.com/x", "")?.webhook_secret, "whsec_new");
  assert.equal(made("https://hooks.example.com/x", "old")?.webhook_secret, undefined);
  assert.equal(made("", "")?.webhook_secret, undefined);
  assert.ok(editedSettings({ webhook_url: "http://127.0.0.1" }, current, false, () => "x").error);
});

test("accepting needs every choice made", () => {
  const item = (id: number) => ({ id, name: "A", description: "", unit_price: 100, quantity: 1, unit: "", mode: "fixed", selected: false, recommended: false, qty_editable: false, qty_min: 1, qty_max: 1, recurring: "once" });
  const doc = { proposal: { tax_mode: "none", gst_rate_bp: 0, discount_bp: 0, deposit_bp: 0 }, sections: [{ id: 1, kind: "pricing", heading: "Pick", body: "", pick_one: true, image_upload_id: null, items: [item(1), item(2)] }] } as unknown as ProposalDoc;
  const form = { name: "Ana", email: "ana@example.com", signature: { kind: "typed" as const, text: "Ana" }, incomplete: "" };
  const signed = acceptance({ doc, b: { selections: { picks: { "1": 2 } } }, form, ip: "", userAgent: undefined, now: new Date(0) });
  assert.equal(signed.told?.total_cents, 100);
});
