import { headline, lineMeta, money, normalise, quote, type Section, type Selections, type Terms } from "../pricing.js";

export type Data = { token: string; state: string; sections: Section[]; terms: Terms; selections: Selections };

export const takesChoices = (d: Data) => d.state === "open" || d.state === "preview";
export const isOpen = (d: Data) => d.state === "open";
export const isPreview = (d: Data) => d.state === "preview";

export const changed = (sections: Section[]) => (sel: Selections, next: Partial<Selections>) => normalise(sections, { ...sel, ...next });

export const drawing = (data: Data, sel: Selections) => {
  const q = quote(data.sections, sel, data.terms);
  const m = (c: number) => money(c, data.terms.currency);
  const lines = data.sections
    .filter((x) => x.kind === "pricing" && !x.pick_one)
    .flatMap((s) => s.items)
    .map((i) => {
      const qty = sel.quantities[String(i.id)] ?? i.quantity;
      return { id: i.id, off: i.mode === "optional" && !sel.optional[String(i.id)], amount: m(i.unit_price * qty), meta: lineMeta(i, qty, data.terms.currency) };
    });
  const totals = (["once", "month"] as const).flatMap((k): [string, string][] => [
    [`${k}.subtotal`, m(q[k].subtotal)],
    [`${k}.discount`, `−${m(q[k].discount)}`],
    [`${k}.tax`, m(q[k].tax)],
    [`${k}.total`, m(q[k].total)],
  ]);
  const hasMonth = q.month.subtotal > 0;
  const hasOnce = q.once.subtotal > 0 || !hasMonth;
  const h = headline(q, data.terms);
  const texts: [string, string][] = [
    ...totals,
    ["headline", m(hasOnce ? q.once.total : q.month.total)],
    ["deposit", m(q.deposit)],
    ["dock", h.main],
    ["docksub", h.sub],
    ["dialog", [h.main, h.sub].filter(Boolean).join(" · ")],
  ];
  return { lines, hasOnce, hasMonth, texts };
};

export type Point = [number, number];
export type Ink = { kind: "clear" } | { kind: "start"; at: Point } | { kind: "move"; at: Point };

export const inked = (strokes: Point[][], e: Ink): Point[][] => {
  if (e.kind === "clear") return [];
  if (e.kind === "start") return [...strokes, [e.at]];
  return strokes.length === 0 ? strokes : [...strokes.slice(0, -1), [...strokes[strokes.length - 1], e.at]];
};

export const padPoint = (e: { clientX: number; clientY: number }, r: { left: number; top: number; width: number; height: number }): Point => [
  Math.round(((e.clientX - r.left) / r.width) * 1000),
  Math.round(((e.clientY - r.top) / r.height) * 300),
];

export const signatureKind = (value: unknown): "drawn" | "typed" => (value === "drawn" ? "drawn" : "typed");

export const isDrawn = (kind: "drawn" | "typed") => kind === "drawn";

export const signatureFrom = (kind: "drawn" | "typed", strokes: Point[][], name: unknown) => (kind === "drawn" ? { kind, strokes } : { kind, text: String(name ?? "") });

export type Dock = { pastCover: boolean; atEnd: boolean };
export const docked = (d: Dock, next: Partial<Dock>): Dock => ({ ...d, ...next });
export const showsDock = (d: Dock) => d.pastCover && !d.atEnd;

export const penPath = (stroke: readonly Point[]) => {
  const [dot, more] = stroke;
  return more ? stroke : [...stroke, [dot[0] + 1, dot[1]] as Point];
};

export const inkScale = (width: number, height: number) => [width / 1000, 0, 0, height / 300, 0, 0] as const;

export const canvasSize = (width: number, height: number, ratio: number) => ({ width: String(width * ratio), height: String(height * ratio) });
