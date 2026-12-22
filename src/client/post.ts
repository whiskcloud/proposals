//purity:shell
import { altchaHeader, batchFrom, challengeIn, mayBeChallenge, solutionIn, type Answer, type Challenge } from "./challenge.js";

export { problem, type Answer } from "./challenge.js";

const solveFrom = async (c: Challenge, start: number): Promise<string | null> => {
  const beyond = start > c.maxnumber;
  if (beyond) return null;
  const enc = new TextEncoder();
  const batch = batchFrom(start, c.maxnumber);
  const hashes = await Promise.all(batch.map((n) => crypto.subtle.digest("SHA-256", enc.encode(c.salt + n))));
  const solution = solutionIn(c, batch, hashes);
  return solution ? btoa(solution) : solveFrom(c, start + 500);
};

export const solve = (c: Challenge) => solveFrom(c, 0);

export const challenged = async (send: (altcha?: string) => Promise<Response>): Promise<Response> => {
  const first = await send();
  const asked = mayBeChallenge(first.status, first.headers.get("content-type"));
  if (!asked) return first;
  const c = challengeIn(await first.clone().json().catch(() => ({})));
  const solution = c ? await solve(c) : null;
  return solution ? send(solution) : first;
};

export const post = async (url: string, data: unknown): Promise<Answer> => {
  const res = await challenged((altcha) =>
    fetch(url, { method: "POST", headers: { "content-type": "application/json", ...altchaHeader(altcha) }, body: JSON.stringify(data), credentials: "same-origin" }),
  );
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: res.ok, status: res.status, body };
};

export const postForm = (url: string, fields: URLSearchParams, headers: Record<string, string> = {}) =>
  challenged((altcha) => fetch(url, { method: "POST", headers: { ...headers, ...altchaHeader(altcha) }, body: fields, credentials: "same-origin" }));
