import type { PantryItem } from '../types';
import { parseEntry } from './quantity';

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Applique un ajout ou un retrait comme le ferait le serveur. */
export function changeStock(
  items: PantryItem[],
  change: { name: string; category: string; delta: number },
): PantryItem[] {
  const known = items.find((i) => sameName(i.name, change.name));
  if (known) {
    const quantity = Math.max(0, known.quantity + change.delta);
    return items.map((i) => (i === known ? { ...i, quantity } : i));
  }
  const { name, category, delta } = change;
  const added = { id: `tmp-${name}`, name, category, quantity: Math.max(0, delta) };
  return sortByName([...items, added]);
}

export function sortByName(items: PantryItem[]): PantryItem[] {
  return [...items].sort((a, b) => a.name.localeCompare(b.name, 'fr'));
}

/** « 3 pâtes » : trois. « 2 kg de farine » : un seul paquet, le placard compte des unités. */
export function parseStock(text: string): { name: string; count: number } {
  const { name, quantity, unit } = parseEntry(text);
  const count = unit ? 1 : Math.round(Number(quantity.replace(',', '.')));
  return { name, count: Number.isFinite(count) && count > 0 ? Math.min(count, 999) : 1 };
}
