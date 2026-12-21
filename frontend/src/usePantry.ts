import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import { cache } from './cache';
import type { PantryItem } from './types';
import { changeStock, sortByName } from './utils/pantry';

export interface StockChange {
  name: string;
  category: string;
  delta: number;
  barcode?: string;
}

export interface Pantry {
  /** Absent tant que rien n'a été chargé. */
  items?: PantryItem[];
  refresh: () => Promise<void>;
  change: (change: StockChange) => Promise<PantryItem>;
  update: (id: string, patch: Partial<Omit<PantryItem, 'id'>>) => Promise<PantryItem>;
  remove: (id: string) => Promise<void>;
}

/** Placard de la famille. Consultable sans réseau, modifiable en ligne seulement. */
export function usePantry(familyId: string | null): Pantry {
  const [items, setItems] = useState<PantryItem[] | undefined>(undefined);
  const familyRef = useRef(familyId);
  familyRef.current = familyId;
  const loadedFor = useRef<string | null>(null);
  // Une lecture faite pendant une modification montrerait l'ancien stock.
  const writing = useRef(0);
  const version = useRef(0);

  const refresh = useCallback(async () => {
    const id = familyRef.current;
    if (!id) return;
    const asked = ++version.current;
    const data = sortByName(await api.getPantry(id));
    if (familyRef.current !== id || writing.current > 0 || version.current !== asked) return;
    loadedFor.current = id;
    setItems(data);
    cache.setPantry(id, data);
  }, []);

  useEffect(() => {
    loadedFor.current = null;
    setItems(undefined);
    if (!familyId) return;
    cache.getPantry(familyId).then((saved) => {
      if (saved && familyRef.current === familyId && loadedFor.current !== familyId) setItems(saved);
    });
    refresh().catch(() => {});
  }, [familyId, refresh]);

  /** Montre le résultat tout de suite, puis s'aligne sur le serveur. */
  const write = useCallback(
    async <T>(optimistic: (items: PantryItem[]) => PantryItem[], send: () => Promise<T>) => {
      const id = familyRef.current;
      let before: PantryItem[] | undefined;
      writing.current += 1;
      version.current += 1;
      setItems((current) => {
        before = current;
        return optimistic(current ?? []);
      });
      try {
        return await send();
      } catch (err) {
        // S'il y a d'autres modifications en cours, la dernière relira le stock.
        if (writing.current === 1 && familyRef.current === id) setItems(before);
        throw err;
      } finally {
        writing.current -= 1;
        if (writing.current === 0) refresh().catch(() => {});
      }
    },
    [refresh],
  );

  const change = useCallback(
    (stock: StockChange) =>
      write(
        (list) => changeStock(list, stock),
        () => api.changePantry(familyRef.current ?? '', stock),
      ),
    [write],
  );

  const update = useCallback(
    (id: string, patch: Partial<Omit<PantryItem, 'id'>>) =>
      write(
        (list) => sortByName(list.map((i) => (i.id === id ? { ...i, ...patch } : i))),
        () => api.updatePantryItem(id, patch),
      ),
    [write],
  );

  const remove = useCallback(
    async (id: string) => {
      await write(
        (list) => list.filter((i) => i.id !== id),
        () => api.deletePantryItem(id),
      );
    },
    [write],
  );

  return { items, refresh, change, update, remove };
}
