import { emailRequest, errorText, failureText, pending, refusalText, signedRequest, webhookPayload } from "./delivery.js";
import type { Mail } from "./emails.js";
import type { WebhookEvent } from "./model.js";
import type { Io } from "./ports.js";
import type { Delivery } from "./store.js";

const dispatch = (io: Io, name: string, data: Record<string, unknown>, dedupe: string, run: () => Promise<unknown>): Promise<void> => {
  const inline = () => {
    void run().catch((err: unknown) => io.log.warn({ err: String(err), name }, "background work failed"));
  };
  if (!io.queueAvailable() || io.isPreview()) return Promise.resolve(inline());
  return io.enqueue(name, data, dedupe).catch((err: unknown) => {
    io.log.warn({ err: String(err), name }, "queue refused the event; running it now");
    inline();
  });
};

const queueEmail = (io: Io, kind: string, m: Mail) =>
  io.store.queueEmail({ kind, ...m }).then((id) =>
    io.store.settings().then((s): PromiseLike<unknown> => {
      if (io.demo) return io.store.markEmail(id, "demo");
      if (!s.email_on) return io.store.markEmail(id, "skipped", "Email is off.");
      return dispatch(io, "email.send", { email_id: id }, `email-${id}`, () => sendEmailNow(io, id));
    }),
  );

export const email = (io: Io, kind: string, m: Mail): Promise<unknown> => {
  if (!m.to) return Promise.resolve();
  return queueEmail(io, kind, m).catch((err: unknown) => io.log.error({ err: String(err), kind }, "could not queue an email"));
};

export const sendEmailNow = (io: Io, id: number, last = true): Promise<unknown> =>
  io.store.emailById(id).then((row) => {
    const e = pending(row);
    if (!e) return undefined;
    return io.store
      .settings()
      .then((s) => io.whiskApi("/email/send", emailRequest(e, s)))
      .then(() => io.store.markEmail(id, "sent"))
      .catch((err: unknown) => Promise.resolve(last ? io.store.markEmail(id, "failed", errorText(err)) : undefined).then(() => Promise.reject(err)));
  });

const recordAndSend = (io: Io, url: string, event: WebhookEvent | "ping", data: Record<string, unknown>) => {
  const payload = webhookPayload(event, io.newId(), io.now(), data);
  return io.store.recordDelivery(event, url, payload, io.demo ? "demo" : "pending").then((id) => {
    if (io.demo) return undefined;
    return dispatch(io, "webhook.deliver", { delivery_id: id }, `delivery-${id}`, () => deliverWebhookNow(io, id));
  });
};

export const emit = (io: Io, event: WebhookEvent | "ping", data: Record<string, unknown>): Promise<unknown> =>
  io.store
    .settings()
    .then((s) => (s.webhook_url ? recordAndSend(io, s.webhook_url, event, data) : undefined))
    .catch((err: unknown) => io.log.error({ err: String(err), event }, "could not queue a webhook"));

const attempt = (io: Io, d: Delivery, secret: string): Promise<{ status: number | null; error: string }> => {
  const now = io.now().getTime();
  return Promise.resolve()
    .then(() => signedRequest(d, secret, now))
    .then(({ body, headers }) => io.post(d.url, headers, body, 10_000))
    .then(
      (res) => ({ status: res.status, error: refusalText(res) }),
      (err: Error) => ({ status: null, error: failureText(err) }),
    );
};

export const deliverWebhookNow = (io: Io, id: number): Promise<unknown> =>
  io.store.deliveryById(id).then((row) => {
    const d = pending(row);
    if (!d) return undefined;
    return io.store
      .settings()
      .then(({ webhook_secret }) => attempt(io, d, webhook_secret))
      .then(({ status, error }) => io.store.deliveryAttempt(id, status, error).then(() => (error ? Promise.reject(new Error(error)) : undefined)));
  });
