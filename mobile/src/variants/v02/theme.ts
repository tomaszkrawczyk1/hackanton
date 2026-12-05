import { Platform } from 'react-native';

export const C = {
  bg: '#f4f1ea',
  surface: '#fffdf7',
  surfaceTint: '#e9e4d8',
  ink: '#111111',
  inkMuted: '#4f4b42',
  inkSubtle: '#6b665b',
  border: '#111111',
  accent: '#b83400',
  accentStrong: '#8f2a00',
  accentSoft: '#ffe1d6',
  yellow: '#ffe600',
  orange: '#ff4d00',
  alarm: '#ff2d1a',
  urgent: '#c42408',
  urgentSoft: '#ffe0da',
  soon: '#7d4e00',
  soonSoft: '#fff3bf',
  fresh: '#0a6b36',
  freshSoft: '#d9f7e5',
  shadow: '#111111',
} as const;

export const DISPLAY =
  Platform.select({
    ios: 'Arial Black',
    android: 'sans-serif-condensed',
    web: '"Archivo Black", "Arial Black", Arial, sans-serif',
    default: 'sans-serif',
  }) ?? 'sans-serif';

export const MONO =
  Platform.select({
    ios: 'Menlo',
    android: 'monospace',
    web: '"JetBrains Mono", ui-monospace, Menlo, monospace',
    default: 'monospace',
  }) ?? 'monospace';

export const BODY = Platform.select({ ios: 'System', android: 'sans-serif', web: 'Arial, sans-serif', default: 'sans-serif' });

export const HARD = 4;

export const shadow = (size = 4) => ({
  backgroundColor: C.shadow,
  paddingRight: size,
  paddingBottom: size,
});

export const card = {
  borderWidth: 3,
  borderColor: C.border,
  backgroundColor: C.surface,
} as const;

export const displayType = (size: number) => ({
  fontFamily: DISPLAY,
  fontWeight: '900' as const,
  letterSpacing: -0.03 * size,
  textTransform: 'uppercase' as const,
  color: C.ink,
});
