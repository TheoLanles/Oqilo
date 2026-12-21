import React, { createContext, useContext, useMemo } from 'react';
import { useColorScheme } from 'react-native';

export interface ThemeColors {
  bg: string;
  surface: string;
  surfaceMuted: string;
  border: string;
  /** Contour des champs et des cases : plus marqué que `border`. */
  outline: string;
  text: string;
  textMuted: string;
  primary: string;
  onPrimary: string;
  danger: string;
  /** Jaune étiquette : quantités, code d'invitation, marque. */
  tag: string;
  onTag: string;
  backdrop: string;
}

export const lightColors: ThemeColors = {
  bg: '#FFFFFF',
  surface: '#FFFFFF',
  surfaceMuted: '#F3F0F2',
  border: '#E6E0E4',
  outline: '#8F828B',
  text: '#2A1526',
  textMuted: '#6C5D67',
  primary: '#4A1942',
  onPrimary: '#FFFFFF',
  danger: '#B3261E',
  tag: '#FFD84D',
  onTag: '#2A1526',
  backdrop: 'rgba(42,21,38,0.5)',
};

export const darkColors: ThemeColors = {
  bg: '#181216',
  surface: '#221A20',
  surfaceMuted: '#30262D',
  border: '#3A2E36',
  outline: '#85757F',
  text: '#F6F0F4',
  textMuted: '#B3A4AE',
  primary: '#FFD84D',
  onPrimary: '#2A1526',
  danger: '#FF8F85',
  tag: '#FFD84D',
  onTag: '#2A1526',
  backdrop: 'rgba(0,0,0,0.65)',
};

/** Titres, rayons et quantités. Le reste utilise la police du système. */
export const fonts = {
  display: 'BarlowCondensed_700Bold',
  displayMedium: 'BarlowCondensed_600SemiBold',
};

interface ThemeContextValue {
  colors: ThemeColors;
  isDark: boolean;
}

const ThemeContext = createContext<ThemeContextValue>({
  colors: lightColors,
  isDark: false,
});

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const scheme = useColorScheme();
  const isDark = scheme === 'dark';

  const value = useMemo<ThemeContextValue>(
    () => ({
      colors: isDark ? darkColors : lightColors,
      isDark,
    }),
    [isDark],
  );

  return React.createElement(ThemeContext.Provider, { value }, children);
}

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}

/** Couleur de texte lisible sur une couleur choisie par l'utilisateur. */
export function inkOn(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return '#FFFFFF';
  const n = parseInt(m[1], 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  // Seuil où le blanc et l'encre foncée (#2A1526) offrent le même contraste.
  return luminance > 0.2 ? '#2A1526' : '#FFFFFF';
}
