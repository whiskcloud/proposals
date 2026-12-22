import { webhookSignature } from "./model.js";

export const fromHeader = (s: { email_from: string; business_name: string }) =>
  s.email_from ? `"${s.business_name.replace(/["\\\r\n]/g, "")}" <${s.email_from}>` : undefined;

export const pending = <T extends { status: string }>(row: T | undefined) => (row?.status === "pending" ? row : undefined);

export const webhookId = (payload: unknown, deliveryId: number) => String((payload as { id?: string }).id ?? deliveryId);

export const refusalText = (res: { status: number; ok: boolean }) => (res.ok ? "" : `The receiver answered ${res.status}.`);

export const failureText = (err: Error) => (err.name === "TimeoutError" ? "No answer within 10 seconds." : `Could not connect: ${err.message}`);

export const emailRequest = (e: { to_email: string; subject: string; html: string; text: string; reply_to: string }, s: { email_from: string; business_name: string }) => ({
  to: e.to_email,
  subject: e.subject,
  html: e.html,
  text: e.text,
  from: fromHeader(s),
  reply_to: e.reply_to || undefined,
});

export const signedRequest = (d: { id: number; event: string; payload: unknown }, secret: string, nowMs: number) => {
  const body = JSON.stringify(d.payload);
  const headers = {
    "content-type": "application/json",
    "user-agent": "proposals-webhooks/1",
    "webhook-id": webhookId(d.payload, d.id),
    "webhook-event": d.event,
    "webhook-signature": webhookSignature(secret, Math.floor(nowMs / 1000), body),
  };
  return { body, headers };
};

export const webhookPayload = (event: string, id: string, now: Date, data: Record<string, unknown>) => ({ id: `evt_${id}`, type: event, created_at: now.toISOString(), data });

export const errorText = (err: unknown) => String((err as Error).message ?? err);
