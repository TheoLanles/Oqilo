import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, Vibration, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, isNetworkError } from '../api';
import { useTheme } from '../theme';
import type { ScannedProduct } from '../types';
import { suggestCategory } from '../utils/categorize';
import { CameraScanner } from './CameraScanner';
import { Button, Field } from './ui';

interface Props {
  visible: boolean;
  onClose: () => void;
  familyId: string;
  /** Ajoute le produit et renvoie la phrase à afficher. */
  onAdd: (product: { name: string; category: string; barcode: string }) => Promise<string>;
  confirmLabel?: string;
  /** Réglages affichés au-dessus du résultat. */
  controls?: React.ReactNode;
}

/** Un paquet laissé devant la caméra n'est compté qu'une fois. */
const SAME_CODE_MS = 2500;

export function ProductScannerModal({
  visible,
  onClose,
  familyId,
  onAdd,
  confirmLabel = 'Ajouter à la liste',
  controls,
}: Props) {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const [searching, setSearching] = useState(false);
  /** Produit scanné pour la première fois : la famille confirme ou choisit son nom. */
  const [pending, setPending] = useState<ScannedProduct | null>(null);
  const [name, setName] = useState('');
  const [message, setMessage] = useState('');
  const last = useRef({ code: '', at: 0 });
  const busy = useRef(false);
  // Change à chaque ouverture ou fermeture : une réponse tardive est alors ignorée.
  const session = useRef(0);

  useEffect(() => {
    session.current += 1;
    last.current = { code: '', at: 0 };
    busy.current = false;
    setSearching(false);
    setPending(null);
    setName('');
    setMessage('');
  }, [visible]);

  const handleScan = async (code: string) => {
    if (!/^\d{8,14}$/.test(code)) return;
    const now = Date.now();
    const repeated = last.current.code === code && now - last.current.at < SAME_CODE_MS;
    if (repeated || !busy.current) last.current = { code, at: now };
    if (repeated || busy.current) return;

    busy.current = true;
    const current = session.current;
    Vibration.vibrate(60);
    setMessage('');
    setSearching(true);

    let product: ScannedProduct;
    try {
      product = await api.getBarcode(familyId, code);
    } catch (err) {
      const source = isNetworkError(err) ? 'offline' : 'unavailable';
      product = { code, name: '', category: '', detail: '', source };
    }
    if (session.current !== current) return;
    setSearching(false);

    if (product.source === 'family') {
      const text = await onAdd({ name: product.name, category: product.category, barcode: code });
      if (session.current !== current) return;
      setMessage(text);
      busy.current = false;
      last.current.at = Date.now();
      return;
    }
    setName(product.name);
    setPending(product);
  };

  const resume = (text: string) => {
    setPending(null);
    setName('');
    setMessage(text);
    busy.current = false;
    last.current.at = Date.now();
  };

  const handleConfirm = async () => {
    const chosen = name.trim();
    if (!pending || !chosen) return;
    const { code, category } = pending;
    const current = session.current;
    setPending(null);
    const text = await onAdd({
      name: chosen,
      category: category || suggestCategory(chosen) || 'Autre',
      barcode: code,
    });
    if (session.current === current) resume(text);
  };

  const hint = pending && {
    catalog: pending.detail,
    family: '',
    unknown: 'Produit introuvable. Donnez-lui un nom, il sera reconnu la prochaine fois.',
    unavailable: 'La base de produits ne répond pas. Donnez un nom à ce produit.',
    offline: 'Pas de connexion. Donnez un nom à ce produit, il sera envoyé plus tard.',
  }[pending.source];

  return (
    <CameraScanner
      visible={visible}
      onClose={onClose}
      title="Scannez un paquet"
      reason="Elle sert à lire le code-barres de vos produits et le QR code de votre famille."
      types={['ean13', 'ean8', 'upc_a']}
      frame={{ width: 290, height: 170 }}
      onScan={handleScan}
      flash
    >
      <View
        style={[
          styles.panel,
          { backgroundColor: colors.surface, paddingBottom: Math.max(insets.bottom, 16) },
        ]}
        accessibilityLiveRegion="polite"
      >
        {controls}
        {pending ? (
          <>
            <Field
              label="Nom du produit"
              placeholder="Yaourts nature"
              value={name}
              onChangeText={setName}
              onSubmitEditing={handleConfirm}
              returnKeyType="done"
              autoFocus={!pending.name}
            />
            {hint ? <Text style={[styles.hint, { color: colors.textMuted }]}>{hint}</Text> : null}
            <View style={styles.actions}>
              <Button variant="text" label="Ignorer" onPress={() => resume('')} />
              <Button
                style={styles.flex}
                label={confirmLabel}
                onPress={handleConfirm}
                disabled={!name.trim()}
              />
            </View>
            {pending.source === 'catalog' && (
              <Text style={[styles.credit, { color: colors.textMuted }]}>
                Produit trouvé sur Open Food Facts
              </Text>
            )}
          </>
        ) : (
          <View style={styles.status}>
            {searching && <ActivityIndicator color={colors.primary} />}
            <Text style={[styles.statusText, { color: colors.text }]}>
              {searching ? 'Recherche du produit' : message || 'Placez le code-barres dans le cadre.'}
            </Text>
          </View>
        )}
      </View>
    </CameraScanner>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  panel: { paddingHorizontal: 20, paddingTop: 16, gap: 12 },
  hint: { fontSize: 15, lineHeight: 21 },
  actions: { flexDirection: 'row', gap: 8 },
  credit: { fontSize: 13 },
  status: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 12 },
  statusText: { flex: 1, fontSize: 16 },
});
