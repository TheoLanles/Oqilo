import test from 'node:test';
import assert from 'node:assert/strict';
import { suggestCategory } from './categorize.ts';

test('suggestCategory detects dairy and cheeses', () => {
  assert.equal(suggestCategory('Gruyère râpé'), 'Frais & Crèmerie');
  assert.equal(suggestCategory('gruellre rape'), 'Frais & Crèmerie');
  assert.equal(suggestCategory('yaourt nature'), 'Frais & Crèmerie');
});

test('suggestCategory detects common rayons', () => {
  assert.equal(suggestCategory('Tomates cerises'), 'Fruits & Légumes');
  assert.equal(suggestCategory('Baguette tradition'), 'Boulangerie');
  assert.equal(suggestCategory('Saumon fumé'), 'Boucherie & Poisson');
  assert.equal(suggestCategory('Lessive liquide'), 'Maison');
  assert.equal(suggestCategory('Dentifrice'), 'Hygiène');
});

test('suggestCategory returns null for unknown or short inputs', () => {
  assert.equal(suggestCategory('a'), null);
  assert.equal(suggestCategory('truc inconnu xyz'), null);
});
