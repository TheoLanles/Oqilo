import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { fonts, useTheme, type ThemeColors } from '../theme';
import { EASE_OUT, NATIVE_DRIVER, useReduceMotion } from './motion';

export interface DialogButton {
  text: string;
  style?: 'default' | 'cancel' | 'destructive';
  onPress?: () => void;
}

interface DialogRequest {
  title: string;
  message?: string;
  buttons: DialogButton[];
}

type Listener = (queue: DialogRequest[]) => void;

let queue: DialogRequest[] = [];
let listener: Listener | null = null;

function publish() {
  listener?.(queue);
}

/**
 * Remplace `Alert` de React Native : même signature, mais la boîte est dessinée
 * par l'app (couleurs, polices, thème sombre) au lieu de la fenêtre système.
 */
export const Alert = {
  alert(title: string, message?: string, buttons?: DialogButton[]) {
    queue = [...queue, { title, message, buttons: buttons?.length ? buttons : [{ text: 'OK' }] }];
    publish();
  },
};

/** À monter une seule fois, tout en haut de l'app. */
export function DialogHost() {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const reduceMotion = useReduceMotion();
  const [pending, setPending] = useState<DialogRequest[]>(queue);
  const appear = useRef(new Animated.Value(0)).current;
  const current = pending[0];

  useEffect(() => {
    listener = setPending;
    setPending(queue);
    return () => {
      listener = null;
    };
  }, []);

  useEffect(() => {
    if (!current) return;
    appear.setValue(0);
    Animated.timing(appear, {
      toValue: 1,
      duration: reduceMotion ? 0 : 180,
      easing: EASE_OUT,
      useNativeDriver: NATIVE_DRIVER,
    }).start();
  }, [current, appear, reduceMotion]);

  const close = (button?: DialogButton) => {
    queue = queue.slice(1);
    publish();
    button?.onPress?.();
  };

  if (!current) return null;

  const cancel = current.buttons.find((b) => b.style === 'cancel');
  // Deux boutons ou moins : côte à côte. Au-delà : empilés.
  const stacked = current.buttons.length > 2;

  return (
    <Modal transparent visible animationType="none" statusBarTranslucent onRequestClose={() => close(cancel)}>
      <View style={styles.root}>
        <Pressable
          style={styles.backdrop}
          accessibilityLabel="Fermer"
          onPress={() => close(cancel)}
          disabled={!cancel && current.buttons.length > 1}
        />
        <Animated.View
          accessibilityViewIsModal
          style={[
            styles.card,
            {
              opacity: appear,
              transform: [{ scale: appear.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1] }) }],
            },
          ]}
        >
          <Text style={styles.title} accessibilityRole="header">
            {current.title}
          </Text>
          {!!current.message && <Text style={styles.message}>{current.message}</Text>}
          <View style={[styles.buttons, stacked && styles.buttonsStacked]}>
            {current.buttons.map((b, i) => {
              const primary = b.style !== 'cancel' && b.style !== 'destructive' && i === current.buttons.length - 1;
              const danger = b.style === 'destructive';
              return (
                <Pressable
                  key={`${b.text}-${i}`}
                  accessibilityRole="button"
                  onPress={() => close(b)}
                  style={({ pressed }) => [
                    styles.button,
                    !stacked && styles.buttonInline,
                    primary && styles.buttonPrimary,
                    danger && styles.buttonDanger,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text
                    style={[
                      styles.buttonText,
                      primary && { color: colors.onPrimary },
                      danger && { color: colors.danger },
                    ]}
                  >
                    {b.text}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    root: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
    backdrop: { ...StyleSheet.absoluteFill, backgroundColor: colors.backdrop },
    card: {
      width: '100%',
      maxWidth: 380,
      backgroundColor: colors.surface,
      borderRadius: 14,
      padding: 22,
      gap: 10,
    },
    title: { fontFamily: fonts.display, fontSize: 26, color: colors.text },
    message: { fontSize: 16, lineHeight: 22, color: colors.textMuted },
    buttons: { flexDirection: 'row', gap: 10, marginTop: 12 },
    buttonsStacked: { flexDirection: 'column' },
    button: {
      minHeight: 48,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 14,
      borderRadius: 6,
      borderWidth: 1.5,
      borderColor: colors.outline,
    },
    buttonInline: { flex: 1 },
    buttonPrimary: { backgroundColor: colors.primary, borderColor: colors.primary },
    buttonDanger: { borderColor: colors.danger },
    buttonText: { fontSize: 16, fontWeight: '600', color: colors.text, textAlign: 'center' },
    pressed: { opacity: 0.6 },
  });
