import test from 'node:test';
import assert from 'node:assert/strict';
import { activeShoppers, applyTrip, shoppersLabel } from './trips.ts';

const me = { id: 'u1', name: 'Camille', avatarColor: '#A3244F' };
const at = '2026-12-21T10:00:00.000Z';
const sacha = { id: 'u2', name: 'Sacha', avatarColor: '#E8862A', startedAt: at };
const start = (listId) => ({ type: 'startTrip', listId, at });

test('partir avec une liste termine la course sur l’autre', () => {
  const l1 = applyTrip({ id: 'l1', shoppers: [sacha] }, start('l1'), me);
  assert.deepEqual(l1.shoppers.map((s) => s.name), ['Sacha', 'Camille']);
  assert.equal(applyTrip(l1, start('l1'), me), l1);
  assert.deepEqual(applyTrip(l1, start('l2'), me).shoppers, [sacha]);
  assert.deepEqual(applyTrip(l1, { type: 'endTrip', listId: 'l1' }, me).shoppers, [sacha]);
  assert.equal(applyTrip(l1, { type: 'endTrip', listId: 'l2' }, me), l1);
});

test('une course oubliée disparaît après trois heures', () => {
  const list = { id: 'l1', shoppers: [sacha] };
  assert.equal(activeShoppers(list, Date.parse('2026-12-21T12:59:00Z')).length, 1);
  assert.equal(activeShoppers(list, Date.parse('2026-12-21T13:01:00Z')).length, 0);
});

test('nomme les autres, pas soi-même', () => {
  const mine = { ...me, startedAt: at };
  assert.equal(shoppersLabel([mine], 'u1'), '');
  assert.equal(shoppersLabel([mine, sacha], 'u1'), 'Sacha est au magasin');
  assert.equal(shoppersLabel([sacha, { ...sacha, id: 'u3', name: 'Lou' }], 'u1'), 'Sacha et Lou sont au magasin');
});
