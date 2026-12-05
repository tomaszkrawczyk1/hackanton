import { Platform } from 'react-native';
import type { MobileVariantDefinition } from './types';
import v01 from './v01';
import v02 from './v02';
import v03 from './v03';
import v04 from './v04';
import v05 from './v05';
import v06 from './v06';
import v07 from './v07';
import v08 from './v08';
import v09 from './v09';
import v10 from './v10';
import v11 from './v11';
import v12 from './v12';
import v13 from './v13';
import v14 from './v14';
import v15 from './v15';
import v16 from './v16';
import v17 from './v17';
import v18 from './v18';
import v19 from './v19';
import v20 from './v20';

export const MOBILE_VARIANTS: Record<string, MobileVariantDefinition> = {
  v01,
  v02,
  v03,
  v04,
  v05,
  v06,
  v07,
  v08,
  v09,
  v10,
  v11,
  v12,
  v13,
  v14,
  v15,
  v16,
  v17,
  v18,
  v19,
  v20,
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
