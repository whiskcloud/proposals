export type Challenge = { algorithm: string; challenge: string; salt: string; signature: string; maxnumber: number };

export const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

export const batchFrom = (start: number, max: number) => Array.from({ length: Math.min(500, max - start + 1) }, (_, k) => start + k);

export const solutionIn = (c: Challenge, batch: readonly number[], hashes: readonly ArrayBuffer[]) => {
  const found = hashes.findIndex((h) => hex(h) === c.challenge);
  return found >= 0 ? JSON.stringify({ algorithm: c.algorithm, challenge: c.challenge, number: batch[found], salt: c.salt, signature: c.signature }) : undefined;
};

export const mayBeChallenge = (status: number, contentType: string | null) => status === 403 && (contentType ?? "").includes("json");

export const challengeIn = (body: unknown): Challenge | undefined => {
  const error = (body as { error?: { code?: string; details?: { challenge?: Challenge } } }).error;
  return error?.code === "CHALLENGE_REQUIRED" ? error.details?.challenge : undefined;
};

export const altchaHeader = (altcha?: string): Record<string, string> => (altcha ? { "x-altcha": altcha } : {});

export type Answer = { ok: boolean; status: number; body: Record<string, unknown> };

export const problem = (a: Answer) => {
  const e = a.body.error as { message?: string } | string | undefined;
  return typeof e === "string" ? e : e?.message ?? "Something went wrong. Try again.";
};

export const batchAt = (c: Challenge, start: number) => (start > c.maxnumber ? undefined : batchFrom(start, c.maxnumber));
