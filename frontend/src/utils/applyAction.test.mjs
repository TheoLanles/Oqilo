import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction } from './applyAction.ts';

const me = { id: 'u1', name: 'Camille', avatarColor: '#A3244F' };
const item = (over = {}) => ({
  id: 'a',
  listId: 'l1',
  name: 'Tomates',
  quantity: '1',
  unit: 'kg',
  category: 'Autre',
  note: '',
  isChecked: false,
  addedBy: 'u2',
  addedByName: 'Sacha',
  addedByColor: '#000000',
  createdAt: '',
  updatedAt: '',
  ...over,
});
const create = (payload) => ({ type: 'createItem', listId: 'l1', tempId: 'tmp-1', payload });

test('un ajout apparaît, ou augmente la quantité d’un article déjà à prendre', () => {
  const added = applyAction([item()], 'l1', create({ name: 'Pain' }), me);
  assert.equal(added.length, 2);
  assert.equal(added[1].id, 'tmp-1');

  const merged = applyAction([item()], 'l1', create({ name: 'tomates', quantity: '0,5', unit: 'kg' }), me);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].quantity, '1.5');

  const afterChecked = applyAction([item({ isChecked: true })], 'l1', create({ name: 'Tomates', unit: 'kg' }), me);
  assert.equal(afterChecked.length, 2);
});

test('cocher indique qui a pris l’article, décocher l’efface', () => {
  const action = (isChecked) => ({ type: 'updateItem', itemId: 'a', payload: { isChecked } });
  const checked = applyAction([item()], 'l1', action(true), me);
  assert.equal(checked[0].checkedByName, 'Camille');
  assert.equal(applyAction(checked, 'l1', action(false), me)[0].checkedByName, undefined);
});

test('la réponse du serveur remplace l’article sans le dupliquer', () => {
  const saved = item({ quantity: '2' });
  assert.deepEqual(applyAction([item()], 'l1', create({ name: 'Tomates', unit: 'kg' }), me, saved), [saved]);
});

test('une action ne touche pas les autres listes', () => {
  const items = [item({ isChecked: true })];
  assert.equal(applyAction(items, 'l1', { type: 'clearChecked', listId: 'l2' }, me), items);
  assert.equal(applyAction(items, 'l1', { type: 'clearChecked', listId: 'l1' }, me).length, 0);
});

test('pas trouvé, puis trouvé, puis annulé', () => {
  const actor = { id: 'u1', name: 'Camille', avatarColor: '#A3244F' };
  const patch = (items, payload) =>
    applyAction(items, 'l1', { type: 'updateItem', listId: 'l1', itemId: 'a', payload }, actor);
  const start = [{ id: 'a', name: 'Comté', isChecked: false }];

  const missing = patch(start, { isMissing: true });
  assert.equal(missing[0].missingByName, 'Camille');
  const found = patch(missing, { isChecked: true });
  assert.deepEqual([found[0].isMissing, found[0].isChecked, found[0].missingBy], [false, true, undefined]);
  const undone = patch(found, { isMissing: true });
  assert.deepEqual([undone[0].isMissing, undone[0].isChecked], [true, false]);
  assert.equal(undone[0].checkedBy, undefined);
});
