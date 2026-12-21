export interface User {
  id: string;
  name: string;
  email: string;
  avatarColor: string;
  avatarUrl?: string;
  createdAt: string;
}

export interface Family {
  id: string;
  name: string;
  inviteCode: string;
  role: 'admin' | 'member';
  memberCount: number;
  createdBy: string;
  createdAt: string;
}

export interface FamilyMember {
  id: string;
  name: string;
  email: string;
  avatarColor: string;
  avatarUrl?: string;
  role: 'admin' | 'member';
  joinedAt: string;
}

export interface ShoppingList {
  id: string;
  familyId: string;
  name: string;
  color: string;
  icon: string;
  totalItems: number;
  checkedItems: number;
  createdBy: string;
  createdAt: string;
  shoppers?: Shopper[];
}

/** Membre en train de faire les courses avec une liste. */
export interface Shopper {
  id: string;
  name: string;
  avatarColor: string;
  startedAt: string;
}

export interface ShoppingItem {
  id: string;
  listId: string;
  name: string;
  quantity: string;
  unit: string;
  category: string;
  note: string;
  isChecked: boolean;
  addedBy: string;
  addedByName: string;
  addedByColor: string;
  checkedBy?: string;
  checkedByName?: string;
  /** Cherché en magasin sans être trouvé. */
  isMissing?: boolean;
  missingBy?: string;
  missingByName?: string;
  /** Photo du produit, commune à toutes les listes de la famille. */
  photoId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AuthResponse {
  token: string;
  user: User;
}

export interface WSEvent {
  type: 'items_updated' | 'lists_updated' | 'members_updated' | 'pantry_updated';
  familyId: string;
  listId?: string;
  itemId?: string;
}

export interface ItemSuggestion {
  name: string;
  category: string;
  unit: string;
}

/** Produit gardé à la maison ; 0 : à racheter. */
export interface PantryItem {
  id: string;
  name: string;
  category: string;
  quantity: number;
}

/** Résultat d'un scan de code-barres. */
export interface ScannedProduct {
  code: string;
  name: string;
  /** Vide si le rayon n'est pas connu. */
  category: string;
  /** Marque et contenance, pour reconnaître le produit. */
  detail: string;
  source: 'family' | 'catalog' | 'unknown' | 'unavailable' | 'offline';
}

export interface CreateItemResponse extends ShoppingItem {
  merged?: boolean;
}

export const CATEGORIES = [
  'Fruits & Légumes',
  'Frais & Crèmerie',
  'Boucherie & Poisson',
  'Boulangerie',
  'Épicerie',
  'Boissons',
  'Hygiène',
  'Maison',
  'Surgelés',
  'Autre',
] as const;

/** Couleurs d'étal : tomate, carotte, courgette, menthe, myrtille, betterave, figue, châtaigne. */
export const AVATAR_COLORS = [
  '#C8371F',
  '#E8862A',
  '#56752A',
  '#1F7A66',
  '#2F5C9E',
  '#A3244F',
  '#6B4A8C',
  '#7A4B2E',
];

export const LIST_COLORS = [
  '#56752A',
  '#C8371F',
  '#E8862A',
  '#1F7A66',
  '#2F5C9E',
  '#A3244F',
];
