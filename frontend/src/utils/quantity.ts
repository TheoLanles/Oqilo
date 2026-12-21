export interface Entry {
  name: string;
  quantity: string;
  unit: string;
}

const SYMBOLS: Record<string, string> = {
  kg: 'kg',
  kilo: 'kg',
  kilos: 'kg',
  g: 'g',
  gr: 'g',
  grammes: 'g',
  gramme: 'g',
  l: 'L',
  litre: 'L',
  litres: 'L',
  cl: 'cl',
  ml: 'ml',
};

/** Contenants, au singulier, avec leur pluriel. */
const CONTAINERS: Record<string, string> = {
  paquet: 'paquets',
  boîte: 'boîtes',
  bouteille: 'bouteilles',
  brique: 'briques',
  pack: 'packs',
  sachet: 'sachets',
  sac: 'sacs',
  pot: 'pots',
  barquette: 'barquettes',
  botte: 'bottes',
  tranche: 'tranches',
  rouleau: 'rouleaux',
  tube: 'tubes',
  tablette: 'tablettes',
  filet: 'filets',
};

const UNITS: Record<string, string> = { ...SYMBOLS, boite: 'boîte', boites: 'boîte' };
for (const [one, many] of Object.entries(CONTAINERS)) {
  UNITS[one] = one;
  UNITS[many] = one;
}

const UNIT = Object.keys(UNITS)
  .sort((a, b) => b.length - a.length)
  .join('|');
const NUMBER = '\\d+(?:[.,]\\d+)?';
// « 2 kg de tomates », « 500g beurre »
const UNIT_FIRST = new RegExp(`^(${NUMBER})\\s*(${UNIT})\\s+(?:de\\s+|d['’]\\s*|du\\s+|des\\s+)?(\\S.*)$`, 'i');
// « tomates 2 kg »
const UNIT_LAST = new RegExp(`^(.*\\S)\\s+(${NUMBER})\\s*(${UNIT})$`, 'i');
// « 6 œufs », « 2x lait », « 2 x lait »
const COUNT_FIRST = /^(\d+)(?:\s*[x×]\s+|\s+)([^\d\s].*)$/i;
// « lait x2 »
const COUNT_LAST = /^(.*\S)\s+[x×]\s*(\d+)$/i;

/** Sépare la quantité et l'unité du nom : « 2 kg tomates » donne Tomates, 2, kg. */
export function parseEntry(text: string): Entry {
  const input = text.trim().replace(/\s+/g, ' ');
  const build = (name: string, quantity: string, unit = ''): Entry => ({
    name: name.charAt(0).toUpperCase() + name.slice(1),
    quantity: quantity.replace(',', '.'),
    unit: unit && UNITS[unit.toLowerCase()],
  });

  let m = UNIT_FIRST.exec(input);
  if (m && Number(m[1].replace(',', '.')) > 0) return build(m[3], m[1], m[2]);
  m = UNIT_LAST.exec(input);
  if (m && Number(m[2].replace(',', '.')) > 0) return build(m[1], m[2], m[3]);
  m = COUNT_FIRST.exec(input);
  // « 2 kg » en cours de frappe : l'unité n'est pas un article.
  if (m && Number(m[1]) > 0 && !UNITS[m[2].toLowerCase()]) return build(m[2], m[1]);
  m = COUNT_LAST.exec(input);
  if (m && Number(m[2]) > 0) return build(m[1], m[2]);
  return { name: input, quantity: '1', unit: '' };
}

/** « 1.5 L », « 2 paquets ». */
export function formatQuantity(quantity: string, unit: string): string {
  const many = Number(quantity.replace(',', '.')) >= 2;
  const shown = many ? CONTAINERS[unit] || unit : unit;
  return `${quantity.replace('.', ',')}${shown ? ` ${shown}` : ''}`;
}
