import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

const TOKEN_KEY = 'domownik_mobile_token';
const BASE_URL_KEY = 'domownik_mobile_base_url';
const HOME_ZONE_KEY = 'domownik_home_zone_v1';
const GEOFENCE_OPT_IN_KEY = 'domownik_geofence_opt_in';

export interface HomeZone {
  latitude: number;
  longitude: number;
  radius: number;
  updatedAt: number;
}

async function getItem(key: string): Promise<string | null> {
  if (Platform.OS === 'web') {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  }
  return SecureStore.getItemAsync(key);
}

async function setItem(key: string, value: string | null): Promise<void> {
  if (Platform.OS === 'web') {
    try {
      if (value !== null) window.localStorage.setItem(key, value);
      else window.localStorage.removeItem(key);
    } catch {
      // ignore
    }
    return;
  }
  if (value !== null) await SecureStore.setItemAsync(key, value);
  else await SecureStore.deleteItemAsync(key);
}

export function getStoredToken(): Promise<string | null> {
  return getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): Promise<void> {
  return setItem(TOKEN_KEY, token);
}

export function getStoredBaseUrl(): Promise<string | null> {
  return getItem(BASE_URL_KEY);
}

export function setStoredBaseUrl(url: string): Promise<void> {
  return setItem(BASE_URL_KEY, url);
}

export async function getStoredHomeZone(): Promise<HomeZone | null> {
  const raw = await getItem(HOME_ZONE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<HomeZone>;
    if (
      typeof parsed.latitude === 'number' &&
      typeof parsed.longitude === 'number' &&
      typeof parsed.radius === 'number'
    ) {
      return {
        latitude: parsed.latitude,
        longitude: parsed.longitude,
        radius: parsed.radius,
        updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0,
      };
    }
  } catch {
    // ignore corrupt stored zone
  }
  return null;
}

export function setStoredHomeZone(zone: HomeZone | null): Promise<void> {
  return setItem(HOME_ZONE_KEY, zone ? JSON.stringify(zone) : null);
}

export async function getStoredGeofenceOptIn(): Promise<boolean> {
  return (await getItem(GEOFENCE_OPT_IN_KEY)) === '1';
}

export function setStoredGeofenceOptIn(enabled: boolean): Promise<void> {
  return setItem(GEOFENCE_OPT_IN_KEY, enabled ? '1' : '0');
}
