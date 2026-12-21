import React, { useMemo, useState } from 'react';
import {
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Alert } from '../components/dialog';
import { api } from '../api';
import { Avatar } from '../components/Avatar';
import { hiddenSpinner, RefreshBar } from '../components/motion';
import {
  ActionMenu,
  Button,
  ColorPicker,
  Field,
  IconButton,
  Sheet,
  type MenuAction,
} from '../components/ui';
import { fonts, inkOn, useTheme, type ThemeColors } from '../theme';
import { activeShoppers, shoppersLabel } from '../utils/trips';
import { LIST_COLORS, type Family, type ShoppingList, type User } from '../types';

interface Props {
  user: User;
  family: Family;
  lists: ShoppingList[];
  refreshing: boolean;
  offline: boolean;
  pendingCount: number;
  onRefresh: () => void;
  onOpenList: (list: ShoppingList) => void;
  onOpenFamily: () => void;
  onOpenPantry: () => void;
  onListsChanged: () => Promise<void>;
}

export function ListsScreen({
  user,
  family,
  lists,
  refreshing,
  offline,
  pendingCount,
  onRefresh,
  onOpenList,
  onOpenFamily,
  onOpenPantry,
  onListsChanged,
}: Props) {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);

  const [query, setQuery] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState('');
  const [newColor, setNewColor] = useState(LIST_COLORS[0]);
  const [creating, setCreating] = useState(false);

  const [menuList, setMenuList] = useState<ShoppingList | null>(null);
  const [editingList, setEditingList] = useState<ShoppingList | null>(null);
  const [editName, setEditName] = useState('');
  const [editColor, setEditColor] = useState(LIST_COLORS[0]);

  const filteredLists = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return lists;
    return lists.filter((l) => l.name.toLowerCase().includes(q));
  }, [lists, query]);

  const handleCreate = async () => {
    if (!newName.trim()) {
      Alert.alert('Nom requis', 'Donnez un nom à cette liste.');
      return;
    }
    setCreating(true);
    try {
      await api.createShoppingList(family.id, { name: newName.trim(), color: newColor });
      setNewName('');
      setShowCreate(false);
      await onListsChanged();
    } catch (err: any) {
      Alert.alert('Erreur', err.message);
    } finally {
      setCreating(false);
    }
  };

  const openEdit = (list: ShoppingList) => {
    setEditingList(list);
    setEditName(list.name);
    setEditColor(list.color || LIST_COLORS[0]);
  };

  const handleSaveEdit = async () => {
    if (!editingList || !editName.trim()) return;
    setCreating(true);
    try {
      await api.updateShoppingList(editingList.id, { name: editName.trim(), color: editColor });
      setEditingList(null);
      await onListsChanged();
    } catch (err: any) {
      Alert.alert('Erreur', err.message);
    } finally {
      setCreating(false);
    }
  };

  const handleDuplicate = async (list: ShoppingList) => {
    try {
      await api.duplicateShoppingList(list.id);
      await onListsChanged();
    } catch (err: any) {
      Alert.alert('Erreur', err.message);
    }
  };

  const handleDelete = (list: ShoppingList) => {
    Alert.alert(
      'Supprimer la liste',
      `Supprimer "${list.name}" et tous ses articles ?`,
      [
        { text: 'Annuler', style: 'cancel' },
        {
          text: 'Supprimer',
          style: 'destructive',
          onPress: async () => {
            try {
              await api.deleteShoppingList(list.id);
              await onListsChanged();
            } catch (err: any) {
              Alert.alert('Erreur', err.message);
            }
          },
        },
      ],
    );
  };

  const menuActions: MenuAction[] = menuList
    ? [
        { label: 'Modifier le nom ou la couleur', icon: 'pencil', onPress: () => openEdit(menuList) },
        { label: 'Dupliquer', icon: 'copy-outline', onPress: () => handleDuplicate(menuList) },
        {
          label: 'Supprimer la liste',
          icon: 'trash-outline',
          destructive: true,
          onPress: () => handleDelete(menuList),
        },
      ]
    : [];

  const status = [
    `${family.memberCount} membre${family.memberCount > 1 ? 's' : ''}`,
    offline && 'hors ligne',
    pendingCount > 0 && `${pendingCount} modification${pendingCount > 1 ? 's' : ''} à envoyer`,
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <View style={styles.flex}>
          <Text style={styles.familyName} numberOfLines={1} accessibilityRole="header">
            {family.name}
          </Text>
          <Text style={[styles.status, offline && styles.statusOffline]}>{status}</Text>
        </View>
        <Pressable
          onPress={onOpenFamily}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel="Famille et compte"
        >
          <Avatar name={user.name} color={user.avatarColor} avatarUrl={user.avatarUrl} size={42} />
        </Pressable>
      </View>

      <RefreshBar refreshing={refreshing} />

      {(lists.length > 5 || query.length > 0) && (
        <View style={styles.searchWrap}>
          <Ionicons name="search" size={18} color={colors.textMuted} />
          <TextInput
            style={styles.searchInput}
            placeholder="Rechercher une liste"
            accessibilityLabel="Rechercher une liste"
            placeholderTextColor={colors.textMuted}
            value={query}
            onChangeText={setQuery}
          />
          {query.length > 0 && (
            <IconButton icon="close" label="Effacer la recherche" onPress={() => setQuery('')} />
          )}
        </View>
      )}

      <FlatList
        data={filteredLists}
        keyExtractor={(item) => item.id}
        style={styles.flex}
        contentContainerStyle={styles.listContent}
        keyboardShouldPersistTaps="handled"
        ItemSeparatorComponent={() => <View style={styles.separator} />}
        refreshControl={<RefreshControl {...hiddenSpinner} onRefresh={onRefresh} />}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Text style={styles.emptyTitle}>
              {query ? `Aucune liste « ${query.trim()} »` : 'Pas encore de liste'}
            </Text>
            <Text style={styles.emptySub}>
              {query
                ? 'Vérifiez l’orthographe ou effacez la recherche.'
                : 'Créez-en une : toute la famille la verra aussitôt.'}
            </Text>
          </View>
        }
        renderItem={({ item }) => {
          const remaining = Math.max(0, item.totalItems - item.checkedItems);
          const color = item.color || colors.primary;
          const detail =
            item.totalItems === 0
              ? 'Liste vide'
              : remaining === 0
                ? 'Tout est dans le panier'
                : item.checkedItems > 0
                  ? `à prendre, ${item.checkedItems} dans le panier`
                  : 'à prendre';
          const shoppers = activeShoppers(item);
          const presence = [
            shoppers.some((s) => s.id === user.id) && 'Vous êtes au magasin',
            shoppersLabel(shoppers, user.id),
          ]
            .filter(Boolean)
            .join(', ');
          return (
            <View style={styles.row}>
              <Pressable
                style={({ pressed }) => [styles.rowMain, pressed && styles.rowPressed]}
                accessibilityRole="button"
                accessibilityLabel={`${item.name}, ${remaining > 0 ? `${remaining} ` : ''}${detail}${presence && `, ${presence}`}`}
                onPress={() => onOpenList(item)}
                onLongPress={() => setMenuList(item)}
              >
                <View
                  style={[
                    styles.count,
                    remaining > 0
                      ? { backgroundColor: color, borderColor: color }
                      : { borderColor: item.totalItems > 0 ? color : colors.border },
                  ]}
                >
                  {remaining > 0 ? (
                    <Text
                      style={[styles.countText, { color: inkOn(color) }]}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      maxFontSizeMultiplier={1.2}
                    >
                      {remaining}
                    </Text>
                  ) : (
                    item.totalItems > 0 && <Ionicons name="checkmark" size={30} color={colors.text} />
                  )}
                </View>
                <View style={styles.flex}>
                  <Text style={styles.rowTitle} numberOfLines={2}>
                    {item.name}
                  </Text>
                  <Text style={styles.rowDetail}>{detail}</Text>
                  {presence !== '' && (
                    <View style={styles.presence}>
                      <Text style={styles.presenceText}>{presence}</Text>
                    </View>
                  )}
                </View>
              </Pressable>
              <IconButton
                icon="ellipsis-horizontal"
                label={`Options de ${item.name}`}
                color={colors.textMuted}
                onPress={() => setMenuList(item)}
              />
            </View>
          );
        }}
      />

      <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 16) }]}>
        <Button variant="secondary" label="Placard" onPress={onOpenPantry} />
        <Button
          style={styles.flex}
          icon="add"
          label="Nouvelle liste"
          onPress={() => setShowCreate(true)}
        />
      </View>

      <ActionMenu
        visible={Boolean(menuList)}
        onClose={() => setMenuList(null)}
        title={menuList?.name || ''}
        actions={menuActions}
      />

      <Sheet
        visible={showCreate}
        onClose={() => setShowCreate(false)}
        title="Nouvelle liste"
        footer={
          <Button style={styles.flex} label="Créer la liste" onPress={handleCreate} loading={creating} />
        }
      >
        <Field
          label="Nom"
          placeholder="Marché du samedi"
          value={newName}
          onChangeText={setNewName}
          onSubmitEditing={handleCreate}
          autoFocus
        />
        <ColorPicker label="Couleur" colors={LIST_COLORS} value={newColor} onChange={setNewColor} />
      </Sheet>

      <Sheet
        visible={Boolean(editingList)}
        onClose={() => setEditingList(null)}
        title="Modifier la liste"
        footer={
          <Button style={styles.flex} label="Enregistrer" onPress={handleSaveEdit} loading={creating} />
        }
      >
        <Field label="Nom" value={editName} onChangeText={setEditName} onSubmitEditing={handleSaveEdit} />
        <ColorPicker label="Couleur" colors={LIST_COLORS} value={editColor} onChange={setEditColor} />
      </Sheet>
    </View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.bg },
    flex: { flex: 1 },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 16,
      paddingHorizontal: 20,
      paddingTop: 16,
      paddingBottom: 12,
    },
    familyName: { fontFamily: fonts.display, fontSize: 38, lineHeight: 42, color: colors.text },
    status: { fontSize: 14, color: colors.textMuted },
    statusOffline: { color: colors.danger },
    searchWrap: {
      minHeight: 48,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      marginHorizontal: 20,
      paddingLeft: 14,
      borderRadius: 6,
      backgroundColor: colors.surfaceMuted,
    },
    searchInput: { flex: 1, minHeight: 48, fontSize: 16, color: colors.text, padding: 0 },
    listContent: { paddingVertical: 8 },
    separator: { height: 1, marginLeft: 96, backgroundColor: colors.border },
    row: { flexDirection: 'row', alignItems: 'center', paddingRight: 8 },
    rowMain: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 16,
      paddingLeft: 20,
      paddingVertical: 14,
    },
    rowPressed: { opacity: 0.5 },
    count: {
      width: 60,
      height: 60,
      borderRadius: 6,
      borderWidth: 2,
      alignItems: 'center',
      justifyContent: 'center',
    },
    countText: {
      fontFamily: fonts.display,
      fontSize: 38,
      lineHeight: 44,
      includeFontPadding: false,
      fontVariant: ['tabular-nums'],
    },
    rowTitle: { fontFamily: fonts.displayMedium, fontSize: 25, lineHeight: 28, color: colors.text },
    rowDetail: { fontSize: 14, color: colors.textMuted, marginTop: 2 },
    presence: {
      alignSelf: 'flex-start',
      marginTop: 6,
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 3,
      backgroundColor: colors.tag,
    },
    presenceText: { fontSize: 14, fontWeight: '600', color: colors.onTag },
    empty: { paddingHorizontal: 20, paddingTop: 40, gap: 6 },
    emptyTitle: { fontFamily: fonts.display, fontSize: 28, color: colors.text },
    emptySub: { fontSize: 16, lineHeight: 23, color: colors.textMuted },
    footer: {
      flexDirection: 'row',
      gap: 8,
      paddingHorizontal: 20,
      paddingTop: 12,
      backgroundColor: colors.bg,
    },
  });
