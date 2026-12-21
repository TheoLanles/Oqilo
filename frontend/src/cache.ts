import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Family, ItemSuggestion, PantryItem, ShoppingItem, ShoppingList, User } from './types';

/** Dernières données connues, pour ouvrir l'app et les listes sans réseau. */
const PREFIX = 'oqilo_cache_';

async function read<T>(key: string): Promise<T | null> {
  try {
    const raw = await AsyncStorage.getItem(PREFIX + key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): void {
  // Un cache non écrit n'empêche pas l'app de fonctionner.
  AsyncStorage.setItem(PREFIX + key, JSON.stringify(value)).catch(() => {});
}

export const cache = {
  getUser: () => read<User>('user'),
  setUser: (user: User) => write('user', user),
  getFamilies: () => read<Family[]>('families'),
  setFamilies: (families: Family[]) => write('families', families),
  getLists: (familyId: string) => read<ShoppingList[]>(`lists_${familyId}`),
  setLists: (familyId: string, lists: ShoppingList[]) => write(`lists_${familyId}`, lists),
  getOrder: (familyId: string) => read<string[]>(`order_${familyId}`),
  setOrder: (familyId: string, order: string[]) => write(`order_${familyId}`, order),
  getUsuals: (familyId: string) => read<ItemSuggestion[]>(`usuals_${familyId}`),
  setUsuals: (familyId: string, usuals: ItemSuggestion[]) => write(`usuals_${familyId}`, usuals),
  getPantry: (familyId: string) => read<PantryItem[]>(`pantry_${familyId}`),
  setPantry: (familyId: string, items: PantryItem[]) => write(`pantry_${familyId}`, items),
  /** Liste choisie pour les produits finis. */
  getPantryList: (familyId: string) => read<string>(`pantry_list_${familyId}`),
  setPantryList: (familyId: string, listId: string) => write(`pantry_list_${familyId}`, listId),
  getItems: (listId: string) => read<ShoppingItem[]>(`items_${listId}`),
  setItems: (listId: string, items: ShoppingItem[]) => write(`items_${listId}`, items),
  removeItems: (listId: string) => {
    AsyncStorage.removeItem(`${PREFIX}items_${listId}`).catch(() => {});
  },
  getPhoto: (photoId: string) => read<string>(`photo_${photoId}`),
  setPhoto: (photoId: string, image: string) => write(`photo_${photoId}`, image),
  removePhoto: (photoId: string) => {
    AsyncStorage.removeItem(`${PREFIX}photo_${photoId}`).catch(() => {});
  },
  /** Photos gardées, de la plus ancienne à la plus récente. */
  getPhotoIndex: () => read<Array<{ id: string; size: number }>>('photos'),
  setPhotoIndex: (index: Array<{ id: string; size: number }>) => write('photos', index),
  clear: async () => {
    const keys = await AsyncStorage.getAllKeys();
    await Promise.all(keys.filter((k) => k.startsWith(PREFIX)).map((k) => AsyncStorage.removeItem(k)));
  },
};
