import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Node n'ajoute pas l'extension .ts comme le fait Metro.
registerHooks({
  resolve: (id, ctx, next) => next(id === './quantity' ? './quantity.ts' : id, ctx),
});
const { changeStock, parseStock } = await import('./pantry.ts');

const stock = [
  { id: '1', name: 'Huile', category: 'Épicerie', quantity: 1 },
  { id: '2', name: 'Pâtes', category: 'Épicerie', quantity: 2 },
];

test('ajoute à un produit connu, sans tenir compte des majuscules', () => {
  const after = changeStock(stock, { name: 'PÂTES', category: 'Autre', delta: 1 });
  assert.equal(after.length, 2);
  assert.deepEqual(after[1], { ...stock[1], quantity: 3 });
});

test('ne descend jamais sous zéro', () => {
  assert.equal(changeStock(stock, { name: 'Huile', category: '', delta: -3 })[0].quantity, 0);
});

test('range un nouveau produit à sa place', () => {
  const after = changeStock(stock, { name: 'Lessive', category: 'Maison', delta: 1 });
  assert.deepEqual(after.map((i) => i.name), ['Huile', 'Lessive', 'Pâtes']);
});

test('compte des unités, pas des poids', () => {
  assert.equal(parseStock('3 pâtes').count, 3);
  assert.equal(parseStock('3 pâtes').name.toLowerCase(), 'pâtes');
  assert.equal(parseStock('2 kg de farine').count, 1);
  assert.equal(parseStock('huile').count, 1);
});
