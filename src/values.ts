export const posInt = (v: unknown) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 && n < 2147483647 ? n : 0;
};

export const lastValues = (body: Readonly<Record<string, unknown>>): Record<string, string> =>
  Object.fromEntries(Object.entries(body).map(([k, v]) => [k, String(Array.isArray(v) ? v.at(-1) : v)]));

export const imageUrl = (uploadId: string, w: number, local: boolean) =>
  local ? `/.dev/storage/${encodeURIComponent(uploadId)}` : `/.whisk/img/${encodeURIComponent(uploadId)}?w=${w}`;
