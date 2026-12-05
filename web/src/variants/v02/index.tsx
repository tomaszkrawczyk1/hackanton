import type { WebVariantDefinition } from '../types';
import { GuestView } from './GuestView';
import { GuardView } from './GuardView';
import { ChatView } from './ChatView';
import './styles.css';

const cssVars: Record<string, string> = {
  '--bg-app': '#f4f1ea',
  '--surface': '#fffdf7',
  '--surface-tint': '#e9e4d8',
  '--border': '#111111',
  '--border-strong': '#111111',
  '--ink': '#111111',
  '--ink-muted': '#4f4b42',
  '--ink-subtle': '#6b665b',
  '--accent': '#b83400',
  '--accent-strong': '#8f2a00',
  '--accent-soft': '#ffe1d6',
  '--urgent': '#c42408',
  '--urgent-strong': '#8f1a05',
  '--urgent-soft': '#ffe0da',
  '--urgent-line': '#111111',
  '--soon': '#7d4e00',
  '--soon-strong': '#5c3900',
  '--soon-soft': '#fff3bf',
  '--soon-line': '#111111',
  '--fresh': '#0a6b36',
  '--fresh-strong': '#064d26',
  '--fresh-soft': '#d9f7e5',
  '--neutral-soft': '#e9e4d8',
  '--divider': '#111111',
  '--bg-fridge-top': '#fffdf7',
  '--bg-fridge-bot': '#f4f1ea',
  '--font-sans': "'Archivo', 'Sofia Sans Variable', system-ui, sans-serif",
  '--font-cond': "'Archivo Black', 'Sofia Sans Condensed Variable', 'Sofia Sans Condensed', sans-serif",
  '--radius-sm': '0px',
  '--radius-md': '0px',
  '--radius-lg': '0px',
  '--ease-out': 'cubic-bezier(0.16, 1, 0.3, 1)',
  '--v02-yellow': '#ffe600',
  '--v02-orange': '#ff4d00',
  '--v02-alarm': '#ff2d1a',
  '--v02-shadow': '#111111',
};

const variant: WebVariantDefinition = {
  id: 'v02',
  name: 'v02 — Neo-Brutalism Concrete',
  description: 'Betonowy papier, czarne ramki 3 px, twarde cienie, żółty i pomarańczowy akcent. Panel gościa z pełnym monolitem stanu.',
  dark: false,
  rootClassName: 'variant-v02',
  cssVars,
  DomofonGuestView: GuestView,
  GuardView,
  ChatView,
};

export default variant;
