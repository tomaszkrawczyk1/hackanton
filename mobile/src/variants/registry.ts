import { Platform } from 'react-native';
import type { MobileVariantDefinition } from './types';
import v02 from './v02';

export const MOBILE_VARIANTS: Record<string, MobileVariantDefinition> = {
  v02,
};

export function normalizeMobileVariantId(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned || cleaned === 'default') return null;
  if (/^\d{1,2}$/.test(cleaned)) {
    return `v${cleaned.padStart(2, '0')}`;
  }
  if (/^v\d{1,2}$/.test(cleaned)) {
    return `v${cleaned.slice(1).padStart(2, '0')}`;
  }
  return cleaned;
}

export function resolveMobileVariant(): MobileVariantDefinition | null {
  let raw: string | null = null;
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    raw = params.get('v') ?? params.get('variant');
  }
  if (!raw) {
    raw = process.env.EXPO_PUBLIC_UI_VARIANT ?? null;
  }
  const id = normalizeMobileVariantId(raw);
  if (!id) return null;
  return MOBILE_VARIANTS[id] ?? null;
}
