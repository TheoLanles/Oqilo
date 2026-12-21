import test from 'node:test';
import assert from 'node:assert/strict';
import { formatQuantity, parseEntry } from './quantity.ts';

const cases = [
  ['2 kg tomates', 'Tomates', '2', 'kg'],
  ['2kg de tomates', 'Tomates', '2', 'kg'],
  ['500g beurre', 'Beurre', '500', 'g'],
  ['1,5 L lait', 'Lait', '1.5', 'L'],
  ['1 l d’huile', 'Huile', '1', 'L'],
  ["3 paquets de pâtes", 'Pâtes', '3', 'paquet'],
  ['2 boites thon', 'Thon', '2', 'boîte'],
  ['tomates 2 kg', 'Tomates', '2', 'kg'],
  ['6 œufs', 'Œufs', '6', ''],
  ['2x lait', 'Lait', '2', ''],
  ['lait x3', 'Lait', '3', ''],
  // Rien à extraire
  ['Pain', 'Pain', '1', ''],
  ['Pizza 4 fromages', 'Pizza 4 fromages', '1', ''],
  ['Bière 1664', 'Bière 1664', '1', ''],
  ['7up', '7up', '1', ''],
  ['2 kg', '2 kg', '1', ''],
  ['0 sucre', '0 sucre', '1', ''],
  ['2 xérès', 'Xérès', '2', ''],
  ['2 lentilles', 'Lentilles', '2', ''],
  ['2 gâteaux', 'Gâteaux', '2', ''],
];

for (const [text, name, quantity, unit] of cases) {
  test(`« ${text} »`, () => assert.deepEqual(parseEntry(text), { name, quantity, unit }));
}

test('affiche la virgule et le pluriel des contenants', () => {
  assert.equal(formatQuantity('1.5', 'L'), '1,5 L');
  assert.equal(formatQuantity('2', 'rouleau'), '2 rouleaux');
  assert.equal(formatQuantity('1', 'paquet'), '1 paquet');
  assert.equal(formatQuantity('3', ''), '3');
});
