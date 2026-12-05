import { Platform } from 'react-native';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { api, configureApi, DEFAULT_BASE_URL } from './api';
import {
  getStoredBaseUrl,
  getStoredGeofenceOptIn,
  getStoredToken,
  type HomeZone,
} from './storage';

export const GEOFENCE_TASK = 'domownik-home-geofence';
export const DEFAULT_HOME_RADIUS_M = 80;
export const MAX_CREDIBLE_ACCURACY_M = 100;
export const MAX_FIX_AGE_SEC = 60;

export function haversineMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export interface EvaluatedPosition {
  valid: boolean;
  reason?: string;
  inside: boolean;
  distanceM: number;
  accuracy: number;
  observedAt: number;
}

export function evaluatePositionAgainstZone(
  zone: HomeZone,
  coords: { latitude: number; longitude: number; accuracy?: number | null },
  timestampMs?: number
): EvaluatedPosition {
  const nowSec = Math.floor(Date.now() / 1000);
  const observedAt = timestampMs ? Math.floor(timestampMs / 1000) : nowSec;
  const ageSec = nowSec - observedAt;
  const accuracy = typeof coords.accuracy === 'number' ? coords.accuracy : Infinity;
  const distanceM = haversineMeters(
    coords.latitude,
    coords.longitude,
    zone.latitude,
    zone.longitude
  );

  if (ageSec > MAX_FIX_AGE_SEC) {
    return {
      valid: false,
      reason: `Nieaktualna pozycja GPS (${ageSec} s temu)`,
      inside: false,
      distanceM,
      accuracy,
      observedAt,
    };
  }

  if (!Number.isFinite(accuracy) || accuracy <= 0 || accuracy > MAX_CREDIBLE_ACCURACY_M) {
    return {
      valid: false,
      reason: `Zbyt niska dokładność GPS (±${Number.isFinite(accuracy) ? Math.round(accuracy) : '?'} m > ${MAX_CREDIBLE_ACCURACY_M} m)`,
      inside: false,
      distanceM,
      accuracy,
      observedAt,
    };
  }

  const inside = distanceM <= zone.radius;
  return {
    valid: true,
    inside,
    distanceM,
    accuracy,
    observedAt,
  };
}

if (Platform.OS !== 'web') {
  TaskManager.defineTask<{
    eventType: Location.GeofencingEventType;
    region: Location.LocationRegion;
  }>(GEOFENCE_TASK, async ({ data, error }) => {
    if (error || !data) return;
    const optIn = await getStoredGeofenceOptIn();
    if (!optIn) return;

    const token = await getStoredToken();
    if (!token) return;
    const baseUrl = await getStoredBaseUrl();
    configureApi({ token, baseUrl: baseUrl || DEFAULT_BASE_URL });

    let inside: boolean | null = null;
    if (data.eventType === Location.GeofencingEventType.Enter) inside = true;
    else if (data.eventType === Location.GeofencingEventType.Exit) inside = false;
    if (inside === null) return;

    try {
      await api.postGuardPresence({
        inside,
        observed_at: Math.floor(Date.now() / 1000),
        accuracy: data.region?.radius ?? DEFAULT_HOME_RADIUS_M,
        source: 'gps',
      });
    } catch {
      // ignore transient network errors in background wakeup
    }
  });
}

export async function startNativeGeofencing(zone: HomeZone): Promise<{ ok: boolean; error?: string }> {
  if (Platform.OS === 'web') {
    return { ok: false, error: 'Natywny geofence wymaga iOS/Android; na web działa fallback foreground.' };
  }
  const fg = await Location.requestForegroundPermissionsAsync();
  if (fg.status !== 'granted') {
    return { ok: false, error: 'Brak uprawnień lokalizacji (foreground).' };
  }
  const bg = await Location.requestBackgroundPermissionsAsync();
  if (bg.status !== 'granted') {
    return { ok: false, error: 'Brak uprawnień lokalizacji w tle (background).' };
  }

  await Location.startGeofencingAsync(GEOFENCE_TASK, [
    {
      identifier: 'domownik-home',
      latitude: zone.latitude,
      longitude: zone.longitude,
      radius: zone.radius,
      notifyOnEnter: true,
      notifyOnExit: true,
    },
  ]);
  return { ok: true };
}

export async function stopNativeGeofencing(): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    const started = await Location.hasStartedGeofencingAsync(GEOFENCE_TASK);
    if (started) {
      await Location.stopGeofencingAsync(GEOFENCE_TASK);
    }
  } catch {
    // ignore if task not registered
  }
}
