import { getApiUrl, getToken } from './config';
import type {
  AuthResponse,
  CreateItemResponse,
  Family,
  FamilyMember,
  ItemSuggestion,
  PantryItem,
  ScannedProduct,
  ShoppingItem,
  ShoppingList,
  User,
} from './types';

const TIMEOUT_MS = 8000;
const UPLOAD_TIMEOUT_MS = 30000;

async function request<T>(
  path: string,
  options: RequestInit = {},
  timeout = TIMEOUT_MS,
): Promise<T> {
  const apiUrl = await getApiUrl();
  const token = await getToken();

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  // En magasin, un réseau très faible peut laisser une requête sans réponse.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  let res: Response;
  let text: string;
  try {
    res = await fetch(`${apiUrl}${path}`, { ...options, headers, signal: controller.signal });
    text = await res.text();
  } catch {
    const err = new Error('Pas de connexion au serveur. Réessayez une fois en ligne.') as Error & {
      network?: boolean;
    };
    err.network = true;
    throw err;
  } finally {
    clearTimeout(timer);
  }
  let data: any = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!res.ok) {
    const err = new Error(data?.error || `Erreur serveur (${res.status})`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return data as T;
}

export function isNetworkError(err: unknown): boolean {
  return Boolean((err as { network?: boolean } | null)?.network);
}

export const api = {
  health: () => request<{ status: string }>('/api/health'),

  register: (payload: { name: string; email: string; password: string; avatarColor: string }) =>
    request<AuthResponse>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  login: (payload: { email: string; password: string }) =>
    request<AuthResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  me: () => request<User>('/api/auth/me'),

  updateMe: (payload: { name?: string; avatarColor?: string }) =>
    request<User>('/api/auth/me', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  changePassword: (payload: { currentPassword: string; newPassword: string }) =>
    request<{ updated: boolean }>('/api/auth/password', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteMe: () =>
    request<{ deleted: boolean }>('/api/auth/me', {
      method: 'DELETE',
    }),

  listFamilies: () => request<Family[]>('/api/families'),

  createFamily: (name: string) =>
    request<Family>('/api/families', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),

  joinFamily: (inviteCode: string) =>
    request<Family>('/api/families/join', {
      method: 'POST',
      body: JSON.stringify({ inviteCode }),
    }),

  leaveFamily: (familyId: string) =>
    request<{ left: boolean; familyDeleted?: boolean }>(`/api/families/${familyId}/leave`, {
      method: 'DELETE',
    }),

  regenerateInviteCode: (familyId: string) =>
    request<{ inviteCode: string }>(`/api/families/${familyId}/invite-code`, {
      method: 'POST',
    }),

  listFamilyMembers: (familyId: string) =>
    request<FamilyMember[]>(`/api/families/${familyId}/members`),

  removeFamilyMember: (familyId: string, userId: string) =>
    request<{ removed: boolean }>(`/api/families/${familyId}/members/${userId}`, {
      method: 'DELETE',
    }),

  getSuggestions: (familyId: string, q: string) =>
    request<ItemSuggestion[]>(`/api/families/${familyId}/suggestions?q=${encodeURIComponent(q)}`),

  getUsuals: (familyId: string) => request<ItemSuggestion[]>(`/api/families/${familyId}/usuals`),

  getPantry: (familyId: string) => request<PantryItem[]>(`/api/families/${familyId}/pantry`),

  /** Ajoute ou retire des unités ; le produit est créé s'il n'existe pas. */
  changePantry: (
    familyId: string,
    payload: { name: string; category: string; delta: number; barcode?: string },
  ) =>
    request<PantryItem>(`/api/families/${familyId}/pantry`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updatePantryItem: (itemId: string, payload: Partial<Omit<PantryItem, 'id'>>) =>
    request<PantryItem>(`/api/pantry/${itemId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deletePantryItem: (itemId: string) =>
    request<{ deleted: boolean }>(`/api/pantry/${itemId}`, { method: 'DELETE' }),

  getBarcode: (familyId: string, code: string) =>
    request<ScannedProduct>(`/api/families/${familyId}/barcodes/${code}`),

  /** `image` : JPEG en base64. Remplace la photo existante du produit. */
  setPhoto: (familyId: string, name: string, image: string) =>
    request<{ photoId: string }>(
      `/api/families/${familyId}/photos`,
      { method: 'POST', body: JSON.stringify({ name, image }) },
      UPLOAD_TIMEOUT_MS,
    ),

  /** JPEG en base64. Réservé à la famille : passe par une requête avec la session. */
  getPhoto: (photoId: string) =>
    request<{ image: string }>(`/api/photos/${photoId}`, {}, UPLOAD_TIMEOUT_MS),

  deletePhoto: (photoId: string) =>
    request<{ deleted: boolean }>(`/api/photos/${photoId}`, { method: 'DELETE' }),

  getCategoryOrder: (familyId: string) =>
    request<{ order: string[] }>(`/api/families/${familyId}/category-order`),

  setCategoryOrder: (familyId: string, order: string[]) =>
    request<{ order: string[] }>(`/api/families/${familyId}/category-order`, {
      method: 'PUT',
      body: JSON.stringify({ order }),
    }),

  listShoppingLists: (familyId: string) =>
    request<ShoppingList[]>(`/api/families/${familyId}/lists`),

  createShoppingList: (familyId: string, payload: { name: string; color: string; icon?: string }) =>
    request<ShoppingList>(`/api/families/${familyId}/lists`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateShoppingList: (listId: string, payload: { name?: string; color?: string }) =>
    request<ShoppingList>(`/api/lists/${listId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  duplicateShoppingList: (listId: string, name?: string) =>
    request<ShoppingList>(`/api/lists/${listId}/duplicate`, {
      method: 'POST',
      body: JSON.stringify({ name: name || '' }),
    }),

  uncheckAllItems: (listId: string) =>
    request<{ unchecked: boolean }>(`/api/lists/${listId}/uncheck-all`, {
      method: 'POST',
    }),

  deleteShoppingList: (listId: string) =>
    request<{ deleted: boolean }>(`/api/lists/${listId}`, {
      method: 'DELETE',
    }),

  startTrip: (listId: string) =>
    request<{ shopping: boolean }>(`/api/lists/${listId}/trip`, { method: 'PUT' }),

  endTrip: (listId: string) =>
    request<{ shopping: boolean }>(`/api/lists/${listId}/trip`, { method: 'DELETE' }),

  listItems: (listId: string) => request<ShoppingItem[]>(`/api/lists/${listId}/items`),

  createItem: (
    listId: string,
    payload: {
      name: string;
      quantity?: string;
      unit?: string;
      category?: string;
      note?: string;
      allowDuplicate?: boolean;
      /** Un ajout renvoyé avec le même identifiant n'est compté qu'une fois. */
      requestId?: string;
      /** Code-barres scanné : la famille le reconnaîtra ensuite sous ce nom. */
      barcode?: string;
    },
  ) =>
    request<CreateItemResponse>(`/api/lists/${listId}/items`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  batchCreateItems: (
    listId: string,
    items: Array<{ name: string; quantity?: string; unit?: string; category?: string; note?: string }>,
  ) =>
    request<{ added: number; merged: number }>(`/api/lists/${listId}/items/batch`, {
      method: 'POST',
      body: JSON.stringify({ items }),
    }),

  updateItem: (
    itemId: string,
    payload: Partial<{
      name: string;
      quantity: string;
      unit: string;
      category: string;
      note: string;
      isChecked: boolean;
    }>,
  ) =>
    request<ShoppingItem>(`/api/items/${itemId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteItem: (itemId: string) =>
    request<{ deleted: boolean }>(`/api/items/${itemId}`, {
      method: 'DELETE',
    }),

  clearCheckedItems: (listId: string) =>
    request<{ cleared: boolean }>(`/api/lists/${listId}/checked`, {
      method: 'DELETE',
    }),
};
