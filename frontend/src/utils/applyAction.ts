import type { OfflineAction } from '../offlineQueue';
import type { ShoppingItem } from '../types';

export interface Actor {
  id: string;
  name: string;
  avatarColor: string;
}

function toNumber(value: string): number {
  return value.trim() === '' ? NaN : Number(value.replace(',', '.'));
}

/**
 * Applique une action à une liste d'articles, comme le ferait le serveur.
 * `saved` est l'article renvoyé par le serveur une fois l'action acceptée.
 */
export function applyAction(
  items: ShoppingItem[],
  listId: string,
  action: OfflineAction,
  actor: Actor,
  saved?: ShoppingItem,
): ShoppingItem[] {
  if (action.listId && action.listId !== listId) return items;

  if (saved && (action.type === 'createItem' || action.type === 'updateItem')) {
    return items.some((i) => i.id === saved.id)
      ? items.map((i) => (i.id === saved.id ? saved : i))
      : action.type === 'createItem'
        ? [...items, saved]
        : items;
  }

  switch (action.type) {
    // Concernent la liste, pas ses articles : voir trips.ts.
    case 'startTrip':
    case 'endTrip':
      return items;
    case 'createItem': {
      const { name, quantity = '1', unit = '', category = 'Autre', note = '' } = action.payload;
      const twin = items.find(
        (i) =>
          !i.isChecked &&
          i.name.toLowerCase() === name.toLowerCase() &&
          i.unit.toLowerCase() === unit.toLowerCase(),
      );
      if (twin) {
        const sum = toNumber(twin.quantity) + toNumber(quantity);
        const merged = {
          ...twin,
          quantity: Number.isFinite(sum) ? String(Number(sum.toFixed(6))) : twin.quantity,
          note:
            note && !twin.note.includes(note) ? [twin.note, note].filter(Boolean).join(', ') : twin.note,
        };
        return items.map((i) => (i === twin ? merged : i));
      }
      const now = new Date().toISOString();
      return [
        ...items,
        {
          id: action.tempId || `tmp-${name}`,
          listId,
          name,
          quantity,
          unit,
          category,
          note,
          isChecked: false,
          addedBy: actor.id,
          addedByName: actor.name,
          addedByColor: actor.avatarColor,
          createdAt: now,
          updatedAt: now,
        },
      ];
    }
    case 'updateItem': {
      const { isChecked, isMissing } = action.payload;
      return items.map((i) => {
        if (i.id !== action.itemId) return i;
        const next = { ...i, ...action.payload };
        if (isChecked !== undefined) {
          next.checkedBy = isChecked ? actor.id : undefined;
          next.checkedByName = isChecked ? actor.name : undefined;
        }
        if (isMissing) {
          next.isChecked = false;
          next.checkedBy = undefined;
          next.checkedByName = undefined;
        } else if (isChecked) {
          next.isMissing = false;
        }
        if (Boolean(next.isMissing) !== Boolean(i.isMissing)) {
          next.missingBy = next.isMissing ? actor.id : undefined;
          next.missingByName = next.isMissing ? actor.name : undefined;
        }
        return next;
      });
    }
    case 'deleteItem':
      return items.filter((i) => i.id !== action.itemId);
    case 'clearChecked':
      return items.filter((i) => !i.isChecked);
    case 'uncheckAll':
      return items.map((i) =>
        i.isChecked || i.isMissing
          ? {
              ...i,
              isChecked: false,
              checkedBy: undefined,
              checkedByName: undefined,
              isMissing: false,
              missingBy: undefined,
              missingByName: undefined,
            }
          : i,
      );
  }
}
