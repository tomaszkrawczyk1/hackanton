import type React from 'react';
import { COLORS, RADIUS } from '../theme';

export interface MobileThemeTokens {
  bgApp: string;
  surface: string;
  surfaceTint: string;
  border: string;
  borderStrong: string;
  ink: string;
  inkMuted: string;
  inkSubtle: string;
  accent: string;
  accentStrong: string;
  accentSoft: string;
  urgent: string;
  urgentSoft: string;
  soon: string;
  soonSoft: string;
  fresh: string;
  freshSoft: string;
  dark?: boolean;
  radiusSm: number;
  radiusMd: number;
  radiusLg: number;
}

export const DEFAULT_MOBILE_TOKENS: MobileThemeTokens = {
  ...COLORS,
  dark: false,
  radiusSm: RADIUS.sm,
  radiusMd: RADIUS.md,
  radiusLg: RADIUS.lg,
};

export interface MobileVariantDefinition {
  id: string;
  name: string;
  description?: string;
  tokens: MobileThemeTokens;
  DomofonScreen?: React.ComponentType;
  GuardScreen?: React.ComponentType;
  ChatScreen?: React.ComponentType;
  CalendarScreen?: React.ComponentType;
}
