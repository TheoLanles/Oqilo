import AsyncStorage from '@react-native-async-storage/async-storage';
import { api } from './api';
import type { ShoppingItem } from './types';

const QUEUE_KEY = 'oqilo_offline_queue';

export type OfflineAction =
  | {
      type: 'createItem';
      listId: string;
      /** Identifiant provisoire de l'article, remplacé par celui du serveur après l'envoi. */
      tempId?: string;
      payload: {
        name: string;
        quantity?: string;
        unit?: string;
        category?: string;
        note?: string;
        barcode?: string;
      };
    }
  | {
      type: 'updateItem';
      listId?: string;
      itemId: string;
      payload: Partial<{
        name: string;
        quantity: string;
        unit: string;
        category: string;
        note: string;
        isChecked: boolean;
        isMissing: boolean;
      }>;
    }
  | { type: 'deleteItem'; listId?: string; itemId: string }
  | { type: 'clearChecked'; listId: string }
  | { type: 'uncheckAll'; listId: string }
  | { type: 'startTrip'; listId: string; at: string }
  | { type: 'endTrip'; listId: string };

export type QueuedAction = OfflineAction & { id: string };

/** `pending` : pas encore envoyée. `rejected` : refusée par le serveur et abandonnée. */
export type Outcome =
  | { status: 'sent'; item?: ShoppingItem & { merged?: boolean } }
  | { status: 'pending' }
  | { status: 'rejected'; message: string };

type CommitHandler = (action: QueuedAction, item?: ShoppingItem) => void;

let queue: QueuedAction[] = [];
let loading: Promise<void> | null = null;
let flushing: Promise<void> | null = null;
let writes: Promise<void> = Promise.resolve();
const listeners = new Set<(queue: QueuedAction[]) => void>();
const awaited = new Map<string, Outcome>();
/** Identifiants provisoires déjà remplacés, pour un appui sur un article qui vient d'être envoyé. */
const realIds = new Map<string, string>();

export function newId(): string {
  const part = () => Math.random().toString(36).slice(2, 12);
  return `${Date.now().toString(36)}-${part()}${part()}`;
}

function update(next: QueuedAction[]): void {
  queue = next;
  listeners.forEach((l) => l(queue));
  const snapshot = JSON.stringify(queue);
  writes = writes.then(() => AsyncStorage.setItem(QUEUE_KEY, snapshot)).catch(() => {});
}

export function loadQueue(): Promise<void> {
  loading ??= (async () => {
    try {
      const parsed = JSON.parse((await AsyncStorage.getItem(QUEUE_KEY)) || '[]');
      if (Array.isArray(parsed) && parsed.length > 0) {
        // Les actions enregistrées par une version précédente n'ont pas d'identifiant.
        update([...parsed.map((a) => (a.id ? a : { ...a, id: newId() })), ...queue]);
      }
    } catch {
      // File illisible : on repart de zéro.
    }
  })();
  return loading;
}

export function subscribeQueue(listener: (queue: QueuedAction[]) => void): () => void {
  listeners.add(listener);
  listener(queue);
  return () => {
    listeners.delete(listener);
  };
}

export function enqueue(actions: OfflineAction[]): string[] {
  const added = actions.map((a) => {
    const id = newId();
    if (a.type === 'createItem') return { ...a, id, tempId: a.tempId ?? `tmp-${id}` };
    if ('itemId' in a) return { ...a, id, itemId: realIds.get(a.itemId) ?? a.itemId };
    return { ...a, id };
  });
  added.forEach((a) => awaited.set(a.id, { status: 'pending' }));
  update([...queue, ...added]);
  return added.map((a) => a.id);
}

export function takeOutcome(id: string): Outcome {
  const outcome = awaited.get(id) || { status: 'pending' };
  awaited.delete(id);
  return outcome;
}

export function clearQueue(): void {
  awaited.clear();
  update([]);
}

async function send(action: QueuedAction): Promise<ShoppingItem | undefined> {
  switch (action.type) {
    case 'createItem':
      return api.createItem(action.listId, { ...action.payload, requestId: action.id });
    case 'updateItem':
      return api.updateItem(action.itemId, action.payload);
    case 'deleteItem':
      await api.deleteItem(action.itemId);
      return undefined;
    case 'clearChecked':
      await api.clearCheckedItems(action.listId);
      return undefined;
    case 'uncheckAll':
      await api.uncheckAllItems(action.listId);
      return undefined;
    case 'startTrip':
      await api.startTrip(action.listId);
      return undefined;
    case 'endTrip':
      await api.endTrip(action.listId);
      return undefined;
  }
}

/** Un refus définitif ne doit pas bloquer la file ; une coupure ou une session expirée, si. */
function isRejection(err: unknown): boolean {
  const status = (err as { status?: number })?.status;
  return status !== undefined && status >= 400 && status < 500 && ![401, 408, 429].includes(status);
}

/** Envoie les actions dans l'ordre et s'arrête à la première coupure. Un seul envoi à la fois. */
export function flushQueue(onCommit: CommitHandler): Promise<void> {
  if (flushing) return flushing;
  flushing = (async () => {
    await loadQueue();
    while (queue.length > 0) {
      const action = queue[0];
      try {
        const item = await send(action);
        const tempId = action.type === 'createItem' ? action.tempId : undefined;
        if (tempId && item) realIds.set(tempId, item.id);
        if (awaited.has(action.id)) awaited.set(action.id, { status: 'sent', item });
        if (queue.some((a) => a.id === action.id)) {
          onCommit(action, item);
          update(
            queue
              .filter((a) => a.id !== action.id)
              .map((a) => (tempId && item && 'itemId' in a && a.itemId === tempId ? { ...a, itemId: item.id } : a)),
          );
        }
      } catch (err) {
        if (!isRejection(err)) break;
        if (awaited.has(action.id)) {
          awaited.set(action.id, { status: 'rejected', message: (err as Error).message });
        }
        update(queue.filter((a) => a.id !== action.id));
      }
    }
    // Dans la même étape que la sortie de boucle, pour ne pas ignorer une action ajoutée juste après.
    flushing = null;
  })();
  return flushing;
}
