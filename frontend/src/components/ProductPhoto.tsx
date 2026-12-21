import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
  type ImageStyle,
  type StyleProp,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { loadPhoto } from '../photos';
import { fonts, useTheme } from '../theme';
import { IconButton } from './ui';

interface PhotoProps {
  photoId: string;
  style: StyleProp<ImageStyle>;
  resizeMode?: 'cover' | 'contain';
  onLoad?: () => void;
  onError?: () => void;
}

export function ProductPhoto({ photoId, style, resizeMode = 'cover', onLoad, onError }: PhotoProps) {
  const [uri, setUri] = useState('');
  const failed = useRef(onError);
  failed.current = onError;

  useEffect(() => {
    let active = true;
    setUri('');
    loadPhoto(photoId)
      .then((next) => active && setUri(next))
      .catch(() => active && failed.current?.());
    return () => {
      active = false;
    };
  }, [photoId]);

  if (!uri) return <View style={style} />;
  return (
    <Image
      source={{ uri }}
      style={style}
      resizeMode={resizeMode}
      onLoad={onLoad}
      onError={onError}
    />
  );
}

interface ViewerProps {
  visible: boolean;
  photoId?: string;
  title: string;
  detail: string;
  onClose: () => void;
  onReplace: () => void;
  onRemove: () => void;
}

export function PhotoViewer({
  visible,
  photoId,
  title,
  detail,
  onClose,
  onReplace,
  onRemove,
}: ViewerProps) {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');

  useEffect(() => setStatus('loading'), [photoId, visible]);

  return (
    <Modal
      visible={visible}
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
    >
      <View style={styles.root}>
        <View style={[styles.top, { paddingTop: Math.max(insets.top, 16) }]}>
          <View style={styles.flex}>
            <Text style={styles.title} numberOfLines={2} accessibilityRole="header">
              {title}
            </Text>
            {detail !== '' && <Text style={styles.detail}>{detail}</Text>}
          </View>
          <IconButton icon="close" label="Fermer" size={26} color="#FFFFFF" onPress={onClose} />
        </View>
        <View style={styles.flex}>
          {photoId && status !== 'failed' && (
            <ProductPhoto
              key={photoId}
              photoId={photoId}
              style={StyleSheet.absoluteFill}
              resizeMode="contain"
              onLoad={() => setStatus('ready')}
              onError={() => setStatus('failed')}
            />
          )}
          {status !== 'ready' && (
            <View style={styles.center} pointerEvents="none">
              {status === 'loading' ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.detail}>La photo n’a pas pu être chargée.</Text>
              )}
            </View>
          )}
        </View>
        <View style={[styles.bottom, { paddingBottom: Math.max(insets.bottom, 16) }]}>
          <Pressable
            style={({ pressed }) => [styles.action, pressed && styles.pressed]}
            accessibilityRole="button"
            onPress={onRemove}
          >
            <Ionicons name="trash-outline" size={20} color="#FFFFFF" />
            <Text style={styles.actionText}>Retirer</Text>
          </Pressable>
          <Pressable
            style={({ pressed }) => [
              styles.action,
              styles.flex,
              { backgroundColor: colors.tag },
              pressed && styles.pressed,
            ]}
            accessibilityRole="button"
            onPress={onReplace}
          >
            <Text style={[styles.actionText, { color: colors.onTag }]}>Changer la photo</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  root: { flex: 1, backgroundColor: '#000000' },
  top: { flexDirection: 'row', alignItems: 'center', paddingLeft: 20, paddingRight: 10, paddingBottom: 12 },
  title: { fontFamily: fonts.display, fontSize: 30, lineHeight: 33, color: '#FFFFFF' },
  detail: { fontSize: 16, lineHeight: 22, color: '#FFFFFF' },
  center: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  bottom: { flexDirection: 'row', gap: 10, paddingHorizontal: 16, paddingTop: 12 },
  action: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 16,
    borderRadius: 6,
  },
  actionText: { fontSize: 17, fontWeight: '600', color: '#FFFFFF' },
  pressed: { opacity: 0.5 },
});
