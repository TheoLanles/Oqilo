import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { Platform } from 'react-native';

const API_URL_KEY = 'oqilo_api_url';
const TOKEN_KEY = 'oqilo_token';
const ACTIVE_FAMILY_KEY = 'oqilo_active_family_id';

/** Serveur utilisé par défaut dans l'app installée. Modifiable à l'écran de connexion. */
const PRODUCTION_API_URL = 'https://oqilo.zactvps.duckdns.org';

export function getDefaultApiUrl(): string {
  const configured = process.env.EXPO_PUBLIC_API_URL;
  if (configured) return configured;
  if (!__DEV__) return PRODUCTION_API_URL;
  // In Expo Go on a physical device, hostUri looks like "192.168.1.42:8081"
  const hostUri = Constants.expoConfig?.hostUri;
  if (hostUri) {
    const host = hostUri.split(':')[0];
    if (host && host !== 'localhost' && host !== '127.0.0.1') {
      return `http://${host}:8080`;
    }
  }
  if (Platform.OS === 'android') {
    return 'http://10.0.2.2:8080';
  }
  return 'http://localhost:8080';
}

export async function getApiUrl(): Promise<string> {
  const saved = await AsyncStorage.getItem(API_URL_KEY);
  return (saved || getDefaultApiUrl()).replace(/\/+$/, '');
}

export async function setApiUrl(url: string): Promise<void> {
  const cleaned = url.trim().replace(/\/+$/, '');
  if (!cleaned) {
    await AsyncStorage.removeItem(API_URL_KEY);
    return;
  }
  const full = /^https?:\/\//i.test(cleaned) ? cleaned : `http://${cleaned}`;
  await AsyncStorage.setItem(API_URL_KEY, full);
}

export async function getToken(): Promise<string | null> {
  return AsyncStorage.getItem(TOKEN_KEY);
}

export async function setToken(token: string | null): Promise<void> {
  if (!token) {
    await AsyncStorage.removeItem(TOKEN_KEY);
    return;
  }
  await AsyncStorage.setItem(TOKEN_KEY, token);
}

export async function getSavedFamilyId(): Promise<string | null> {
  return AsyncStorage.getItem(ACTIVE_FAMILY_KEY);
}

export async function setSavedFamilyId(familyId: string | null): Promise<void> {
  if (!familyId) {
    await AsyncStorage.removeItem(ACTIVE_FAMILY_KEY);
    return;
  }
  await AsyncStorage.setItem(ACTIVE_FAMILY_KEY, familyId);
}

export function buildWsUrl(apiUrl: string, token: string, familyId: string): string {
  const base = apiUrl.replace(/^http/i, 'ws');
  return `${base}/ws?token=${encodeURIComponent(token)}&familyId=${encodeURIComponent(familyId)}`;
}
