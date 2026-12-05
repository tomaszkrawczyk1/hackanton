import type { WebVariantDefinition } from './types';

type VariantModule = { default?: WebVariantDefinition; variant?: WebVariantDefinition };

const modules = import.meta.glob<VariantModule>('./v*/index.{ts,tsx}', { eager: true });

export const WEB_VARIANTS: Record<string, WebVariantDefinition> = {};

for (const mod of Object.values(modules)) {
  const def = mod.default ?? mod.variant;
  if (def?.id) {
    WEB_VARIANTS[def.id.toLowerCase()] = def;
  }
}

export function normalizeVariantId(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned || cleaned === 'classic') return 'classic';
  if (cleaned === 'default') return 'v02';
  if (/^\d{1,2}$/.test(cleaned)) {
    return `v${cleaned.padStart(2, '0')}`;
  }
  if (/^v\d{1,2}$/.test(cleaned)) {
    return `v${cleaned.slice(1).padStart(2, '0')}`;
  }
  return cleaned;
}

export function resolveWebVariant(): WebVariantDefinition | null {
  let raw: string | null = null;
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    raw = params.get('v') ?? params.get('variant');
  }
  if (!raw && typeof import.meta !== 'undefined' && import.meta.env) {
    raw = (import.meta.env.VITE_UI_VARIANT as string | undefined) ?? null;
  }
  const id = normalizeVariantId(raw);
  if (id === 'classic') return null;
  if (!id) return WEB_VARIANTS['v02'] ?? null;
  return WEB_VARIANTS[id] ?? WEB_VARIANTS['v02'] ?? null;
}
