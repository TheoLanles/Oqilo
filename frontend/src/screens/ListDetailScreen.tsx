import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  Vibration,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Alert } from '../components/dialog';
import { api } from '../api';
import { newId, type OfflineAction, type Outcome } from '../offlineQueue';
import { hiddenSpinner, RefreshBar } from '../components/motion';
import { PhotoViewer, ProductPhoto } from '../components/ProductPhoto';
import { ProductScannerModal } from '../components/ProductScannerModal';
import {
  ActionMenu,
  Button,
  CategoryPicker,
  Field,
  IconButton,
  Notice,
  Sheet,
  type MenuAction,
} from '../components/ui';
import { fonts, inkOn, useTheme, type ThemeColors } from '../theme';
import {
  CATEGORIES,
  type ItemSuggestion,
  type ShoppingItem,
  type ShoppingList,
} from '../types';
import { suggestCategory } from '../utils/categorize';
import { pickPhoto, type PhotoOrigin } from '../utils/pickPhoto';
import { formatQuantity, parseEntry } from '../utils/quantity';
import { activeShoppers, shoppersLabel } from '../utils/trips';

const NO_ITEMS: ShoppingItem[] = [];

interface Props {
  familyId: string;
  userId: string;
  list: ShoppingList;
  /** Absent si la liste n'a jamais été chargée sur ce téléphone. */
  items?: ShoppingItem[];
  categoryOrder: string[];
  /** Produits que la famille achète régulièrement. */
  usuals: ItemSuggestion[];
  refreshing: boolean;
  offline: boolean;
  onRefresh: () => void;
  onBack: () => void;
  /** Visible tout de suite, envoyé dès que le réseau le permet. */
  onMutate: (actions: OfflineAction[]) => Promise<Outcome[]>;
  onCategoryOrderChanged: (order: string[]) => void;
}

export function ListDetailScreen({
  familyId,
  userId,
  list,
  items: loadedItems,
  categoryOrder,
  usuals,
  refreshing,
  offline,
  onRefresh,
  onBack,
  onMutate,
  onCategoryOrderChanged,
}: Props) {
  const items = loadedItems ?? NO_ITEMS;
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);

  const [search, setSearch] = useState('');
  const [showSearch, setShowSearch] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [name, setName] = useState('');
  // Nom choisi dans une suggestion : on n'y cherche pas de quantité.
  const [nameIsExact, setNameIsExact] = useState(false);
  const [quantityManual, setQuantityManual] = useState(false);
  const [inputFocused, setInputFocused] = useState(false);
  const [quantity, setQuantity] = useState('1');
  const [unit, setUnit] = useState('');
  const [note, setNote] = useState('');
  const [category, setCategory] = useState<string>('Autre');
  const [categoryManual, setCategoryManual] = useState(false);
  const [autoDetected, setAutoDetected] = useState(false);
  const [showOptions, setShowOptions] = useState(false);
  const [showChecked, setShowChecked] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{
    text: string;
    undo?: () => void;
    /** Reste affiché jusqu'au message suivant. */
    pending?: boolean;
  } | null>(null);

  const entryName = nameIsExact ? name.trim() : parseEntry(name).name;

  // Suggestions from family history
  const [suggestions, setSuggestions] = useState<ItemSuggestion[]>([]);

  const [menuItem, setMenuItem] = useState<ShoppingItem | null>(null);
  /** Article pas trouvé pour lequel on propose autre chose. */
  const [replacing, setReplacing] = useState<ShoppingItem | null>(null);
  const [replacement, setReplacement] = useState('');

  /** Article dont on choisit la photo, puis article dont on la regarde. */
  const [photographing, setPhotographing] = useState<ShoppingItem | null>(null);
  const [viewing, setViewing] = useState<ShoppingItem | null>(null);

  // Edit item modal
  const [editingItem, setEditingItem] = useState<ShoppingItem | null>(null);
  const [editName, setEditName] = useState('');
  const [editQty, setEditQty] = useState('1');
  const [editUnit, setEditUnit] = useState('');
  const [editNote, setEditNote] = useState('');
  const [editCategory, setEditCategory] = useState<string>('Autre');

  // Batch add modal
  const [scannerOpen, setScannerOpen] = useState(false);
  const [showBatch, setShowBatch] = useState(false);
  const [batchText, setBatchText] = useState('');

  // Custom aisle order modal
  const [showOrder, setShowOrder] = useState(false);
  const [draftOrder, setDraftOrder] = useState<string[]>([]);

  useEffect(() => {
    const q = entryName;
    if (q.length < 2 || nameIsExact) {
      setSuggestions([]);
      return;
    }
    const timer = setTimeout(() => {
      api
        .getSuggestions(familyId, q)
        .then((res) => {
          const exactLower = q.toLowerCase();
          setSuggestions(res.filter((s) => s.name.toLowerCase() !== exactLower).slice(0, 5));
        })
        .catch(() => setSuggestions([]));
    }, 180);
    return () => clearTimeout(timer);
  }, [entryName, nameIsExact, familyId]);

  useEffect(() => {
    if (!feedback || feedback.pending) return;
    const t = setTimeout(() => setFeedback(null), feedback.undo ? 6000 : 3000);
    return () => clearTimeout(t);
  }, [feedback]);

  const orderedCategories = useMemo(() => {
    const base: string[] = [...CATEGORIES];
    if (!categoryOrder || categoryOrder.length === 0) return base;
    const seen = new Set<string>();
    const out: string[] = [];
    for (const c of categoryOrder) {
      if (base.includes(c) && !seen.has(c)) {
        out.push(c);
        seen.add(c);
      }
    }
    for (const c of base) {
      if (!seen.has(c)) out.push(c);
    }
    return out;
  }, [categoryOrder]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (i) =>
        i.name.toLowerCase().includes(q) ||
        (i.note && i.note.toLowerCase().includes(q)) ||
        i.category.toLowerCase().includes(q),
    );
  }, [items, search]);

  const shoppers = activeShoppers(list);
  const tripStart = shoppers.find((s) => s.id === userId)?.startedAt;

  // Pendant mes courses : ce que les autres ont ajouté depuis mon départ.
  const lateItems = useMemo(
    () =>
      tripStart
        ? filteredItems.filter(
            (i) =>
              !i.isChecked &&
              !i.isMissing &&
              i.addedBy !== userId &&
              Date.parse(i.createdAt) > Date.parse(tripStart),
          )
        : [],
    [filteredItems, tripStart, userId],
  );

  const seenIds = useRef<Set<string> | null>(null);
  useEffect(() => {
    const before = seenIds.current;
    seenIds.current = tripStart && loadedItems ? new Set(loadedItems.map((i) => i.id)) : null;
    if (!before || !seenIds.current || !loadedItems) return;
    const fresh = loadedItems.filter(
      (i) => !before.has(i.id) && !i.isChecked && i.addedBy !== userId,
    );
    if (fresh.length === 0) return;
    const text =
      fresh.length === 1
        ? `${fresh[0].addedByName} a ajouté : ${fresh[0].name}`
        : `${fresh.length} articles viennent d’être ajoutés`;
    // Un « Annuler » encore affiché reste prioritaire.
    setFeedback((current) => (current?.undo ? current : { text }));
    Vibration.vibrate();
  }, [loadedItems, tripStart, userId]);

  const uncheckedGroups = useMemo(() => {
    const map = new Map<string, ShoppingItem[]>();
    for (const item of filteredItems) {
      if (item.isChecked || item.isMissing || lateItems.includes(item)) continue;
      const cat = item.category || 'Autre';
      if (!map.has(cat)) map.set(cat, []);
      map.get(cat)!.push(item);
    }
    const entries = Array.from(map.entries());
    entries.sort((a, b) => {
      const ia = orderedCategories.indexOf(a[0]);
      const ib = orderedCategories.indexOf(b[0]);
      return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
    });
    return entries;
  }, [filteredItems, lateItems, orderedCategories]);

  const missingItems = useMemo(
    () => filteredItems.filter((i) => i.isMissing && !i.isChecked),
    [filteredItems],
  );

  const checkedItems = useMemo(
    () => filteredItems.filter((i) => i.isChecked),
    [filteredItems],
  );

  const handleNameChange = (text: string) => {
    setName(text);
    setNameIsExact(false);
    const entry = parseEntry(text);
    if (!quantityManual) {
      setQuantity(entry.quantity);
      setUnit(entry.unit);
    }
    if (!categoryManual) {
      const suggested = suggestCategory(entry.name);
      setCategory(suggested || 'Autre');
      setAutoDetected(Boolean(suggested));
    }
  };

  const applySuggestion = (sug: ItemSuggestion) => {
    setName(sug.name);
    setNameIsExact(true);
    if (sug.category) {
      setCategory(sug.category);
      setCategoryManual(true);
      setAutoDetected(false);
    }
    // « 2 kg tom » puis Tomates : la quantité tapée est gardée.
    if (sug.unit && !unit && quantity === '1') setUnit(sug.unit);
    setSuggestions([]);
  };

  const run = async (...actions: OfflineAction[]) => {
    const outcomes = await onMutate(actions);
    const refused = outcomes.find((o) => o.status === 'rejected');
    if (refused?.status === 'rejected') Alert.alert('Modification refusée', refused.message);
    return outcomes;
  };

  const handleAdd = async () => {
    const trimmed = entryName;
    if (!trimmed) return;
    const payload = {
      name: trimmed,
      quantity: quantity.trim() || '1',
      unit: unit.trim(),
      category,
      note: note.trim(),
    };
    setName('');
    setNameIsExact(false);
    setQuantityManual(false);
    setQuantity('1');
    setUnit('');
    setNote('');
    setCategory('Autre');
    setCategoryManual(false);
    setAutoDetected(false);
    setSuggestions([]);

    const [outcome] = await run({ type: 'createItem', listId: list.id, payload });
    if (outcome.status === 'sent' && outcome.item?.merged) {
      const total = formatQuantity(outcome.item.quantity, outcome.item.unit);
      setFeedback({ text: `Déjà sur la liste : ${trimmed}, ${total}.` });
    }
  };

  const addUsual = ({ name: usual, category: aisle, unit: usualUnit }: ItemSuggestion) =>
    run({
      type: 'createItem',
      listId: list.id,
      payload: { name: usual, quantity: '1', unit: usualUnit, category: aisle || 'Autre', note: '' },
    });

  const addScanned = async (product: { name: string; category: string; barcode: string }) => {
    const [outcome] = await run({
      type: 'createItem',
      listId: list.id,
      payload: { ...product, quantity: '1', unit: '', note: '' },
    });
    if (outcome.status === 'rejected') return '';
    if (outcome.status === 'sent' && outcome.item?.merged) {
      const total = formatQuantity(outcome.item.quantity, outcome.item.unit);
      return `Déjà sur la liste : ${product.name}, ${total}`;
    }
    return `Ajouté : ${product.name}`;
  };

  const usualsToAdd = useMemo(() => {
    const present = new Set(items.filter((i) => !i.isChecked).map((i) => i.name.toLowerCase()));
    return usuals.filter((u) => !present.has(u.name.toLowerCase())).slice(0, 12);
  }, [usuals, items]);

  const patchItem = (item: ShoppingItem, payload: { isChecked?: boolean; isMissing?: boolean }) =>
    run({ type: 'updateItem', listId: list.id, itemId: item.id, payload });

  const handleMissing = (item: ShoppingItem) => {
    patchItem(item, { isMissing: true });
    setFeedback({
      text: `Pas trouvé : ${item.name}`,
      undo: () => patchItem(item, { isMissing: false }),
    });
  };

  const addPhoto = async (item: ShoppingItem, origin: PhotoOrigin) => {
    try {
      const image = await pickPhoto(origin);
      if (!image) return;
      setFeedback({ text: 'Envoi de la photo…', pending: true });
      await api.setPhoto(familyId, item.name, image);
      setFeedback({ text: `Photo ajoutée : ${item.name}` });
      onRefresh();
    } catch (err) {
      setFeedback(null);
      Alert.alert('Photo non ajoutée', (err as Error).message);
    }
  };

  const removePhoto = (item: ShoppingItem) => {
    const { photoId } = item;
    if (!photoId) return;
    Alert.alert('Retirer la photo', `${item.name} n’aura plus de photo, pour toute la famille.`, [
      { text: 'Annuler', style: 'cancel' },
      {
        text: 'Retirer',
        style: 'destructive',
        onPress: async () => {
          setViewing(null);
          try {
            await api.deletePhoto(photoId);
            onRefresh();
          } catch (err) {
            Alert.alert('Photo non retirée', (err as Error).message);
          }
        },
      },
    ]);
  };

  const handleReplace = async () => {
    const entry = parseEntry(replacement);
    if (!replacing || !entry.name) return;
    const { name: wantedName, category: aisle } = replacing;
    setReplacing(null);
    const [outcome] = await run({
      type: 'createItem',
      listId: list.id,
      payload: {
        ...entry,
        category: suggestCategory(entry.name) || aisle,
        note: `À la place de ${wantedName}`,
      },
    });
    if (outcome.status !== 'rejected') setFeedback({ text: `Ajouté : ${entry.name}` });
  };

  const handleToggle = (item: ShoppingItem) => {
    patchItem(item, { isChecked: !item.isChecked });
    setFeedback(
      item.isChecked
        ? null
        : {
            text: `${item.name} dans le panier`,
            undo: () => patchItem(item, item.isMissing ? { isMissing: true } : { isChecked: false }),
          },
    );
  };

  const openEditItem = (item: ShoppingItem) => {
    setEditingItem(item);
    setEditName(item.name);
    setEditQty(item.quantity || '1');
    setEditUnit(item.unit || '');
    setEditNote(item.note || '');
    setEditCategory(item.category || 'Autre');
  };

  const handleSaveEdit = () => {
    if (!editingItem || !editName.trim()) return;
    run({
      type: 'updateItem',
      listId: list.id,
      itemId: editingItem.id,
      payload: {
        name: editName.trim(),
        quantity: editQty.trim() || '1',
        unit: editUnit.trim(),
        category: editCategory,
        note: editNote.trim(),
      },
    });
    setEditingItem(null);
  };

  const handleDelete = (item: ShoppingItem) => {
    setEditingItem(null);
    run({ type: 'deleteItem', listId: list.id, itemId: item.id });
    setFeedback({
      text: `Supprimé : ${item.name}`,
      undo: () => {
        const tempId = `tmp-${newId()}`;
        const { name: itemName, quantity: qty, unit: itemUnit, category: aisle, note: itemNote } = item;
        const actions: OfflineAction[] = [
          {
            type: 'createItem',
            listId: list.id,
            tempId,
            payload: { name: itemName, quantity: qty, unit: itemUnit, category: aisle, note: itemNote },
          },
        ];
        if (item.isChecked) {
          actions.push({
            type: 'updateItem',
            listId: list.id,
            itemId: tempId,
            payload: { isChecked: true },
          });
        }
        run(...actions);
      },
    });
  };

  const handleClearChecked = () => {
    Alert.alert(
      'Vider le panier',
      totalChecked > 1
        ? `Retirer de la liste les ${totalChecked} articles cochés ?`
        : 'Retirer de la liste l’article coché ?',
      [
        { text: 'Annuler', style: 'cancel' },
        {
          text: 'Vider',
          style: 'destructive',
          onPress: () => run({ type: 'clearChecked', listId: list.id }),
        },
      ],
    );
  };

  const toggleTrip = () =>
    run(
      tripStart
        ? { type: 'endTrip', listId: list.id }
        : { type: 'startTrip', listId: list.id, at: new Date().toISOString() },
    );

  const handleUncheckAll = () => run({ type: 'uncheckAll', listId: list.id });

  const handleBatchAdd = async () => {
    const lines = batchText
      .split(/\r?\n/)
      .map((l) => l.replace(/^\s*(?:[-*•]\s*|\d+[.)]\s+)/, '').trim())
      .filter(Boolean);
    if (lines.length === 0) return;
    setBatchText('');
    setShowBatch(false);

    const outcomes = await run(
      ...lines.map(parseEntry).map((entry) => ({
        type: 'createItem' as const,
        listId: list.id,
        payload: { ...entry, category: suggestCategory(entry.name) || 'Autre' },
      })),
    );
    const merged = outcomes.filter((o) => o.status === 'sent' && o.item?.merged).length;
    if (merged > 0) {
      setFeedback({
        text:
          merged > 1
            ? `${merged} articles étaient déjà sur la liste : quantités augmentées.`
            : 'Un article était déjà sur la liste : quantité augmentée.',
      });
    }
  };

  const openOrderModal = () => {
    setDraftOrder([...orderedCategories]);
    setShowOrder(true);
  };

  const moveCategory = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= draftOrder.length) return;
    const copy = [...draftOrder];
    const tmp = copy[index];
    copy[index] = copy[target];
    copy[target] = tmp;
    setDraftOrder(copy);
  };

  const handleSaveOrder = async () => {
    setSubmitting(true);
    try {
      await api.setCategoryOrder(familyId, draftOrder);
      onCategoryOrderChanged(draftOrder);
      setShowOrder(false);
    } catch (err: any) {
      Alert.alert('Erreur', err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const accent = list.color || colors.primary;
  const onAccent = inkOn(accent);
  const totalChecked = items.filter((i) => i.isChecked).length;
  const totalMissing = items.filter((i) => i.isMissing && !i.isChecked).length;
  const remaining = items.length - totalChecked - totalMissing;

  const progress = !loadedItems
    ? 'Liste pas encore chargée'
    : items.length === 0
      ? 'Liste vide'
      : remaining === 0
        ? totalMissing > 0
          ? 'Plus rien à prendre'
          : 'Tout est dans le panier'
        : totalChecked + totalMissing === 0
          ? `${remaining} article${remaining > 1 ? 's' : ''} à prendre`
          : `Encore ${remaining} sur ${items.length}`;

  const summary = [
    progress,
    totalMissing > 0 && `${totalMissing} pas trouvé${totalMissing > 1 ? 's' : ''}`,
    offline && 'hors ligne',
  ]
    .filter(Boolean)
    .join(', ');

  // Nuance de la couleur de la liste, dans le sens qui garde le texte lisible.
  const tripTint = onAccent === '#FFFFFF' ? 'rgba(0,0,0,0.22)' : 'rgba(255,255,255,0.35)';
  const othersShopping = shoppersLabel(shoppers, userId);

  const menuActions: MenuAction[] = [
    { label: 'Ajouter plusieurs articles', icon: 'list', onPress: () => setShowBatch(true) },
    { label: 'Ranger les rayons', icon: 'swap-vertical', onPress: openOrderModal },
  ];
  if (totalChecked > 0) {
    menuActions.push(
      { label: 'Tout décocher', icon: 'arrow-undo-outline', onPress: handleUncheckAll },
      {
        label: 'Vider le panier',
        icon: 'trash-outline',
        destructive: true,
        onPress: handleClearChecked,
      },
    );
  }

  const itemActions: MenuAction[] = [];
  if (menuItem) {
    const item = menuItem;
    if (item.isMissing) {
      itemActions.push(
        {
          label: 'Proposer un remplacement',
          icon: 'swap-horizontal',
          onPress: () => {
            setReplacement('');
            setReplacing(item);
          },
        },
        {
          label: 'Remettre dans son rayon',
          icon: 'arrow-undo-outline',
          onPress: () => patchItem(item, { isMissing: false }),
        },
      );
    } else if (!item.isChecked) {
      itemActions.push({
        label: 'Pas trouvé',
        icon: 'eye-off-outline',
        onPress: () => handleMissing(item),
      });
    }
    itemActions.push(
      item.photoId
        ? { label: 'Voir la photo', icon: 'image-outline', onPress: () => setViewing(item) }
        : {
            label: 'Ajouter une photo',
            icon: 'camera-outline',
            onPress: () => setPhotographing(item),
          },
      { label: 'Modifier', icon: 'pencil', onPress: () => openEditItem(item) },
      {
        label: 'Supprimer',
        icon: 'trash-outline',
        destructive: true,
        onPress: () => handleDelete(item),
      },
    );
  }

  const toggleSearch = () => {
    if (showSearch) setSearch('');
    setShowSearch((v) => !v);
  };

  const renderItem = (item: ShoppingItem) => {
    const quantityLabel =
      item.quantity !== '1' || item.unit !== ''
        ? formatQuantity(item.quantity, item.unit)
        : '';
    // Le nom n'apparaît que s'il apprend quelque chose : article ajouté ou pris par un proche.
    const person = item.isChecked
      ? item.checkedBy && item.checkedBy !== userId && item.checkedByName
        ? `Pris par ${item.checkedByName}`
        : ''
      : item.addedBy !== userId
        ? item.addedByName
        : '';
    // Hors de son rayon, l'article indique où le trouver.
    const missing = item.isMissing && !item.isChecked;
    const aisle = (missing || lateItems.includes(item)) && item.category;
    const seeker =
      item.missingBy !== userId && item.missingByName ? `cherché par ${item.missingByName}` : '';
    const detail = [!item.isChecked && item.note, aisle, missing ? seeker : person]
      .filter(Boolean)
      .join(' · ');

    return (
      <View key={item.id} style={styles.itemRow}>
        <Pressable
          style={({ pressed }) => [styles.itemMain, pressed && styles.pressed]}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: item.isChecked }}
          accessibilityLabel={[item.name, quantityLabel, detail].filter(Boolean).join(', ')}
          onPress={() => handleToggle(item)}
          onLongPress={() => openEditItem(item)}
        >
          <View
            style={[
              styles.checkbox,
              item.isChecked && { backgroundColor: accent, borderColor: accent },
            ]}
          >
            {item.isChecked && <Ionicons name="checkmark" size={20} color={onAccent} />}
          </View>
          <View style={styles.flex}>
            <Text style={[styles.itemName, item.isChecked && styles.itemNameChecked]}>
              {item.name}
            </Text>
            {detail !== '' && <Text style={styles.itemDetail}>{detail}</Text>}
          </View>
          {quantityLabel !== '' && (
            <View style={[styles.qtyTag, item.isChecked && styles.qtyTagChecked]}>
              <Text style={[styles.qtyText, item.isChecked && styles.qtyTextChecked]}>
                {quantityLabel}
              </Text>
            </View>
          )}
        </Pressable>
        {item.photoId && !item.isChecked && (
          <Pressable
            style={({ pressed }) => [styles.photoBtn, pressed && styles.pressed]}
            accessibilityRole="imagebutton"
            accessibilityLabel={`Photo de ${item.name}`}
            onPress={() => setViewing(item)}
          >
            <ProductPhoto photoId={item.photoId} style={styles.photo} />
          </Pressable>
        )}
        <IconButton
          icon="ellipsis-horizontal"
          size={20}
          label={`Options de ${item.name}`}
          color={colors.textMuted}
          onPress={() => setMenuItem(item)}
        />
      </View>
    );
  };

  const renderUsual = (usual: ItemSuggestion) => (
    <Pressable
      key={usual.name}
      style={({ pressed }) => [styles.category, styles.usual, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={`Ajouter ${usual.name}`}
      onPress={() => addUsual(usual)}
    >
      <Ionicons name="add" size={18} color={colors.text} />
      <Text style={styles.categoryText}>{usual.name}</Text>
    </Pressable>
  );

  // Titres et articles à plat : les titres de rayon restent collés en haut au défilement.
  const rows: React.ReactElement[] = [];
  const stickyRows: number[] = [];
  if (lateItems.length > 0) {
    stickyRows.push(rows.length);
    rows.push(
      <View key="h-depart" style={[styles.aisle, styles.late]}>
        <Text style={[styles.aisleTitle, styles.lateTitle]} accessibilityRole="header">
          Ajouté depuis votre départ ({lateItems.length})
        </Text>
      </View>,
      <View key="g-depart">{lateItems.map(renderItem)}</View>,
    );
  }
  for (const [cat, groupItems] of uncheckedGroups) {
    stickyRows.push(rows.length);
    rows.push(
      <View key={`h-${cat}`} style={styles.aisle}>
        <Text style={styles.aisleTitle} accessibilityRole="header">
          {cat}
        </Text>
      </View>,
      <View key={`g-${cat}`}>{groupItems.map(renderItem)}</View>,
    );
  }
  if (missingItems.length > 0) {
    stickyRows.push(rows.length);
    rows.push(
      <View key="h-absent" style={[styles.aisle, styles.basket]}>
        <Text style={styles.aisleTitle} accessibilityRole="header">
          Pas trouvé ({missingItems.length})
        </Text>
      </View>,
      <View key="g-absent">{missingItems.map(renderItem)}</View>,
    );
  }
  if (checkedItems.length > 0) {
    stickyRows.push(rows.length);
    rows.push(
      <Pressable
        key="h-panier"
        style={[styles.aisle, styles.basket]}
        accessibilityRole="button"
        accessibilityState={{ expanded: showChecked }}
        onPress={() => setShowChecked((v) => !v)}
      >
        <Text style={[styles.aisleTitle, styles.flex]}>Dans le panier ({checkedItems.length})</Text>
        <Ionicons
          name={showChecked ? 'chevron-up' : 'chevron-down'}
          size={20}
          color={colors.textMuted}
        />
      </Pressable>,
    );
    if (showChecked) rows.push(<View key="g-panier">{checkedItems.map(renderItem)}</View>);
  }
  if (rows.length === 0) {
    rows.push(
      <View key="vide" style={styles.empty}>
        <Text style={styles.emptyTitle}>{search ? 'Rien à ce nom' : loadedItems ? 'Que faut-il acheter ?' : 'Articles indisponibles'}</Text>
        <Text style={styles.emptySub}>
          {search
            ? 'Aucun article de la liste ne correspond.'
            : loadedItems
              ? 'Écrivez un article en bas de l’écran. Il sera rangé dans le bon rayon.'
              : 'Cette liste n’a pas encore été chargée sur ce téléphone. Elle s’affichera dès le retour du réseau.'}
        </Text>
        {!search && loadedItems && usualsToAdd.length > 0 && (
          <>
            <Text style={[styles.aisleTitle, styles.usualsTitle]}>Vos habituels</Text>
            <View style={styles.categories}>{usualsToAdd.map(renderUsual)}</View>
          </>
        )}
      </View>,
    );
  }

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View style={[styles.header, { backgroundColor: accent }]}>
        <View style={styles.headerBar}>
          <IconButton icon="arrow-back" size={26} label="Retour aux listes" color={onAccent} onPress={onBack} />
          <View style={styles.flex} />
          {items.length > 0 && (
            <IconButton
              icon={showSearch ? 'close' : 'search'}
              label={showSearch ? 'Fermer la recherche' : 'Rechercher un article'}
              color={onAccent}
              onPress={toggleSearch}
            />
          )}
          <IconButton
            icon="ellipsis-horizontal"
            label="Options de la liste"
            color={onAccent}
            onPress={() => setShowMenu(true)}
          />
        </View>
        {showSearch ? (
          <TextInput
            style={[styles.searchInput, { color: onAccent, borderBottomColor: onAccent }]}
            placeholder="Rechercher un article"
            accessibilityLabel="Rechercher un article"
            placeholderTextColor={onAccent}
            selectionColor={onAccent}
            value={search}
            onChangeText={setSearch}
            autoFocus
          />
        ) : (
          <>
            <Text
              style={[styles.title, { color: onAccent }]}
              numberOfLines={2}
              accessibilityRole="header"
            >
              {list.name}
            </Text>
            <View style={styles.status}>
              <View style={styles.flex}>
                <Text style={[styles.summary, { color: onAccent }]}>{summary}</Text>
                {othersShopping !== '' && (
                  <Text style={[styles.summary, styles.presence, { color: onAccent }]}>
                    {othersShopping}
                  </Text>
                )}
              </View>
              {(tripStart || remaining > 0) && (
                <Pressable
                  style={({ pressed }) => [
                    styles.trip,
                    { backgroundColor: tripStart ? colors.tag : tripTint },
                    pressed && styles.pressed,
                  ]}
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityHint={
                    tripStart ? undefined : 'Prévient la famille que vous faites les courses'
                  }
                  onPress={toggleTrip}
                >
                  <Text style={[styles.tripText, { color: tripStart ? colors.onTag : onAccent }]}>
                    {tripStart ? 'Terminer les courses' : 'Je suis au magasin'}
                  </Text>
                </Pressable>
              )}
            </View>
          </>
        )}
      </View>

      <RefreshBar refreshing={refreshing} />

      <ScrollView
        style={styles.flex}
        contentContainerStyle={styles.content}
        stickyHeaderIndices={stickyRows}
        refreshControl={<RefreshControl {...hiddenSpinner} onRefresh={onRefresh} />}
        keyboardShouldPersistTaps="handled"
      >
        {rows}
      </ScrollView>

      <View style={[styles.addBar, { paddingBottom: Math.max(insets.bottom, 12) }]}>
        {feedback && (
          <Notice
            text={feedback.text}
            onUndo={
              feedback.undo &&
              (() => {
                feedback.undo?.();
                setFeedback(null);
              })
            }
          />
        )}
        {suggestions.length > 0 && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.suggestions}
          >
            {suggestions.map((sug) => (
              <Pressable
                key={sug.name}
                style={styles.category}
                accessibilityRole="button"
                onPress={() => applySuggestion(sug)}
              >
                <Text style={styles.categoryText}>{sug.name}</Text>
              </Pressable>
            ))}
          </ScrollView>
        )}

        {!name && inputFocused && items.length > 0 && usualsToAdd.length > 0 && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.suggestions}
          >
            {usualsToAdd.map(renderUsual)}
          </ScrollView>
        )}

        <View style={styles.addRow}>
          <TextInput
            style={styles.addInput}
            placeholder="Ajouter un article"
            accessibilityLabel="Ajouter un article"
            placeholderTextColor={colors.textMuted}
            value={name}
            onChangeText={handleNameChange}
            onFocus={() => setInputFocused(true)}
            // Laisse le temps d'un appui sur un article habituel.
            onBlur={() => setTimeout(() => setInputFocused(false), 200)}
            onSubmitEditing={handleAdd}
            submitBehavior="submit"
            returnKeyType="done"
          />
          {name.trim() ? (
            <Pressable
              style={[styles.addBtn, { backgroundColor: accent }]}
              accessibilityRole="button"
              accessibilityLabel="Ajouter à la liste"
              onPress={handleAdd}
            >
              <Ionicons name="add" size={30} color={onAccent} />
            </Pressable>
          ) : (
            <Pressable
              style={({ pressed }) => [styles.addBtn, styles.scanBtn, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel="Scanner un code-barres"
              onPress={() => {
                Keyboard.dismiss();
                setScannerOpen(true);
              }}
            >
              <Ionicons name="barcode-outline" size={28} color={colors.text} />
            </Pressable>
          )}
        </View>

        {name.trim().length > 1 && (
          <Pressable
            style={styles.addDetails}
            accessibilityRole="button"
            accessibilityHint="Choisir la quantité, la note et le rayon"
            onPress={() => setShowOptions(true)}
          >
            <Text style={styles.addDetailsText} numberOfLines={1}>
              {[
                entryName,
                formatQuantity(quantity.trim() || '1', unit.trim()),
                autoDetected || categoryManual ? category : 'Rayon à choisir',
                note.trim(),
              ]
                .filter(Boolean)
                .join(' · ')}
            </Text>
            <Text style={styles.addDetailsLink}>Préciser</Text>
          </Pressable>
        )}
      </View>

      <ProductScannerModal
        visible={scannerOpen}
        onClose={() => setScannerOpen(false)}
        familyId={familyId}
        onAdd={addScanned}
      />

      <ActionMenu
        visible={showMenu}
        onClose={() => setShowMenu(false)}
        title={list.name}
        actions={menuActions}
      />

      <ActionMenu
        visible={Boolean(menuItem)}
        onClose={() => setMenuItem(null)}
        title={menuItem?.name || ''}
        actions={itemActions}
      />

      <ActionMenu
        visible={Boolean(photographing)}
        onClose={() => setPhotographing(null)}
        title={`Photo de ${photographing?.name ?? ''}`}
        actions={
          photographing
            ? [
                {
                  label: 'Prendre une photo',
                  icon: 'camera-outline',
                  onPress: () => addPhoto(photographing, 'camera'),
                },
                {
                  label: 'Choisir dans la galerie',
                  icon: 'images-outline',
                  onPress: () => addPhoto(photographing, 'library'),
                },
              ]
            : []
        }
      />

      <PhotoViewer
        visible={Boolean(viewing)}
        photoId={viewing?.photoId}
        title={viewing?.name ?? ''}
        detail={viewing?.note ?? ''}
        onClose={() => setViewing(null)}
        onReplace={() => {
          const item = viewing;
          setViewing(null);
          // iOS n'ouvre pas une fenêtre tant que la précédente se ferme.
          setTimeout(() => setPhotographing(item), 400);
        }}
        onRemove={() => viewing && removePhoto(viewing)}
      />

      <Sheet
        visible={Boolean(replacing)}
        onClose={() => setReplacing(null)}
        title={`À la place de ${replacing?.name ?? ''}`}
        footer={
          <Button
            style={styles.flex}
            label="Ajouter à la liste"
            onPress={handleReplace}
            disabled={!replacement.trim()}
          />
        }
      >
        <Field
          label="Produit à prendre"
          placeholder="Emmental"
          value={replacement}
          onChangeText={setReplacement}
          onSubmitEditing={handleReplace}
          returnKeyType="done"
          autoFocus
        />
      </Sheet>

      <Sheet
        visible={showOptions}
        onClose={() => setShowOptions(false)}
        title={entryName || 'Nouvel article'}
        footer={
          <Button
            style={styles.flex}
            label="Ajouter à la liste"
            onPress={() => {
              handleAdd();
              setShowOptions(false);
            }}
          />
        }
      >
        <View style={styles.qtyRow}>
          <Field
            label="Quantité"
            containerStyle={styles.qtyField}
            value={quantity}
            onChangeText={(t) => {
              setQuantity(t);
              setQuantityManual(true);
            }}
            keyboardType="decimal-pad"
            selectTextOnFocus
          />
          <Field
            label="Unité"
            containerStyle={styles.flex}
            placeholder="kg, L, paquet"
            value={unit}
            onChangeText={(t) => {
              setUnit(t);
              setQuantityManual(true);
            }}
          />
        </View>
        <Field label="Note" placeholder="Bio, bien mûr, marque" value={note} onChangeText={setNote} />
        <CategoryPicker
          label="Rayon"
          categories={orderedCategories}
          value={category}
          onChange={(cat) => {
            setCategory(cat);
            setCategoryManual(true);
            setAutoDetected(false);
          }}
        />
      </Sheet>

      <Sheet
        visible={Boolean(editingItem)}
        onClose={() => setEditingItem(null)}
        title="Modifier l’article"
        footer={
          <>
            <Button
              variant="danger"
              label="Supprimer"
              onPress={() => editingItem && handleDelete(editingItem)}
            />
            <Button
              style={styles.flex}
              label="Enregistrer"
              onPress={handleSaveEdit}
            />
          </>
        }
      >
        <Field label="Article" value={editName} onChangeText={setEditName} />
        <View style={styles.qtyRow}>
          <Field
            label="Quantité"
            containerStyle={styles.qtyField}
            value={editQty}
            onChangeText={setEditQty}
            keyboardType="decimal-pad"
            selectTextOnFocus
          />
          <Field
            label="Unité"
            containerStyle={styles.flex}
            placeholder="kg, L, paquet"
            value={editUnit}
            onChangeText={setEditUnit}
          />
        </View>
        <Field label="Note" placeholder="Bio, bien mûr, marque" value={editNote} onChangeText={setEditNote} />
        <CategoryPicker
          label="Rayon"
          categories={orderedCategories}
          value={editCategory}
          onChange={setEditCategory}
        />
      </Sheet>

      <Sheet
        visible={showBatch}
        onClose={() => setShowBatch(false)}
        title="Ajouter plusieurs articles"
        footer={
          <Button
            style={styles.flex}
            label="Ajouter à la liste"
            onPress={handleBatchAdd}
            disabled={!batchText.trim()}
          />
        }
      >
        <Field
          label="Un article par ligne"
          style={styles.batchInput}
          placeholder={'Tomates\nGruyère râpé\nBaguette'}
          value={batchText}
          onChangeText={setBatchText}
          multiline
          textAlignVertical="top"
          autoFocus
        />
      </Sheet>

      <Sheet
        visible={showOrder}
        onClose={() => setShowOrder(false)}
        title="Ranger les rayons"
        footer={
          <Button
            style={styles.flex}
            label="Enregistrer l’ordre"
            onPress={handleSaveOrder}
            loading={submitting}
          />
        }
      >
        <Text style={styles.sheetText}>
          Suivez le parcours de votre magasin. L’ordre vaut pour toute la famille.
        </Text>
        <View>
          {draftOrder.map((cat, idx) => (
            <View key={cat} style={styles.orderRow}>
              <Text style={styles.orderText}>{cat}</Text>
              <IconButton
                icon="arrow-up"
                label={`Monter ${cat}`}
                disabled={idx === 0}
                onPress={() => moveCategory(idx, -1)}
              />
              <IconButton
                icon="arrow-down"
                label={`Descendre ${cat}`}
                disabled={idx === draftOrder.length - 1}
                onPress={() => moveCategory(idx, 1)}
              />
            </View>
          ))}
        </View>
      </Sheet>
    </KeyboardAvoidingView>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.bg },
    flex: { flex: 1 },
    pressed: { opacity: 0.5 },
    header: { paddingBottom: 18 },
    headerBar: { flexDirection: 'row', paddingHorizontal: 8, paddingTop: 4 },
    title: { fontFamily: fonts.display, fontSize: 42, lineHeight: 44, paddingHorizontal: 20 },
    status: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, marginTop: 8 },
    summary: { fontSize: 16 },
    searchInput: {
      minHeight: 50,
      marginHorizontal: 20,
      borderBottomWidth: 2,
      fontSize: 20,
      paddingVertical: 8,
      paddingHorizontal: 0,
    },
    content: { paddingBottom: 24 },
    aisle: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: colors.bg,
      paddingHorizontal: 20,
      paddingTop: 18,
      paddingBottom: 4,
    },
    aisleTitle: { fontFamily: fonts.display, fontSize: 23, lineHeight: 28, color: colors.text },
    presence: { fontWeight: '700' },
    trip: { minHeight: 36, justifyContent: 'center', paddingHorizontal: 12, borderRadius: 4 },
    tripText: { fontSize: 15, fontWeight: '600' },
    late: { backgroundColor: colors.tag, paddingTop: 8, paddingBottom: 8 },
    lateTitle: { color: colors.onTag },
    basket: { marginTop: 20, paddingTop: 14, borderTopWidth: 1, borderTopColor: colors.border },
    itemRow: { flexDirection: 'row', alignItems: 'center', paddingRight: 8 },
    itemMain: {
      flex: 1,
      minHeight: 56,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
      paddingLeft: 20,
      paddingVertical: 8,
    },
    checkbox: {
      width: 28,
      height: 28,
      borderRadius: 6,
      borderWidth: 2,
      borderColor: colors.outline,
      alignItems: 'center',
      justifyContent: 'center',
    },
    itemName: { fontSize: 18, lineHeight: 24, color: colors.text },
    itemNameChecked: { color: colors.textMuted, textDecorationLine: 'line-through' },
    itemDetail: { fontSize: 14, lineHeight: 19, color: colors.textMuted },
    photoBtn: { minHeight: 48, justifyContent: 'center', paddingLeft: 10 },
    photo: { width: 44, height: 44, borderRadius: 6, backgroundColor: colors.surfaceMuted },
    qtyTag: {
      backgroundColor: colors.tag,
      borderRadius: 3,
      paddingHorizontal: 9,
      paddingVertical: 2,
      maxWidth: 120,
    },
    qtyTagChecked: { backgroundColor: 'transparent' },
    qtyText: {
      fontFamily: fonts.display,
      fontSize: 21,
      lineHeight: 26,
      includeFontPadding: false,
      color: colors.onTag,
    },
    qtyTextChecked: { color: colors.textMuted },
    empty: { paddingHorizontal: 20, paddingTop: 36, gap: 6 },
    emptyTitle: { fontFamily: fonts.display, fontSize: 30, color: colors.text },
    emptySub: { fontSize: 16, lineHeight: 23, color: colors.textMuted },
    usual: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 10 },
    usualsTitle: { marginTop: 24, marginBottom: 6 },
    addBar: {
      backgroundColor: colors.surface,
      borderTopWidth: 1,
      borderTopColor: colors.border,
      paddingHorizontal: 12,
      paddingTop: 12,
      gap: 8,
    },
    suggestions: { gap: 8 },
    addRow: { flexDirection: 'row', gap: 8 },
    addInput: {
      flex: 1,
      minHeight: 52,
      borderRadius: 6,
      backgroundColor: colors.surfaceMuted,
      paddingHorizontal: 16,
      fontSize: 18,
      color: colors.text,
    },
    addBtn: {
      width: 52,
      height: 52,
      borderRadius: 6,
      alignItems: 'center',
      justifyContent: 'center',
    },
    scanBtn: { backgroundColor: colors.surfaceMuted },
    addDetails: {
      minHeight: 40,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingHorizontal: 4,
    },
    addDetailsText: { flex: 1, fontSize: 15, color: colors.textMuted },
    addDetailsLink: {
      fontSize: 15,
      fontWeight: '600',
      color: colors.text,
      textDecorationLine: 'underline',
    },
    qtyRow: { flexDirection: 'row', gap: 10 },
    qtyField: { width: 96 },
    categories: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    category: {
      minHeight: 44,
      justifyContent: 'center',
      paddingHorizontal: 14,
      borderRadius: 6,
      backgroundColor: colors.surfaceMuted,
    },
    categoryText: { fontSize: 15, color: colors.text },
    batchInput: { height: 180 },
    sheetText: { fontSize: 15, lineHeight: 21, color: colors.textMuted },
    orderRow: {
      minHeight: 48,
      flexDirection: 'row',
      alignItems: 'center',
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    orderText: { flex: 1, fontSize: 17, color: colors.text },
  });
