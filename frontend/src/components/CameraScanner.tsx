import React, { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Modal, StyleSheet, Text, View } from 'react-native';
import { CameraView, useCameraPermissions, type BarcodeType } from 'expo-camera';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { fonts, useTheme } from '../theme';
import { Button, IconButton } from './ui';

interface Props {
  visible: boolean;
  onClose: () => void;
  title: string;
  /** Pourquoi la caméra est demandée. */
  reason: string;
  types: BarcodeType[];
  frame: { width: number; height: number };
  onScan: (data: string) => void;
  /** Propose d'allumer le flash. */
  flash?: boolean;
  /** Affiché en bas, par-dessus l'image. */
  children?: React.ReactNode;
}

export function CameraScanner({
  visible,
  onClose,
  title,
  reason,
  types,
  frame,
  onScan,
  flash = false,
  children,
}: Props) {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const [permission, requestPermission] = useCameraPermissions();
  const [torch, setTorch] = useState(false);

  // Le flash repart toujours éteint.
  useEffect(() => setTorch(false), [visible]);

  return (
    <Modal
      visible={visible}
      animationType="slide"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
    >
      {!permission?.granted ? (
        <View
          style={[
            styles.permission,
            { backgroundColor: colors.bg, paddingBottom: Math.max(insets.bottom, 24) },
          ]}
        >
          <Text style={[styles.permTitle, { color: colors.text }]}>
            Oqilo a besoin de la caméra
          </Text>
          <Text style={[styles.permText, { color: colors.textMuted }]}>{reason}</Text>
          <Button label="Autoriser la caméra" onPress={requestPermission} />
          <Button variant="text" label="Annuler" onPress={onClose} />
        </View>
      ) : (
        <KeyboardAvoidingView behavior="padding" style={styles.camera}>
          <CameraView
            style={StyleSheet.absoluteFill}
            facing="back"
            enableTorch={flash && torch}
            barcodeScannerSettings={{ barcodeTypes: types }}
            onBarcodeScanned={(result) => onScan(result.data || '')}
          />
          <View style={styles.frameWrap} pointerEvents="none">
            <View style={[styles.frame, frame, { borderColor: colors.tag }]} />
          </View>
          <View style={[styles.topBar, { paddingTop: Math.max(insets.top, 16) }]}>
            <Text style={styles.topTitle}>{title}</Text>
            {flash && (
              <IconButton
                icon={torch ? 'flash' : 'flash-outline'}
                label={torch ? 'Éteindre le flash' : 'Allumer le flash'}
                size={26}
                color={torch ? colors.tag : '#FFFFFF'}
                onPress={() => setTorch((on) => !on)}
              />
            )}
            <IconButton icon="close" label="Fermer" size={26} color="#FFFFFF" onPress={onClose} />
          </View>
          <View style={styles.flex} pointerEvents="none" />
          {children}
        </KeyboardAvoidingView>
      )}
    </Modal>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  camera: { flex: 1, backgroundColor: '#000000' },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 20,
    paddingRight: 10,
    paddingBottom: 12,
    backgroundColor: 'rgba(0,0,0,0.6)',
  },
  topTitle: { flex: 1, fontFamily: fonts.display, fontSize: 26, color: '#FFFFFF' },
  frameWrap: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  frame: { borderRadius: 6, borderWidth: 4 },
  permission: { flex: 1, justifyContent: 'flex-end', padding: 24, gap: 14 },
  permTitle: { fontFamily: fonts.display, fontSize: 38, lineHeight: 41 },
  permText: { fontSize: 17, lineHeight: 24, marginBottom: 10 },
});
