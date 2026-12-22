export const fromHeader = (s: { email_from: string; business_name: string }) =>
  s.email_from ? `"${s.business_name.replace(/["\\\r\n]/g, "")}" <${s.email_from}>` : undefined;

export const pending = <T extends { status: string }>(row: T | undefined) => (row?.status === "pending" ? row : undefined);

export const webhookId = (payload: unknown, deliveryId: number) => String((payload as { id?: string }).id ?? deliveryId);

export const refusalText = (res: { status: number; ok: boolean }) => (res.ok ? "" : `The receiver answered ${res.status}.`);

export const failureText = (err: Error) => (err.name === "TimeoutError" ? "No answer within 10 seconds." : `Could not connect: ${err.message}`);
