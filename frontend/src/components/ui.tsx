import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { fonts, inkOn, useTheme, type ThemeColors } from '../theme';
import { EASE_OUT, NATIVE_DRIVER, useReduceMotion } from './motion';

export type IconName = keyof typeof Ionicons.glyphMap;

function useStyles() {
  const { colors } = useTheme();
  return useMemo(() => createStyles(colors), [colors]);
}

interface ButtonProps {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'text' | 'danger';
  icon?: IconName;
  loading?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}

export function Button({
  label,
  onPress,
  variant = 'primary',
  icon,
  loading,
  disabled,
  style,
}: ButtonProps) {
  const { colors } = useTheme();
  const styles = useStyles();
  const ink = {
    primary: colors.onPrimary,
    secondary: colors.text,
    text: colors.text,
    danger: colors.danger,
  }[variant];

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(disabled || loading), busy: Boolean(loading) }}
      onPress={onPress}
      disabled={disabled || loading}
      style={({ pressed }) => [
        styles.button,
        variant === 'primary' && styles.buttonPrimary,
        variant === 'secondary' && styles.buttonSecondary,
        (pressed || disabled) && styles.dimmed,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={ink} />
      ) : (
        <>
          {icon && <Ionicons name={icon} size={20} color={ink} />}
          <Text style={[styles.buttonText, { color: ink }]}>{label}</Text>
        </>
      )}
    </Pressable>
  );
}

interface IconButtonProps {
  icon: IconName;
  /** Lu par les lecteurs d'écran. */
  label: string;
  onPress: () => void;
  color?: string;
  size?: number;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}

export function IconButton({
  icon,
  label,
  onPress,
  color,
  size = 22,
  disabled,
  style,
}: IconButtonProps) {
  const { colors } = useTheme();
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: Boolean(disabled) }}
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [styles.iconButton, (pressed || disabled) && styles.dimmed, style]}
    >
      <Ionicons name={icon} size={size} color={color || colors.text} />
    </Pressable>
  );
}

interface FieldProps extends TextInputProps {
  label?: string;
  containerStyle?: StyleProp<ViewStyle>;
}

export function Field({ label, containerStyle, style, secureTextEntry, ...input }: FieldProps) {
  const { colors } = useTheme();
  const styles = useStyles();
  const [hidden, setHidden] = useState(true);
  return (
    <View style={[styles.field, containerStyle]}>
      {label && <Text style={styles.label}>{label}</Text>}
      <View style={styles.inputWrap}>
        <TextInput
          accessibilityLabel={label || input.placeholder}
          placeholderTextColor={colors.textMuted}
          {...input}
          secureTextEntry={secureTextEntry && hidden}
          style={[styles.input, secureTextEntry && styles.inputWithEye, style]}
        />
        {secureTextEntry && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={hidden ? 'Afficher le mot de passe' : 'Masquer le mot de passe'}
            hitSlop={4}
            onPress={() => setHidden((v) => !v)}
            style={styles.eye}
          >
            <Ionicons name={hidden ? 'eye-outline' : 'eye-off-outline'} size={22} color={colors.textMuted} />
          </Pressable>
        )}
      </View>
    </View>
  );
}

interface ColorPickerProps {
  label: string;
  colors: string[];
  value: string;
  onChange: (color: string) => void;
}

export function ColorPicker({ label, colors: options, value, onChange }: ColorPickerProps) {
  const styles = useStyles();
  // Une couleur enregistrée avec une ancienne palette reste proposée.
  const known = options.some((c) => c.toLowerCase() === value.toLowerCase());
  const all = known ? options : [value, ...options];
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.swatches}>
        {all.map((c, i) => {
          const selected = c.toLowerCase() === value.toLowerCase();
          return (
            <Pressable
              key={c}
              accessibilityRole="radio"
              accessibilityLabel={`Couleur ${i + 1}`}
              accessibilityState={{ checked: selected }}
              onPress={() => onChange(c)}
              style={[styles.swatch, { backgroundColor: c }]}
            >
              {selected && <Ionicons name="checkmark" size={24} color={inkOn(c)} />}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

interface CategoryPickerProps {
  label: string;
  categories: readonly string[];
  value: string;
  onChange: (category: string) => void;
}

export function CategoryPicker({ label, categories, value, onChange }: CategoryPickerProps) {
  const styles = useStyles();
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.categories}>
        {categories.map((cat) => {
          const active = value === cat;
          return (
            <Pressable
              key={cat}
              accessibilityRole="radio"
              accessibilityState={{ checked: active }}
              style={[styles.category, active && styles.categoryActive]}
              onPress={() => onChange(cat)}
            >
              <Text style={[styles.categoryText, active && styles.categoryTextActive]}>{cat}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** Message bref dans la barre du bas, avec un retour en arrière possible. */
export function Notice({ text, onUndo }: { text: string; onUndo?: () => void }) {
  const styles = useStyles();
  return (
    <View style={styles.notice} accessibilityLiveRegion="polite">
      <Text style={styles.noticeText} numberOfLines={2}>
        {text}
      </Text>
      {onUndo && (
        <Pressable
          style={({ pressed }) => [styles.undo, pressed && styles.dimmed]}
          accessibilityRole="button"
          onPress={onUndo}
        >
          <Text style={styles.undoText}>Annuler</Text>
        </Pressable>
      )}
    </View>
  );
}

interface SheetProps {
  visible: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  /** Boutons gardés visibles sous le contenu qui défile. */
  footer?: React.ReactNode;
}

export function Sheet({ visible, onClose, ...content }: SheetProps) {
  const insets = useSafeAreaInsets();
  const styles = useStyles();
  const reduceMotion = useReduceMotion();
  const [mounted, setMounted] = useState(visible);
  const [height, setHeight] = useState(420);
  const progress = useRef(new Animated.Value(0)).current;

  // Le contenu se fige pendant la fermeture, même si l'écran l'a déjà vidé.
  const last = useRef(content);
  if (visible) last.current = content;
  const { title, children, footer } = last.current;

  if (visible && !mounted) setMounted(true);

  useEffect(() => {
    if (!mounted) return;
    Animated.timing(progress, {
      toValue: visible ? 1 : 0,
      duration: reduceMotion ? 0 : visible ? 280 : 200,
      easing: EASE_OUT,
      useNativeDriver: NATIVE_DRIVER,
    }).start(({ finished }) => {
      if (finished && !visible) setMounted(false);
    });
  }, [visible, mounted, progress, reduceMotion]);

  return (
    <Modal
      visible={mounted}
      transparent
      animationType="none"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView behavior="padding" style={styles.sheetRoot}>
        <Animated.View style={[styles.backdrop, { opacity: progress }]}>
          <Pressable
            style={styles.flex}
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="Fermer"
          />
        </Animated.View>
        <Animated.View
          onLayout={(e) => setHeight(e.nativeEvent.layout.height)}
          pointerEvents={visible ? 'auto' : 'none'}
          style={[
            styles.sheet,
            { paddingBottom: Math.max(insets.bottom, 16) },
            {
              transform: [
                { translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [height, 0] }) },
              ],
            },
          ]}
        >
          <View style={styles.sheetHeader}>
            <Text style={styles.sheetTitle} numberOfLines={2} accessibilityRole="header">
              {title}
            </Text>
            <IconButton icon="close" label="Fermer" onPress={onClose} />
          </View>
          <ScrollView
            style={styles.sheetScroll}
            contentContainerStyle={styles.sheetContent}
            keyboardShouldPersistTaps="handled"
          >
            {children}
          </ScrollView>
          {footer && <View style={styles.sheetFooter}>{footer}</View>}
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export interface MenuAction {
  label: string;
  icon: IconName;
  destructive?: boolean;
  onPress: () => void;
}

interface ActionMenuProps {
  visible: boolean;
  onClose: () => void;
  title: string;
  actions: MenuAction[];
}

/** Remplace Alert.alert pour les menus : Android y limite le nombre de boutons à trois. */
export function ActionMenu({ visible, onClose, title, actions }: ActionMenuProps) {
  const { colors } = useTheme();
  const styles = useStyles();
  return (
    <Sheet visible={visible} onClose={onClose} title={title}>
      <View>
        {actions.map((a) => {
          const ink = a.destructive ? colors.danger : colors.text;
          return (
            <Pressable
              key={a.label}
              accessibilityRole="button"
              style={({ pressed }) => [styles.menuRow, pressed && styles.dimmed]}
              onPress={() => {
                onClose();
                // iOS n'ouvre pas une fenêtre tant que la précédente se ferme.
                setTimeout(a.onPress, 260);
              }}
            >
              <Ionicons name={a.icon} size={22} color={ink} />
              <Text style={[styles.menuText, { color: ink }]}>{a.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </Sheet>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    flex: { flex: 1 },
    dimmed: { opacity: 0.45 },
    notice: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 12, paddingLeft: 4 },
    noticeText: { flex: 1, fontSize: 15, color: colors.text },
    undo: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 12 },
    undoText: { fontSize: 15, fontWeight: '700', color: colors.primary },
    categories: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    category: {
      minHeight: 44,
      justifyContent: 'center',
      paddingHorizontal: 14,
      borderRadius: 6,
      backgroundColor: colors.surfaceMuted,
    },
    categoryActive: { backgroundColor: colors.primary },
    categoryText: { fontSize: 15, color: colors.text },
    categoryTextActive: { color: colors.onPrimary, fontWeight: '600' },
    button: {
      minHeight: 50,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      paddingHorizontal: 18,
      borderRadius: 6,
    },
    buttonPrimary: { backgroundColor: colors.primary },
    buttonSecondary: { borderWidth: 1.5, borderColor: colors.outline },
    buttonText: { fontSize: 16, fontWeight: '600' },
    iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
    field: { gap: 6 },
    label: { fontSize: 14, fontWeight: '600', color: colors.text },
    input: {
      minHeight: 50,
      borderWidth: 1.5,
      borderColor: colors.outline,
      borderRadius: 6,
      paddingHorizontal: 14,
      paddingVertical: 12,
      fontSize: 16,
      color: colors.text,
      backgroundColor: colors.surface,
    },
    inputWrap: { justifyContent: 'center' },
    inputWithEye: { paddingRight: 48 },
    eye: { position: 'absolute', right: 0, width: 48, height: 50, alignItems: 'center', justifyContent: 'center' },
    swatches: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    swatch: {
      width: 44,
      height: 44,
      borderRadius: 6,
      alignItems: 'center',
      justifyContent: 'center',
    },
    sheetRoot: { flex: 1, justifyContent: 'flex-end' },
    backdrop: { ...StyleSheet.absoluteFill, backgroundColor: colors.backdrop },
    sheet: {
      maxHeight: '88%',
      width: '100%',
      maxWidth: 640,
      alignSelf: 'center',
      backgroundColor: colors.surface,
      borderTopLeftRadius: 14,
      borderTopRightRadius: 14,
      paddingTop: 12,
    },
    sheetHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingLeft: 20,
      paddingRight: 8,
      paddingBottom: 4,
    },
    sheetTitle: { flex: 1, fontFamily: fonts.display, fontSize: 28, color: colors.text },
    sheetScroll: { flexGrow: 0 },
    sheetContent: { paddingHorizontal: 20, paddingVertical: 8, gap: 18 },
    sheetFooter: { flexDirection: 'row', gap: 10, paddingHorizontal: 20, paddingTop: 12 },
    menuRow: { minHeight: 54, flexDirection: 'row', alignItems: 'center', gap: 16 },
    menuText: { fontSize: 17 },
  });
