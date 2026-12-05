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

export function resolveWebVariant(): WebVariantDefinition | null {
  return WEB_VARIANTS.v02 ?? null;
}
