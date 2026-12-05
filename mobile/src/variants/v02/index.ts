import type { MobileVariantDefinition } from '../types';
import { DomofonScreen } from './DomofonScreen';
import { GuardScreen } from './GuardScreen';

const variant: MobileVariantDefinition = {
  id: 'v02',
  name: 'v02 — Neo-Brutalism Concrete',
  description: 'Beton, czarne ramki 3 px, twarde cienie i żółty akcent. Domofon i Strażnik w wersji mobile.',
  tokens: {
    bgApp: '#f4f1ea',
    surface: '#fffdf7',
    surfaceTint: '#e9e4d8',
    border: '#111111',
    borderStrong: '#111111',
    ink: '#111111',
    inkMuted: '#4f4b42',
    inkSubtle: '#6b665b',
    accent: '#b83400',
    accentStrong: '#8f2a00',
    accentSoft: '#ffe1d6',
    urgent: '#c42408',
    urgentSoft: '#ffe0da',
    soon: '#7d4e00',
    soonSoft: '#fff3bf',
    fresh: '#0a6b36',
    freshSoft: '#d9f7e5',
    dark: false,
    radiusSm: 0,
    radiusMd: 0,
    radiusLg: 0,
  },
  DomofonScreen,
  GuardScreen,
};

export default variant;
