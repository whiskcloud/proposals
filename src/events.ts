//purity:shell
import { randomUUID } from "node:crypto";
import { failureText, fromHeader, pending, refusalText, webhookId } from "./delivery.js";
import { isDemo } from "./demo.js";
import type { Mail } from "./emails.js";
import { webhookSignature, type WebhookEvent } from "./model.js";
import { postJson } from "./outbound.js";
import * as store from "./store.js";
import { enqueue, isPreview, log, queueAvailable, whiskApi } from "./whisk.js";

const dispatch = async (name: string, data: Record<string, unknown>, dedupe: string, run: () => Promise<void>) => {
  const inline = () => void run().catch((err) => log.warn({ err: String(err), name }, "background work failed"));
  const runNow = !queueAvailable() || isPreview();
  if (runNow) return inline();
  try {
    await enqueue(name, data, dedupe);
  } catch (err) {
    log.warn({ err: String(err), name }, "queue refused the event; running it now");
    inline();
  }
};

export const email = async (kind: string, m: Mail) => {
  try {
    if (!m.to) return;
    const id = await store.queueEmail({ kind, ...m });
    const s = await store.settings();
    const demo = isDemo();
    if (demo) return void (await store.markEmail(id, "demo"));
    if (!s.email_on) return void (await store.markEmail(id, "skipped", "Email is off."));
    await dispatch("email.send", { email_id: id }, `email-${id}`, () => sendEmailNow(id));
  } catch (err) {
    log.error({ err: String(err), kind }, "could not queue an email");
  }
};

export const sendEmailNow = async (id: number, last = true) => {
  const e = pending(await store.emailById(id));
  if (!e) return;
  try {
    const s = await store.settings();
    await whiskApi("/email/send", { to: e.to_email, subject: e.subject, html: e.html, text: e.text, from: fromHeader(s), reply_to: e.reply_to || undefined });
    await store.markEmail(id, "sent");
  } catch (err) {
    if (last) await store.markEmail(id, "failed", String((err as Error).message ?? err));
    throw err;
  }
};

export const emit = async (event: WebhookEvent | "ping", data: Record<string, unknown>) => {
  try {
    const s = await store.settings();
    if (!s.webhook_url) return;
    const payload = { id: `evt_${randomUUID()}`, type: event, created_at: new Date().toISOString(), data };
    const demo = isDemo();
    const id = await store.recordDelivery(event, s.webhook_url, payload, demo ? "demo" : "pending");
    if (demo) return;
    await dispatch("webhook.deliver", { delivery_id: id }, `delivery-${id}`, () => deliverWebhookNow(id));
  } catch (err) {
    log.error({ err: String(err), event }, "could not queue a webhook");
  }
};

const attempt = async (d: store.Delivery, secret: string) => {
  const body = JSON.stringify(d.payload);
  const t = Math.floor(Date.now() / 1000);
  try {
    const headers = {
      "content-type": "application/json",
      "user-agent": "proposals-webhooks/1",
      "webhook-id": webhookId(d.payload, d.id),
      "webhook-event": d.event,
      "webhook-signature": webhookSignature(secret, t, body),
    };
    const res = await postJson(d.url, headers, body, 10_000);
    return { status: res.status, error: refusalText(res) };
  } catch (err) {
    return { status: null, error: failureText(err as Error) };
  }
};

export const deliverWebhookNow = async (id: number) => {
  const d = pending(await store.deliveryById(id));
  if (!d) return;
  const { webhook_secret } = await store.settings();
  const { status, error } = await attempt(d, webhook_secret);
  await store.deliveryAttempt(id, status, error);
  if (error) throw new Error(error);
};
