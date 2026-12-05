import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

const TOKEN_KEY = 'domownik_mobile_token';
const BASE_URL_KEY = 'domownik_mobile_base_url';

export async function getStoredToken(): Promise<string | null> {
  if (Platform.OS === 'web') {
    try {
      return window.localStorage.getItem(TOKEN_KEY);
    } catch {
      return null;
    }
  }
  return SecureStore.getItemAsync(TOKEN_KEY);
}

export async function setStoredToken(token: string | null): Promise<void> {
  if (Platform.OS === 'web') {
    try {
      if (token) window.localStorage.setItem(TOKEN_KEY, token);
      else window.localStorage.removeItem(TOKEN_KEY);
    } catch {
      // ignore
    }
    return;
  }
  if (token) await SecureStore.setItemAsync(TOKEN_KEY, token);
  else await SecureStore.deleteItemAsync(TOKEN_KEY);
}

export async function getStoredBaseUrl(): Promise<string | null> {
  if (Platform.OS === 'web') {
    try {
      return window.localStorage.getItem(BASE_URL_KEY);
    } catch {
      return null;
    }
  }
  return SecureStore.getItemAsync(BASE_URL_KEY);
}

export async function setStoredBaseUrl(url: string): Promise<void> {
  if (Platform.OS === 'web') {
    try {
      window.localStorage.setItem(BASE_URL_KEY, url);
    } catch {
      // ignore
    }
    return;
  }
  await SecureStore.setItemAsync(BASE_URL_KEY, url);
}
