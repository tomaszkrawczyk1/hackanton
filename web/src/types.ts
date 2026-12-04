export type Category =
  | 'nabial'
  | 'uht'
  | 'sery'
  | 'jajka'
  | 'mieso'
  | 'ryby'
  | 'wedliny'
  | 'warzywa'
  | 'owoce'
  | 'pieczywo'
  | 'mrozonki'
  | 'suche'
  | 'napoje'
  | 'sosy'
  | 'slodycze'
  | 'gotowe'
  | 'chemia'
  | 'inne';

export interface Me {
  id: number;
  name: string;
  color: string;
  diet: string;
  allergens: string[];
  ics_url: string;
  ics_error: string;
  ics_at: number;
  feed: string;
}

export interface HouseholdUser {
  id: number;
  name: string;
  color: string;
  diet: string;
  allergens: string[];
  demo: number;
  status: 'home' | 'away';
  until: number;
  manual: boolean;
}

export interface Product {
  id: number;
  name: string;
  qty: string;
  category: Category;
  price: number; // grosze
  receipt_id: number | null;
  expiry: string; // YYYY-MM-DD or ''
  estimated: number; // 0 | 1
  opened: string; // YYYY-MM-DD or ''
  left_pct: number; // 0..100
  owner_id: number | null;
  locked: number; // 0 | 1
  effective: string; // YYYY-MM-DD or ''
}

export interface CalendarEvent {
  id: number;
  user_id: number;
  title: string;
  start: number; // unix seconds
  end: number; // unix seconds
  source: 'manual' | 'chat' | 'ics';
}

export interface Meal {
  id: number;
  title: string;
  created: number; // unix seconds
  by_id: number | null;
}

export interface ShoppingItem {
  id: number;
  name: string;
  price: number; // grosze
  reason: string;
  done: number; // 0 | 1
}

export interface Notif {
  id: number;
  title: string;
  body: string;
  created: number; // unix seconds
  read: number; // 0 | 1
}

export interface AppState {
  me: Me;
  invite: string;
  vapid: string;
  today: string; // YYYY-MM-DD
  users: HouseholdUser[];
  products: Product[];
  events: CalendarEvent[];
  meals: Meal[];
  shopping: ShoppingItem[];
  notifs: Notif[];
  equipment: string[];
  budget: number; // grosze
  spent: number; // grosze
  spent_by_category: Record<string, number>;
  wasted: number; // grosze
  wifi: { connected: boolean };
}

export interface ScannedItem {
  name: string;
  qty: string;
  price: number; // zlote (float)
  category: Category;
  skip: boolean;
  expiry: string;
}

export interface ReceiptScanResult {
  store: string;
  date: string;
  total: number; // zlote (float)
  match: boolean;
  items: ScannedItem[];
}

export interface Recipe {
  title: string;
  minutes: number;
  portions: number;
  uses: { id: number; name: string }[];
  missing: string[];
  steps: string[];
  note: string;
}

export interface RecipesResult {
  recipes: Recipe[];
  rejected: number;
}

export type ChatAction =
  | { type: 'event'; title: string; start: string; end: string }
  | { type: 'cancel'; id: number; title: string }
  | { type: 'shopping'; name: string };

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  actions?: ChatAction[];
  appliedActions?: Record<number, 'done' | 'error'>;
}

export interface SuggestedShoppingItem {
  name: string;
  price: number; // grosze
  reason: string;
}

export interface ShoppingSuggestResult {
  items: SuggestedShoppingItem[];
  left: number; // grosze
}

export type TabId = 'fridge' | 'chef' | 'home' | 'shopping' | 'chat';
