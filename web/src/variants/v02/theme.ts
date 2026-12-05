import { useSyncExternalStore } from 'react';
import { storageGet, storageSet } from '../../constants';

const STORAGE_KEY = 'v02Theme';
const CLASS = 'v02-dark';

let listeners = new Set<() => void>();
let dark = false;
let initialized = false;

function apply(value: boolean) {
  if (typeof document === 'undefined') return;
  document.documentElement.classList.toggle(CLASS, value);
}

function ensureInit() {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;
  dark = storageGet(STORAGE_KEY) === 'dark';
  apply(dark);
}

function emit() {
  for (const listener of listeners) listener();
}

export function setV02Dark(value: boolean) {
  ensureInit();
  dark = value;
  apply(value);
  storageSet(STORAGE_KEY, value ? 'dark' : 'light');
  emit();
}

export function toggleV02Dark() {
  ensureInit();
  setV02Dark(!dark);
}

function subscribe(listener: () => void) {
  ensureInit();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useV02Dark(): boolean {
  ensureInit();
  return useSyncExternalStore(subscribe, () => dark, () => false);
}

if (typeof window !== 'undefined') {
  ensureInit();
}
