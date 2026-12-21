import React, { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Platform,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { useTheme } from '../theme';

/** Le moteur natif garde les animations fluides pendant que l'app charge des données. */
export const NATIVE_DRIVER = Platform.OS !== 'web';
export const EASE_OUT = Easing.out(Easing.cubic);

/** Réglage « réduire les animations » du téléphone. */
export function useReduceMotion(): boolean {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setReduce).catch(() => {});
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduce);
    return () => subscription.remove();
  }, []);
  return reduce;
}

interface PageStackProps {
  open: boolean;
  /** Page du dessous, gardée en place : on la retrouve là où on l'avait laissée. */
  base: React.ReactNode;
  page: React.ReactNode;
  onClosed: () => void;
}

/** La page arrive par la droite et repousse légèrement celle du dessous. */
export function PageStack({ open, base, page, onClosed }: PageStackProps) {
  const { width } = useWindowDimensions();
  const reduceMotion = useReduceMotion();
  const progress = useRef(new Animated.Value(0)).current;
  const closedRef = useRef(onClosed);
  closedRef.current = onClosed;

  useEffect(() => {
    Animated.timing(progress, {
      toValue: open ? 1 : 0,
      duration: reduceMotion ? 0 : open ? 300 : 240,
      easing: EASE_OUT,
      useNativeDriver: NATIVE_DRIVER,
    }).start(({ finished }) => {
      if (finished && !open) closedRef.current();
    });
  }, [open, progress, reduceMotion]);

  return (
    <View style={styles.stack}>
      <Animated.View
        style={[
          styles.fill,
          {
            transform: [
              { translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [0, -width * 0.25] }) },
            ],
          },
        ]}
        pointerEvents={open ? 'none' : 'auto'}
        aria-hidden={open}
        accessibilityElementsHidden={open}
        importantForAccessibility={open ? 'no-hide-descendants' : 'auto'}
      >
        {base}
        <Animated.View
          pointerEvents="none"
          style={[
            styles.fill,
            styles.shade,
            { opacity: progress.interpolate({ inputRange: [0, 1], outputRange: [0, 0.35] }) },
          ]}
        />
      </Animated.View>
      {page && (
        <Animated.View
          style={[
            styles.fill,
            {
              transform: [
                { translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [width, 0] }) },
              ],
            },
          ]}
          pointerEvents={open ? 'auto' : 'none'}
        >
          {page}
        </Animated.View>
      )}
    </View>
  );
}

/** Apparition en fondu, pour un changement d'écran sans notion d'avant ou d'après. */
export function FadeIn({ children }: { children: React.ReactNode }) {
  const opacity = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(opacity, {
      toValue: 1,
      duration: 220,
      easing: EASE_OUT,
      useNativeDriver: NATIVE_DRIVER,
    }).start();
  }, [opacity]);
  return <Animated.View style={[styles.stack, { opacity }]}>{children}</Animated.View>;
}

/**
 * Barre d'actualisation : avance vite puis ralentit tant que le serveur n'a pas répondu,
 * et se remplit à la réponse. Sa place est réservée, la liste ne bouge pas.
 */
export function RefreshBar({ refreshing }: { refreshing: boolean }) {
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const progress = useRef(new Animated.Value(0)).current;
  const opacity = useRef(new Animated.Value(0)).current;
  const started = useRef(false);

  useEffect(() => {
    const to = (value: Animated.Value, toValue: number, duration: number) =>
      Animated.timing(value, { toValue, duration, easing: EASE_OUT, useNativeDriver: NATIVE_DRIVER });
    if (refreshing) {
      started.current = true;
      progress.setValue(0);
      opacity.setValue(1);
      Animated.sequence([to(progress, 0.6, 500), to(progress, 0.92, 7000)]).start();
    } else if (started.current) {
      started.current = false;
      Animated.sequence([to(progress, 1, 280), to(opacity, 0, 200)]).start();
    }
  }, [refreshing, progress, opacity]);

  return (
    <View
      style={styles.track}
      accessibilityRole="progressbar"
      accessibilityLabel="Actualisation"
      accessibilityState={{ busy: refreshing }}
      aria-hidden={!refreshing}
      accessibilityElementsHidden={!refreshing}
      importantForAccessibility={refreshing ? 'yes' : 'no-hide-descendants'}
    >
      <Animated.View
        style={[
          styles.bar,
          {
            backgroundColor: colors.primary,
            opacity,
            transform: [
              { translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [-width, 0] }) },
            ],
          },
        ]}
      />
    </View>
  );
}

/**
 * Masque le rond du système : RefreshBar montre l'actualisation à sa place.
 * Android force l'opacité de sa flèche, une couleur transparente y ressort en noir :
 * le rond est donc placé loin au-dessus de l'écran.
 */
export const hiddenSpinner = {
  refreshing: false,
  tintColor: 'transparent',
  ...(Platform.OS === 'android' && { progressViewOffset: -2000 }),
};

const styles = StyleSheet.create({
  stack: { flex: 1, overflow: 'hidden' },
  fill: { ...StyleSheet.absoluteFill },
  shade: { backgroundColor: '#000000' },
  track: { height: 3, overflow: 'hidden' },
  bar: { height: 3, width: '100%' },
});
