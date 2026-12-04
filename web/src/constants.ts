import type { Category } from './types';

export const STORAGE_PREFIX = 'domownik_v1_';

export function storageGet(key: string): string | null {
  try {
    return window.localStorage.getItem(STORAGE_PREFIX + key);
  } catch {
    return null;
  }
}

export function storageSet(key: string, value: string): void {
  try {
    window.localStorage.setItem(STORAGE_PREFIX + key, value);
  } catch {
    // ignore storage quota / private mode
  }
}

export const CATEGORIES: { id: Category; label: string; fillColor: string; strokeColor: string }[] = [
  { id: 'nabial', label: 'Nabiał', fillColor: '#DCEEFB', strokeColor: '#5B9BC8' },
  { id: 'uht', label: 'UHT', fillColor: '#E5F2FA', strokeColor: '#4E8FB9' },
  { id: 'sery', label: 'Sery', fillColor: '#FDE8A8', strokeColor: '#C5901E' },
  { id: 'jajka', label: 'Jajka', fillColor: '#F5E4C8', strokeColor: '#B58950' },
  { id: 'mieso', label: 'Mięso', fillColor: '#F6C8C4', strokeColor: '#C2554B' },
  { id: 'ryby', label: 'Ryby', fillColor: '#C7E7EF', strokeColor: '#3B89A0' },
  { id: 'wedliny', label: 'Wędliny', fillColor: '#F4CFC5', strokeColor: '#B96451' },
  { id: 'warzywa', label: 'Warzywa', fillColor: '#CBEBD4', strokeColor: '#2F8F5B' },
  { id: 'owoce', label: 'Owoce', fillColor: '#FBD5BA', strokeColor: '#CE6D33' },
  { id: 'pieczywo', label: 'Pieczywo', fillColor: '#EED6B2', strokeColor: '#A97535' },
  { id: 'mrozonki', label: 'Mrożonki', fillColor: '#CFE8F9', strokeColor: '#3B82B8' },
  { id: 'suche', label: 'Suche', fillColor: '#E9DFC9', strokeColor: '#9A8352' },
  { id: 'napoje', label: 'Napoje', fillColor: '#CBE6F5', strokeColor: '#2E83AE' },
  { id: 'sosy', label: 'Sosy', fillColor: '#F6D1B8', strokeColor: '#C05A2B' },
  { id: 'slodycze', label: 'Słodycze', fillColor: '#EAD5F5', strokeColor: '#8B57B0' },
  { id: 'gotowe', label: 'Gotowe', fillColor: '#D5E9E2', strokeColor: '#34836B' },
  { id: 'chemia', label: 'Chemia', fillColor: '#D6E2ED', strokeColor: '#56748F' },
  { id: 'inne', label: 'Inne', fillColor: '#DFE7EE', strokeColor: '#677E92' },
];

export const CATEGORY_MAP: Record<Category, { label: string; fillColor: string; strokeColor: string }> =
  CATEGORIES.reduce((acc, c) => {
    acc[c.id] = { label: c.label, fillColor: c.fillColor, strokeColor: c.strokeColor };
    return acc;
  }, {} as Record<Category, { label: string; fillColor: string; strokeColor: string }>);

export const ALLERGENS: string[] = [
  'gluten',
  'mleko',
  'jaja',
  'orzechy',
  'orzeszki ziemne',
  'soja',
  'ryby',
  'skorupiaki',
  'seler',
  'gorczyca',
  'sezam',
];

export interface EquipmentOption {
  id: string;
  label: string;
}

export const EQUIPMENT_OPTIONS: EquipmentOption[] = [
  { id: 'kuchenka', label: 'Kuchenka' },
  { id: 'piekarnik', label: 'Piekarnik' },
  { id: 'mikrofala', label: 'Mikrofala' },
  { id: 'airfryer', label: 'Air fryer' },
  { id: 'blender', label: 'Blender' },
  { id: 'toster', label: 'Toster' },
  { id: 'ryzowar', label: 'Ryżowar' },
  { id: 'parowar', label: 'Parowar' },
  { id: 'grill', label: 'Grill elektryczny' },
  { id: 'multicooker', label: 'Multicooker' },
];
