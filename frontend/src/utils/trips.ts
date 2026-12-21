import type { OfflineAction } from '../offlineQueue';
import type { Shopper, ShoppingList } from '../types';
import type { Actor } from './applyAction';

/** Même durée que le serveur : au-delà, la personne a oublié de terminer. */
const TRIP_MS = 3 * 60 * 60 * 1000;

/** Applique un départ ou une fin de courses à une liste, comme le ferait le serveur. */
export function applyTrip(list: ShoppingList, action: OfflineAction, actor: Actor): ShoppingList {
  if (action.type !== 'startTrip' && action.type !== 'endTrip') return list;
  const shoppers = list.shoppers ?? [];
  const mine = shoppers.find((s) => s.id === actor.id);
  if (action.type === 'startTrip' && action.listId === list.id) {
    if (mine) return list;
    const me = { id: actor.id, name: actor.name, avatarColor: actor.avatarColor, startedAt: action.at };
    return { ...list, shoppers: [...shoppers, me] };
  }
  // Partir avec une autre liste termine la course précédente.
  const ends = action.type === 'startTrip' || action.listId === list.id;
  return mine && ends ? { ...list, shoppers: shoppers.filter((s) => s !== mine) } : list;
}

export function activeShoppers(list: ShoppingList, now = Date.now()): Shopper[] {
  return (list.shoppers ?? []).filter((s) => Date.parse(s.startedAt) > now - TRIP_MS);
}

/** « Sacha est au magasin », « Sacha et Lou sont au magasin ». */
export function shoppersLabel(shoppers: Shopper[], userId: string): string {
  const names = shoppers.filter((s) => s.id !== userId).map((s) => s.name);
  if (names.length === 0) return '';
  const last = names[names.length - 1];
  return names.length === 1
    ? `${last} est au magasin`
    : `${names.slice(0, -1).join(', ')} et ${last} sont au magasin`;
}
