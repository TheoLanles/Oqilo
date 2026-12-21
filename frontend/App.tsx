import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppState,
  BackHandler,
  Image,
  Keyboard,
  Platform,
  StyleSheet,
  View,
} from 'react-native';
import { useFonts } from 'expo-font';
import { BarlowCondensed_600SemiBold } from '@expo-google-fonts/barlow-condensed/600SemiBold';
import { BarlowCondensed_700Bold } from '@expo-google-fonts/barlow-condensed/700Bold';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Alert, DialogHost } from './src/components/dialog';
import { api } from './src/api';
import { cache } from './src/cache';
import {
  buildWsUrl,
  getApiUrl,
  getSavedFamilyId,
  getToken,
  setSavedFamilyId,
  setToken,
} from './src/config';
import {
  clearQueue,
  enqueue,
  flushQueue,
  loadQueue,
  subscribeQueue,
  takeOutcome,
  type OfflineAction,
  type QueuedAction,
} from './src/offlineQueue';
import { FadeIn, PageStack } from './src/components/motion';
import { AuthScreen } from './src/screens/AuthScreen';
import { FamilyModal } from './src/screens/FamilyModal';
import { ListDetailScreen } from './src/screens/ListDetailScreen';
import { ListsScreen } from './src/screens/ListsScreen';
import { PantryScreen } from './src/screens/PantryScreen';
import { inkOn, ThemeProvider, useTheme } from './src/theme';
import type { Family, ItemSuggestion, ShoppingItem, ShoppingList, User, WSEvent } from './src/types';
import { usePantry } from './src/usePantry';
import { applyAction } from './src/utils/applyAction';
import { applyTrip } from './src/utils/trips';

function withPending(
  items: ShoppingItem[],
  listId: string,
  queue: QueuedAction[],
  user: User,
): ShoppingItem[] {
  return queue.reduce((acc, action) => applyAction(acc, listId, action, user), items);
}

function withCounts(list: ShoppingList, before: ShoppingItem[], after: ShoppingItem[]): ShoppingList {
  if (before === after) return list;
  const checked = (items: ShoppingItem[]) => items.filter((i) => i.isChecked).length;
  return {
    ...list,
    totalItems: Math.max(0, list.totalItems + after.length - before.length),
    checkedItems: Math.max(0, list.checkedItems + checked(after) - checked(before)),
  };
}

export default function App() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <AppContent />
        <DialogHost />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

function AppContent() {
  const { colors } = useTheme();
  const [fontsLoaded, fontError] = useFonts({ BarlowCondensed_600SemiBold, BarlowCondensed_700Bold });
  const [booting, setBooting] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [token, setTokenState] = useState<string | null>(null);

  const [families, setFamilies] = useState<Family[]>([]);
  const [activeFamily, setActiveFamily] = useState<Family | null>(null);
  const [categoryOrder, setCategoryOrder] = useState<string[]>([]);
  const [usuals, setUsuals] = useState<ItemSuggestion[]>([]);
  // Dernier état connu du serveur. L'écran y ajoute les actions pas encore envoyées.
  const [savedLists, setSavedLists] = useState<ShoppingList[]>([]);
  const [savedItems, setSavedItems] = useState<Record<string, ShoppingItem[]>>({});
  const [queue, setQueue] = useState<QueuedAction[]>([]);
  const [selectedListId, setSelectedListId] = useState<string | null>(null);

  // La liste reste affichée pendant qu'elle se referme : selectedListId est vidé ensuite.
  const [detailOpen, setDetailOpen] = useState(false);
  /** La page ouverte est le placard, et non une liste. */
  const [pantryShown, setPantryShown] = useState(false);
  const pantry = usePantry(activeFamily?.id ?? null);
  const refreshPantry = pantry.refresh;
  const insets = useSafeAreaInsets();

  const [refreshing, setRefreshing] = useState(false);
  const [familyModalOpen, setFamilyModalOpen] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);
  const [offline, setOffline] = useState(false);

  const userRef = useRef<User | null>(null);
  userRef.current = user;
  const familyIdRef = useRef<string | null>(null);
  const listsRef = useRef<ShoppingList[]>([]);
  const itemsRef = useRef<Record<string, ShoppingItem[]>>({});
  // Une réponse demandée avant un changement plus récent est ignorée.
  const versions = useRef<Record<string, number>>({});
  const bump = (key: string) => (versions.current[key] = (versions.current[key] || 0) + 1);

  const putLists = useCallback((lists: ShoppingList[]) => {
    listsRef.current = lists;
    setSavedLists(lists);
  }, []);

  const putItems = useCallback((items: Record<string, ShoppingItem[]>) => {
    itemsRef.current = items;
    setSavedItems(items);
  }, []);

  const loadLists = useCallback(
    async (familyId: string) => {
      const version = bump('lists');
      const data = await api.listShoppingLists(familyId);
      if (versions.current.lists !== version || familyIdRef.current !== familyId) return;
      const kept = new Set(data.map((l) => l.id));
      const known = itemsRef.current;
      Object.keys(known)
        .filter((id) => !kept.has(id))
        .forEach(cache.removeItems);
      putItems(Object.fromEntries(Object.entries(known).filter(([id]) => kept.has(id))));
      putLists(data);
      cache.setLists(familyId, data);
    },
    [putItems, putLists],
  );

  const loadItems = useCallback(
    async (listId: string) => {
      const familyId = familyIdRef.current;
      const version = bump(listId);
      const data = await api.listItems(listId);
      if (versions.current[listId] !== version || familyIdRef.current !== familyId) return;
      putItems({ ...itemsRef.current, [listId]: data });
      cache.setItems(listId, data);
    },
    [putItems],
  );

  const loadCategoryOrder = useCallback(async (familyId: string) => {
    const { order } = await api.getCategoryOrder(familyId);
    if (familyIdRef.current !== familyId) return;
    setCategoryOrder(order || []);
    cache.setOrder(familyId, order || []);
  }, []);

  const loadUsuals = useCallback(async (familyId: string) => {
    const data = await api.getUsuals(familyId);
    if (familyIdRef.current !== familyId) return;
    setUsuals(data);
    cache.setUsuals(familyId, data);
  }, []);

  /** Recharge la famille et le contenu de toutes ses listes, pour les avoir sans réseau. */
  const refreshFamily = useCallback(
    async (familyId: string) => {
      // Les habituels sont un plus : leur échec ne bloque pas le reste.
      loadUsuals(familyId).catch(() => {});
      refreshPantry().catch(() => {});
      await Promise.all([loadLists(familyId), loadCategoryOrder(familyId)]);
      if (familyIdRef.current !== familyId) return;
      await Promise.all(listsRef.current.map((l) => loadItems(l.id)));
    },
    [loadLists, loadItems, loadCategoryOrder, loadUsuals, refreshPantry],
  );

  /** Affiche une famille avec ce que le téléphone a en mémoire. */
  const openFamily = useCallback(
    async (family: Family | null) => {
      setActiveFamily(family);
      const familyId = family?.id ?? null;
      if (familyIdRef.current === familyId) return;
      familyIdRef.current = familyId;
      setDetailOpen(false);
      setSelectedListId(null);
      setPantryShown(false);
      putLists([]);
      putItems({});
      setCategoryOrder([]);
      setUsuals([]);
      await setSavedFamilyId(familyId);
      if (!familyId) return;

      const [lists, order, savedUsuals] = await Promise.all([
        cache.getLists(familyId),
        cache.getOrder(familyId),
        cache.getUsuals(familyId),
      ]);
      const entries = await Promise.all(
        (lists || []).map(async (l) => [l.id, await cache.getItems(l.id)] as const),
      );
      if (familyIdRef.current !== familyId) return;
      putLists(lists || []);
      putItems(
        Object.fromEntries(entries.filter((e): e is [string, ShoppingItem[]] => e[1] !== null)),
      );
      setCategoryOrder(order || []);
      setUsuals(savedUsuals || []);
    },
    [putItems, putLists],
  );

  const loadFamilies = useCallback(
    async (preferFamily?: Family) => {
      const fams = await api.listFamilies();
      setFamilies(fams);
      cache.setFamilies(fams);
      const savedId = preferFamily?.id ?? (await getSavedFamilyId());
      const chosen = fams.find((f) => f.id === savedId) || fams[0] || null;
      await openFamily(chosen);
      if (chosen) await refreshFamily(chosen.id);
    },
    [openFamily, refreshFamily],
  );

  /** Range une action acceptée par le serveur dans l'état connu. */
  const commit = useCallback(
    (action: QueuedAction, saved?: ShoppingItem) => {
      const actor = userRef.current;
      if (actor && (action.type === 'startTrip' || action.type === 'endTrip')) {
        bump('lists');
        putLists(listsRef.current.map((l) => applyTrip(l, action, actor)));
        return action.listId;
      }
      const listId =
        action.listId ??
        Object.keys(itemsRef.current).find((id) =>
          itemsRef.current[id].some((i) => 'itemId' in action && i.id === action.itemId),
        );
      const before = listId ? itemsRef.current[listId] : undefined;
      if (!listId || !before || !userRef.current) return listId;
      const after = applyAction(before, listId, action, userRef.current, saved);
      bump(listId);
      bump('lists');
      putItems({ ...itemsRef.current, [listId]: after });
      putLists(listsRef.current.map((l) => (l.id === listId ? withCounts(l, before, after) : l)));
      cache.setItems(listId, after);
      if (familyIdRef.current) cache.setLists(familyIdRef.current, listsRef.current);
      return listId;
    },
    [putItems, putLists],
  );

  /** Envoie les actions en attente, puis relit les listes touchées. */
  const sync = useCallback(async () => {
    const touched = new Set<string>();
    await flushQueue((action, saved) => {
      const listId = commit(action, saved);
      if (listId) touched.add(listId);
    });
    const familyId = familyIdRef.current;
    if (touched.size === 0 || !familyId) return;
    Promise.all([loadLists(familyId), ...[...touched].map(loadItems)]).catch(() => {});
  }, [commit, loadLists, loadItems]);

  const mutate = useCallback(
    async (actions: OfflineAction[]) => {
      const ids = enqueue(actions);
      await sync();
      return ids.map(takeOutcome);
    },
    [sync],
  );

  useEffect(() => subscribeQueue(setQueue), []);

  // Au lancement : d'abord les données du téléphone, puis celles du serveur.
  useEffect(() => {
    (async () => {
      try {
        const [savedToken, savedUser] = await Promise.all([getToken(), cache.getUser(), loadQueue()]);
        if (!savedToken) return;
        if (savedUser) {
          const fams = (await cache.getFamilies()) || [];
          const savedId = await getSavedFamilyId();
          setFamilies(fams);
          await openFamily(fams.find((f) => f.id === savedId) || fams[0] || null);
          setUser(savedUser);
          setTokenState(savedToken);
          setBooting(false);
        }
        let me: User;
        try {
          me = await api.me();
        } catch (err) {
          // Seule une session refusée déconnecte, pas une coupure de réseau.
          const status = (err as { status?: number }).status;
          if (status === 401 || status === 404) {
            await setToken(null);
            setUser(null);
            setTokenState(null);
          }
          return;
        }
        cache.setUser(me);
        setUser(me);
        setTokenState(savedToken);
        await loadFamilies();
      } catch {
        // Les données du téléphone restent affichées ; la reconnexion les mettra à jour.
      } finally {
        setBooting(false);
      }
    })();
  }, [loadFamilies, openFamily]);

  // Mises à jour en direct
  useEffect(() => {
    if (!token || !activeFamily) {
      setWsConnected(false);
      return;
    }

    let ws: WebSocket | null = null;
    let closed = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = async () => {
      if (closed) return;
      try {
        const apiUrl = await getApiUrl();
        if (closed) return;
        const url = buildWsUrl(apiUrl, token, activeFamily.id);
        ws = new WebSocket(url);

        ws.onopen = async () => {
          if (closed) return;
          setWsConnected(true);
          // Rattrape ce qui a changé pendant la coupure, dans les deux sens.
          await sync();
          refreshFamily(activeFamily.id).catch(() => {});
        };

        ws.onmessage = (event) => {
          try {
            const payload = JSON.parse(event.data) as WSEvent;
            if (payload.type === 'lists_updated') {
              refreshFamily(activeFamily.id).catch(() => {});
            } else if (payload.type === 'items_updated') {
              loadLists(activeFamily.id).catch(() => {});
              if (payload.listId) loadItems(payload.listId).catch(() => {});
            } else if (payload.type === 'pantry_updated') {
              refreshPantry().catch(() => {});
            } else if (payload.type === 'members_updated') {
              loadFamilies(activeFamily).catch(() => {});
            }
          } catch {
            // ignore malformed event
          }
        };

        ws.onerror = () => {
          if (!closed) setWsConnected(false);
        };

        ws.onclose = () => {
          if (closed) return;
          setWsConnected(false);
          reconnectTimer = setTimeout(connect, 4000);
        };
      } catch {
        setWsConnected(false);
        if (!closed) reconnectTimer = setTimeout(connect, 4000);
      }
    };

    connect();

    return () => {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (ws) ws.close();
      setWsConnected(false);
    };
  }, [token, activeFamily?.id, loadLists, loadItems, loadFamilies, refreshFamily, refreshPantry, sync]);

  // Une reconnexion rapide n'affiche pas « hors ligne ».
  useEffect(() => {
    if (wsConnected) {
      setOffline(false);
      return;
    }
    const timer = setTimeout(() => setOffline(true), 3000);
    return () => clearTimeout(timer);
  }, [wsConnected]);

  // Tant qu'il reste des actions à envoyer, on réessaie, y compris au retour dans l'app.
  const hasPending = queue.length > 0;
  useEffect(() => {
    if (!token || !hasPending) return;
    const timer = setInterval(sync, 10000);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') sync();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [token, hasPending, sync]);

  const lists = useMemo(() => {
    if (!user) return savedLists;
    return savedLists.map((l) => {
      const before = savedItems[l.id];
      const counted = before ? withCounts(l, before, withPending(before, l.id, queue, user)) : l;
      return queue.reduce((acc, action) => applyTrip(acc, action, user), counted);
    });
  }, [savedLists, savedItems, queue, user]);

  const itemsByList = useMemo(() => {
    if (!user) return savedItems;
    return Object.fromEntries(
      savedLists.map((l) => [l.id, withPending(savedItems[l.id] ?? [], l.id, queue, user)]),
    );
  }, [savedLists, savedItems, queue, user]);

  const selectedList = lists.find((l) => l.id === selectedListId) || null;
  const selectedSaved = selectedList ? savedItems[selectedList.id] : undefined;
  const items = useMemo(() => {
    if (!user || !selectedListId) return undefined;
    // Liste jamais chargée : on montre au moins ce qui vient d'y être ajouté.
    const known = selectedSaved ?? (queue.some((a) => a.listId === selectedListId) ? [] : undefined);
    return known && withPending(known, selectedListId, queue, user);
  }, [selectedSaved, selectedListId, queue, user]);

  const handleAuthenticated = async (loggedUser: User, newToken: string) => {
    const previous = await cache.getUser();
    if (previous && previous.id !== loggedUser.id) {
      clearQueue();
      await cache.clear();
    }
    cache.setUser(loggedUser);
    setUser(loggedUser);
    setTokenState(newToken);
    try {
      await loadFamilies();
    } catch {
      // ignore
    }
  };

  const handleUserUpdated = (updated: User) => {
    cache.setUser(updated);
    setUser(updated);
  };

  const logout = async () => {
    clearQueue();
    await Promise.all([setToken(null), cache.clear()]);
    setUser(null);
    setTokenState(null);
    setFamilies([]);
    await openFamily(null);
    setFamilyModalOpen(false);
  };

  const handleLogout = () => {
    if (!hasPending) {
      logout();
      return;
    }
    Alert.alert(
      'Des modifications ne sont pas envoyées',
      'Si vous vous déconnectez maintenant, elles seront perdues.',
      [
        { text: 'Rester connecté', style: 'cancel' },
        { text: 'Se déconnecter', style: 'destructive', onPress: logout },
      ],
    );
  };

  const handleSelectFamily = async (family: Family) => {
    await openFamily(family);
    refreshFamily(family.id).catch(() => {});
  };

  const handleOpenList = (list: ShoppingList) => {
    setPantryShown(false);
    setSelectedListId(list.id);
    setDetailOpen(true);
    loadItems(list.id).catch(() => {});
  };

  const handleOpenPantry = () => {
    setSelectedListId(null);
    setPantryShown(true);
    setDetailOpen(true);
    refreshPantry().catch(() => {});
  };

  const closeList = useCallback(() => {
    Keyboard.dismiss();
    setDetailOpen(false);
    if (familyIdRef.current) loadLists(familyIdRef.current).catch(() => {});
  }, [loadLists]);

  // Bouton ou geste retour d'Android : referme la liste ; sur l'accueil, quitte l'app.
  // Les fenêtres gèrent leur propre retour.
  const onBackRef = useRef<() => boolean>(() => false);
  onBackRef.current = () => {
    if (detailOpen) closeList();
    // Un appui pendant que la liste se referme ne doit pas quitter l'app.
    return detailOpen || selectedListId !== null || pantryShown;
  };
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => onBackRef.current());
    return () => subscription.remove();
  }, []);

  // Liste supprimée par un proche pendant qu'elle est ouverte.
  const listGone = detailOpen && !selectedList && !pantryShown;
  useEffect(() => {
    if (listGone) setDetailOpen(false);
  }, [listGone]);

  const handleRefresh = async () => {
    if (!activeFamily) return;
    setRefreshing(true);
    try {
      await sync();
      await refreshFamily(activeFamily.id);
    } catch {
      // Hors ligne : les données du téléphone restent affichées.
    } finally {
      setRefreshing(false);
    }
  };

  // En cas d'échec de la police, l'app s'affiche avec celle du système.
  if (booting || (!fontsLoaded && !fontError)) {
    return (
      <View style={[styles.center, { backgroundColor: colors.tag }]}>
        <StatusBar style="dark" />
        <Image source={require('./assets/splash-icon.png')} style={styles.logo} accessibilityLabel="Oqilo" />
      </View>
    );
  }

  // Chaque page peint elle-même le fond de la barre d'état.
  const accent = pantryShown ? colors.tag : selectedList?.color || colors.primary;
  const frontColor = !user ? colors.tag : detailOpen ? accent : colors.bg;
  const page = (backgroundColor: string) => [styles.root, { backgroundColor, paddingTop: insets.top }];

  return (
    <View style={[styles.root, { backgroundColor: colors.bg }]}>
      <StatusBar style={inkOn(frontColor) === '#FFFFFF' ? 'light' : 'dark'} />

      {!user ? (
        <FadeIn key="auth">
          <View style={page(colors.tag)}>
            <AuthScreen onAuthenticated={handleAuthenticated} />
          </View>
        </FadeIn>
      ) : !activeFamily ? (
        <FamilyModal
          visible
          mandatory
          onClose={() => {}}
          user={user}
          families={families}
          activeFamily={null}
          onSelectFamily={handleSelectFamily}
          onFamiliesChanged={loadFamilies}
          onUserUpdated={handleUserUpdated}
          onLogout={handleLogout}
          onAccountDeleted={logout}
        />
      ) : (
        <FadeIn key="home">
          <PageStack
            open={detailOpen}
            onClosed={() => {
              setSelectedListId(null);
              setPantryShown(false);
            }}
            base={
              <View style={page(colors.bg)}>
                <ListsScreen
                  user={user}
                  family={activeFamily}
                  lists={lists}
                  refreshing={refreshing && !detailOpen}
                  offline={offline}
                  pendingCount={queue.length}
                  onRefresh={handleRefresh}
                  onOpenList={handleOpenList}
                  onOpenFamily={() => setFamilyModalOpen(true)}
                  onOpenPantry={handleOpenPantry}
                  onListsChanged={() => refreshFamily(activeFamily.id)}
                />
              </View>
            }
            page={
              pantryShown ? (
                <View style={page(accent)}>
                  <PantryScreen
                    familyId={activeFamily.id}
                    pantry={pantry}
                    lists={lists}
                    itemsByList={itemsByList}
                    refreshing={refreshing && detailOpen}
                    offline={offline}
                    onRefresh={handleRefresh}
                    onBack={closeList}
                    onMutate={mutate}
                  />
                </View>
              ) : selectedList && (
                <View style={page(accent)}>
                  <ListDetailScreen
                    key={selectedList.id}
                    familyId={activeFamily.id}
                    userId={user.id}
                    list={selectedList}
                    items={items}
                    categoryOrder={categoryOrder}
                    usuals={usuals}
                    refreshing={refreshing && detailOpen}
                    offline={offline}
                    onRefresh={handleRefresh}
                    onBack={closeList}
                    onMutate={mutate}
                    onCategoryOrderChanged={(order) => {
                      setCategoryOrder(order);
                      cache.setOrder(activeFamily.id, order);
                    }}
                  />
                </View>
              )
            }
          />
          <FamilyModal
            visible={familyModalOpen}
            onClose={() => setFamilyModalOpen(false)}
            user={user}
            families={families}
            activeFamily={activeFamily}
            onSelectFamily={handleSelectFamily}
            onFamiliesChanged={loadFamilies}
            onUserUpdated={handleUserUpdated}
            onLogout={handleLogout}
            onAccountDeleted={logout}
          />
        </FadeIn>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  // Même taille que l'écran de démarrage natif : le passage de l'un à l'autre ne se voit pas.
  logo: { width: 200, height: 200 },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
