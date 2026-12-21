import React, { useEffect, useMemo, useState } from 'react';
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
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { cache } from '../cache';
import { hiddenSpinner, RefreshBar } from '../components/motion';
import { ProductScannerModal } from '../components/ProductScannerModal';
import {
  ActionMenu,
  Button,
  CategoryPicker,
  Field,
  IconButton,
  Notice,
  Sheet,
} from '../components/ui';
import { newId, type OfflineAction, type Outcome } from '../offlineQueue';
import { fonts, useTheme, type ThemeColors } from '../theme';
import { CATEGORIES, type PantryItem, type ShoppingItem, type ShoppingList } from '../types';
import type { Pantry } from '../usePantry';
import { suggestCategory } from '../utils/categorize';
import { parseStock } from '../utils/pantry';

interface Props {
  familyId: string;
  pantry: Pantry;
  lists: ShoppingList[];
  /** Articles de chaque liste, y compris ceux pas encore envoyés. */
  itemsByList: Record<string, ShoppingItem[]>;
  refreshing: boolean;
  offline: boolean;
  onRefresh: () => void;
  onBack: () => void;
  onMutate: (actions: OfflineAction[]) => Promise<Outcome[]>;
}

type ScanMode = 'bought' | 'finished';

const SCAN_MODES: { key: ScanMode; label: string }[] = [
  { key: 'bought', label: 'J’ai acheté' },
  { key: 'finished', label: 'C’est fini' },
];

const messageOf = (err: unknown) => (err as Error).message || 'Modification impossible';

export function PantryScreen({
  familyId,
  pantry,
  lists,
  itemsByList,
  refreshing,
  offline,
  onRefresh,
  onBack,
  onMutate,
}: Props) {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);

  const [name, setName] = useState('');
  const [notice, setNotice] = useState<{ text: string; undo?: () => void } | null>(null);
  const [scanMode, setScanMode] = useState<ScanMode>('bought');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [choosingList, setChoosingList] = useState(false);
  const [listId, setListId] = useState<string | null>(null);

  const [editing, setEditing] = useState<PantryItem | null>(null);
  const [editName, setEditName] = useState('');
  const [editCategory, setEditCategory] = useState<string>('Autre');
  const [editQuantity, setEditQuantity] = useState('');

  useEffect(() => {
    cache.getPantryList(familyId).then(setListId);
  }, [familyId]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), notice.undo ? 6000 : 3500);
    return () => clearTimeout(timer);
  }, [notice]);

  const target = lists.find((l) => l.id === listId) || lists[0];

  /** Nom de la liste où chaque produit est déjà à prendre. */
  const wanted = useMemo(() => {
    const map = new Map<string, string>();
    for (const list of lists) {
      for (const item of itemsByList[list.id] ?? []) {
        if (!item.isChecked) map.set(item.name.toLowerCase(), list.name);
      }
    }
    return map;
  }, [lists, itemsByList]);

  const items = pantry.items ?? [];
  const missing = items.filter((i) => i.quantity === 0);
  const stocked = items.filter((i) => i.quantity > 0);

  let count = `${items.length} produit${items.length > 1 ? 's' : ''}`;
  if (!pantry.items) count = offline ? 'Pas encore chargé' : 'Chargement';
  else if (items.length === 0) count = 'Vide';
  const summary = [count, missing.length > 0 && `${missing.length} fini${missing.length > 1 ? 's' : ''}`, offline && 'hors ligne']
    .filter(Boolean)
    .join(', ');

  const showError = (err: unknown) => setNotice({ text: messageOf(err) });

  /** Met un produit fini sur les courses, sauf s'il y est déjà. */
  const putOnList = async (product: { name: string; category: string }) => {
    const already = wanted.get(product.name.toLowerCase());
    if (already) return { text: `${product.name} : déjà sur ${already}` };
    if (!target) return { text: `${product.name} : créez une liste pour l’y ajouter` };
    const tempId = `tmp-${newId()}`;
    const [outcome] = await onMutate([
      {
        type: 'createItem',
        listId: target.id,
        tempId,
        payload: { name: product.name, quantity: '1', unit: '', category: product.category, note: '' },
      },
    ]);
    if (outcome.status === 'rejected') return { text: outcome.message };
    const itemId = (outcome.status === 'sent' && outcome.item?.id) || tempId;
    return {
      text: `${product.name} : ajouté à ${target.name}`,
      undo: () => {
        onMutate([{ type: 'deleteItem', listId: target.id, itemId }]);
      },
    };
  };

  const addOne = (item: PantryItem) =>
    pantry.change({ name: item.name, category: item.category, delta: 1 }).catch(showError);

  const removeOne = async (item: PantryItem) => {
    try {
      const after = await pantry.change({ name: item.name, category: item.category, delta: -1 });
      if (after.quantity > 0) return;
      const added = await putOnList(after);
      setNotice({
        text: added.text,
        undo: () => {
          added.undo?.();
          addOne(item);
        },
      });
    } catch (err) {
      showError(err);
    }
  };

  const handleAdd = async () => {
    const entry = parseStock(name);
    if (!entry.name) return;
    setName('');
    try {
      const after = await pantry.change({
        name: entry.name,
        category: suggestCategory(entry.name) || 'Autre',
        delta: entry.count,
      });
      setNotice({ text: `${after.name} : ${after.quantity} au placard` });
    } catch (err) {
      setName(name);
      showError(err);
    }
  };

  const handleScanned = async (product: { name: string; category: string; barcode: string }) => {
    try {
      const after = await pantry.change({ ...product, delta: scanMode === 'bought' ? 1 : -1 });
      if (scanMode === 'bought') return `${after.name} : ${after.quantity} au placard`;
      if (after.quantity > 0) return `${after.name} : il en reste ${after.quantity}`;
      return (await putOnList(after)).text;
    } catch (err) {
      return messageOf(err);
    }
  };

  const openEdit = (item: PantryItem) => {
    setEditing(item);
    setEditName(item.name);
    setEditCategory(item.category);
    setEditQuantity(String(item.quantity));
  };

  const handleSave = () => {
    if (!editing || !editName.trim()) return;
    const quantity = Number.parseInt(editQuantity, 10);
    setEditing(null);
    pantry
      .update(editing.id, {
        name: editName.trim(),
        category: editCategory,
        quantity: Number.isNaN(quantity) ? editing.quantity : Math.max(0, quantity),
      })
      .catch(showError);
  };

  const handleRemove = async (item: PantryItem) => {
    setEditing(null);
    try {
      await pantry.remove(item.id);
      setNotice({
        text: `Retiré du placard : ${item.name}`,
        undo: () => {
          pantry
            .change({ name: item.name, category: item.category, delta: item.quantity })
            .catch(showError);
        },
      });
    } catch (err) {
      showError(err);
    }
  };

  const renderItem = (item: PantryItem) => {
    const onList = item.quantity === 0 ? wanted.get(item.name.toLowerCase()) : undefined;
    return (
      <View key={item.id} style={styles.row}>
        <Pressable
          style={({ pressed }) => [styles.rowMain, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel={`Modifier ${item.name}, ${item.quantity} au placard`}
          onPress={() => openEdit(item)}
        >
          <Text style={styles.itemName}>{item.name}</Text>
          {onList && <Text style={styles.itemDetail}>Sur {onList}</Text>}
        </Pressable>
        {item.quantity === 0 && !onList && target && (
          <Pressable
            style={({ pressed }) => [styles.toList, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel={`Mettre ${item.name} sur ${target.name}`}
            onPress={async () => setNotice(await putOnList(item))}
          >
            <Text style={styles.toListText}>À racheter</Text>
          </Pressable>
        )}
        {item.quantity > 0 && (
          <>
            <IconButton
              icon="remove"
              label={`Retirer une unité : ${item.name}`}
              onPress={() => removeOne(item)}
            />
            <Text style={styles.count} maxFontSizeMultiplier={1.3}>
              {item.quantity}
            </Text>
          </>
        )}
        <IconButton
          icon="add"
          label={`Ajouter une unité : ${item.name}`}
          onPress={() => addOne(item)}
        />
      </View>
    );
  };

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View style={styles.header}>
        <View style={styles.headerBar}>
          <IconButton
            icon="arrow-back"
            size={26}
            label="Retour aux listes"
            color={colors.onTag}
            onPress={onBack}
          />
        </View>
        <Text style={styles.title} accessibilityRole="header">
          Placard
        </Text>
        <Text style={styles.summary}>{summary}</Text>
      </View>

      <RefreshBar refreshing={refreshing} />

      <ScrollView
        style={styles.flex}
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl {...hiddenSpinner} onRefresh={onRefresh} />}
        keyboardShouldPersistTaps="handled"
      >
        {pantry.items && items.length === 0 && (
          <View style={styles.empty}>
            <Text style={styles.emptyTitle}>Qu’avez-vous à la maison ?</Text>
            <Text style={styles.emptySub}>
              Scannez vos paquets en rangeant les courses, ou écrivez un produit en bas de l’écran.
              Quand il n’en reste plus, il repart sur la liste.
            </Text>
          </View>
        )}

        {missing.length > 0 && (
          <>
            <Text style={styles.section} accessibilityRole="header">
              Fini
            </Text>
            {missing.map(renderItem)}
          </>
        )}
        {stocked.length > 0 && (
          <>
            <Text style={styles.section} accessibilityRole="header">
              À la maison
            </Text>
            {stocked.map(renderItem)}
          </>
        )}

        {items.length > 0 && target && lists.length > 1 && (
          <Pressable
            style={({ pressed }) => [styles.target, pressed && styles.pressed]}
            accessibilityRole="button"
            onPress={() => setChoosingList(true)}
          >
            <Text style={styles.targetText}>
              Les produits finis vont sur {target.name}.{' '}
              <Text style={styles.targetLink}>Changer</Text>
            </Text>
          </Pressable>
        )}
      </ScrollView>

      <View style={[styles.addBar, { paddingBottom: Math.max(insets.bottom, 12) }]}>
        {notice && (
          <Notice
            text={notice.text}
            onUndo={
              notice.undo &&
              (() => {
                notice.undo?.();
                setNotice(null);
              })
            }
          />
        )}
        <View style={styles.addRow}>
          <TextInput
            style={styles.addInput}
            placeholder="Ajouter au placard"
            accessibilityLabel="Ajouter au placard"
            placeholderTextColor={colors.textMuted}
            value={name}
            onChangeText={setName}
            onSubmitEditing={handleAdd}
            submitBehavior="submit"
            returnKeyType="done"
          />
          {name.trim() ? (
            <Pressable
              style={[styles.addBtn, { backgroundColor: colors.tag }]}
              accessibilityRole="button"
              accessibilityLabel="Ranger au placard"
              onPress={handleAdd}
            >
              <Ionicons name="add" size={30} color={colors.onTag} />
            </Pressable>
          ) : (
            <Pressable
              style={({ pressed }) => [styles.addBtn, styles.scanBtn, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel="Scanner un produit"
              onPress={() => {
                Keyboard.dismiss();
                setScannerOpen(true);
              }}
            >
              <Ionicons name="barcode-outline" size={28} color={colors.text} />
            </Pressable>
          )}
        </View>
      </View>

      <ProductScannerModal
        visible={scannerOpen}
        onClose={() => setScannerOpen(false)}
        familyId={familyId}
        onAdd={handleScanned}
        confirmLabel={scanMode === 'bought' ? 'Ranger au placard' : 'Noter comme fini'}
        controls={
          <View style={styles.modes} accessibilityRole="radiogroup">
            {SCAN_MODES.map(({ key, label }) => {
              const active = key === scanMode;
              return (
                <Pressable
                  key={key}
                  style={[styles.mode, active && styles.modeActive]}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: active }}
                  onPress={() => setScanMode(key)}
                >
                  <Text style={[styles.modeText, active && styles.modeTextActive]}>{label}</Text>
                </Pressable>
              );
            })}
          </View>
        }
      />

      <ActionMenu
        visible={choosingList}
        onClose={() => setChoosingList(false)}
        title="Où vont les produits finis ?"
        actions={lists.map((l) => ({
          icon: l.id === target?.id ? 'checkmark' : 'list-outline',
          label: l.name,
          onPress: () => {
            setListId(l.id);
            cache.setPantryList(familyId, l.id);
          },
        }))}
      />

      <Sheet
        visible={Boolean(editing)}
        onClose={() => setEditing(null)}
        title="Modifier le produit"
        footer={
          <>
            <Button
              variant="danger"
              label="Retirer"
              onPress={() => editing && handleRemove(editing)}
            />
            <Button style={styles.flex} label="Enregistrer" onPress={handleSave} />
          </>
        }
      >
        <Field label="Produit" value={editName} onChangeText={setEditName} />
        <Field
          label="Nombre au placard"
          containerStyle={styles.quantityField}
          value={editQuantity}
          onChangeText={setEditQuantity}
          keyboardType="number-pad"
          selectTextOnFocus
        />
        <CategoryPicker
          label="Rayon"
          categories={CATEGORIES}
          value={editCategory}
          onChange={setEditCategory}
        />
      </Sheet>
    </KeyboardAvoidingView>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.bg },
    flex: { flex: 1 },
    pressed: { opacity: 0.5 },
    header: { backgroundColor: colors.tag, paddingBottom: 18 },
    headerBar: { flexDirection: 'row', paddingHorizontal: 8, paddingTop: 4 },
    title: {
      fontFamily: fonts.display,
      fontSize: 42,
      lineHeight: 44,
      paddingHorizontal: 20,
      color: colors.onTag,
    },
    summary: { fontSize: 16, paddingHorizontal: 20, marginTop: 8, color: colors.onTag },
    content: { paddingBottom: 24 },
    section: {
      fontFamily: fonts.display,
      fontSize: 23,
      lineHeight: 28,
      paddingHorizontal: 20,
      paddingTop: 18,
      paddingBottom: 4,
      color: colors.text,
    },
    row: { minHeight: 56, flexDirection: 'row', alignItems: 'center', paddingRight: 8 },
    rowMain: { flex: 1, minHeight: 56, justifyContent: 'center', paddingLeft: 20, paddingVertical: 8 },
    itemName: { fontSize: 18, lineHeight: 24, color: colors.text },
    itemDetail: { fontSize: 14, lineHeight: 19, color: colors.textMuted },
    count: {
      minWidth: 32,
      textAlign: 'center',
      fontFamily: fonts.display,
      fontSize: 24,
      lineHeight: 30,
      includeFontPadding: false,
      color: colors.text,
    },
    toList: {
      minHeight: 44,
      justifyContent: 'center',
      paddingHorizontal: 14,
      borderRadius: 6,
      backgroundColor: colors.surfaceMuted,
    },
    toListText: { fontSize: 15, fontWeight: '600', color: colors.text },
    target: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 20, marginTop: 20 },
    targetText: { fontSize: 15, lineHeight: 21, color: colors.textMuted },
    targetLink: { fontWeight: '600', color: colors.text, textDecorationLine: 'underline' },
    empty: { paddingHorizontal: 20, paddingTop: 36, gap: 6 },
    emptyTitle: { fontFamily: fonts.display, fontSize: 30, color: colors.text },
    emptySub: { fontSize: 16, lineHeight: 23, color: colors.textMuted },
    addBar: {
      backgroundColor: colors.surface,
      borderTopWidth: 1,
      borderTopColor: colors.border,
      paddingHorizontal: 12,
      paddingTop: 12,
      gap: 8,
    },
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
    addBtn: { width: 52, height: 52, borderRadius: 6, alignItems: 'center', justifyContent: 'center' },
    scanBtn: { backgroundColor: colors.surfaceMuted },
    modes: { flexDirection: 'row', gap: 8 },
    mode: {
      flex: 1,
      minHeight: 44,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 6,
      backgroundColor: colors.surfaceMuted,
    },
    modeActive: { backgroundColor: colors.primary },
    modeText: { fontSize: 16, color: colors.text },
    modeTextActive: { fontWeight: '600', color: colors.onPrimary },
    quantityField: { width: 160 },
  });
