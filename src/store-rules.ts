import { defaultSelections, quote, type Item, type Section, type Terms } from "./pricing.js";

export type SectionRow = Omit<Section, "items"> & { position: number };
export type ItemRow = Item & { section_id: number; position: number };

export const isToken = (token: string) => /^[A-Za-z0-9_-]{20,64}$/.test(token);

export const assembleSections = (sections: readonly SectionRow[], items: readonly ItemRow[]): Section[] =>
  sections.map(({ position: _, ...s }) => ({
    ...s,
    items: items.filter((i) => i.section_id === s.id).map(({ section_id: _s, position: _p, ...i }) => i),
  }));

export const yearlyValue = (sections: Section[], terms: Terms) => {
  const q = quote(sections, defaultSelections(sections), terms);
  return q.once.total + q.month.total * 12;
};

export const movedOrder = (ids: readonly number[], id: number, by: -1 | 1): number[] => {
  const i = ids.indexOf(id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= ids.length) return [];
  return ids.map((x, k) => (k === i ? ids[j] : k === j ? ids[i] : x));
};

export type ItemInput = Omit<Item, "id"> & { id: number | null };

export const itemWrites = (items: readonly ItemInput[], existing: readonly number[]) => {
  const known = new Set(existing);
  return {
    keep: items.flatMap((i) => (i.id !== null && known.has(i.id) ? [i.id] : [])),
    writes: items.map(({ id, ...i }, position) => ({ update: id !== null && known.has(id) ? id : null, row: { ...i, position } })),
  };
};
