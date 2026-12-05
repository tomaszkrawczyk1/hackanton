import { ApiError } from './api';
import type {
  AppState,
  CalendarEvent,
  Category,
  ChatAction,
  ChatHistoryMessage,
  DomofonVisit,
  GuardCameraConfig,
  GuardIncident,
  GuardLogKind,
  Product,
  ReceiptScanResult,
  RecipesResult,
  ShoppingSuggestResult,
} from './types';

// Dev-only mock API (tree-shaken out of production builds via import.meta.env.DEV && MODE === 'mock').

function addDays(base: Date, days: number): string {
  const d = new Date(base.getTime() + days * 86_400_000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function unixAt(base: Date, dayOffset: number, hour: number, minute = 0): number {
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + dayOffset, hour, minute, 0, 0);
  return Math.floor(d.getTime() / 1000);
}

const now = new Date();
const today = addDays(now, 0);
let nextId = 500;
let loggedIn = true;
const mockVisits = new Map<number, { token: string; visit: DomofonVisit }>();
const mockChatHistories = new Map<string, ChatHistoryMessage[]>();
let mockCameraConfig: GuardCameraConfig = {
  roi: { x: 0.15, y: 0.2, width: 0.7, height: 0.6 },
  enabled: true,
};
const mockIncidents: GuardIncident[] = [
  {
    id: 901,
    status: 'verify',
    opened_at: Math.floor(Date.now() / 1000) - 35,
    deadline: Math.floor(Date.now() / 1000) + 180,
    reason: 'Wykryto ruch w strefie ROI kamery.',
    has_clip: true,
  },
];

let state: AppState = {
  me: {
    id: 1,
    name: 'Tomek',
    color: '#0E7490',
    diet: '',
    allergens: ['orzeszki ziemne'],
    ics_url: '',
    ics_error: '',
    ics_at: 0,
    feed: 'cal/demo-feed-token.ics',
  },
  invite: 'dom42',
  vapid: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U',
  today,
  users: [
    {
      id: 1,
      name: 'Tomek',
      color: '#0E7490',
      diet: '',
      allergens: ['orzeszki ziemne'],
      demo: 0,
      status: 'home',
      until: 0,
      manual: false,
      wifi: true,
    },
    {
      id: 2,
      name: 'Ola',
      color: '#8A4FB0',
      diet: 'wegetariańska',
      allergens: ['orzechy'],
      demo: 1,
      status: 'away',
      until: unixAt(now, 0, 18, 30),
      manual: false,
      wifi: false,
    },
    {
      id: 3,
      name: 'Kuba',
      color: '#2F8F5B',
      diet: '',
      allergens: [],
      demo: 1,
      status: 'home',
      until: 0,
      manual: true,
      wifi: false,
    },
  ],
  products: [
    {
      id: 1,
      name: 'Jogurt naturalny',
      qty: '400 g',
      category: 'nabial',
      price: 399,
      receipt_id: 1,
      expiry: addDays(now, 0),
      estimated: 1,
      opened: addDays(now, -2),
      left_pct: 40,
      owner_id: null,
      locked: 0,
      effective: addDays(now, 0),
    },
    {
      id: 2,
      name: 'Filet z kurczaka',
      qty: '0,64 kg',
      category: 'mieso',
      price: 1490,
      receipt_id: 1,
      expiry: addDays(now, 1),
      estimated: 1,
      opened: '',
      left_pct: 100,
      owner_id: null,
      locked: 0,
      effective: addDays(now, 1),
    },
    {
      id: 3,
      name: 'Szpinak baby',
      qty: '150 g',
      category: 'warzywa',
      price: 549,
      receipt_id: 1,
      expiry: addDays(now, -1),
      estimated: 0,
      opened: addDays(now, -2),
      left_pct: 55,
      owner_id: null,
      locked: 0,
      effective: addDays(now, -1),
    },
    {
      id: 4,
      name: 'Sernik z malinami',
      qty: '1 szt.',
      category: 'gotowe',
      price: 1699,
      receipt_id: 1,
      expiry: addDays(now, 2),
      estimated: 0,
      opened: '',
      left_pct: 80,
      owner_id: 2,
      locked: 1,
      effective: addDays(now, 2),
    },
    {
      id: 5,
      name: 'Pomidory malinowe',
      qty: '0,45 kg',
      category: 'warzywa',
      price: 630,
      receipt_id: 1,
      expiry: addDays(now, 3),
      estimated: 1,
      opened: '',
      left_pct: 70,
      owner_id: null,
      locked: 0,
      effective: addDays(now, 3),
    },
    {
      id: 6,
      name: 'Chleb żytni',
      qty: '500 g',
      category: 'pieczywo',
      price: 520,
      receipt_id: 1,
      expiry: addDays(now, 2),
      estimated: 1,
      opened: addDays(now, -1),
      left_pct: 50,
      owner_id: null,
      locked: 0,
      effective: addDays(now, 2),
    },
    {
      id: 7,
      name: 'Ser gouda w plastrach',
      qty: '150 g',
      category: 'sery',
      price: 649,
      receipt_id: 1,
      expiry: addDays(now, 12),
      estimated: 0,
      opened: addDays(now, -1),
      left_pct: 60,
      owner_id: null,
      locked: 0,
      effective: addDays(now, 4),
    },
    {
      id: 8,
      name: 'Mleko UHT 3,2%',
      qty: '1 l',
      category: 'uht',
      price: 369,
      receipt_id: 1,
      expiry: addDays(now, 45),
      estimated: 0,
      opened: '',
      left_pct: 100,
      owner_id: null,
      locked: 0,
      effective: addDays(now, 45),
    },
    {
      id: 9,
      name: 'Jajka L z wolnego wybiegu',
      qty: '10 szt.',
      category: 'jajka',
      price: 1199,
      receipt_id: 1,
      expiry: addDays(now, 16),
      estimated: 1,
      opened: '',
      left_pct: 70,
      owner_id: null,
      locked: 0,
      effective: addDays(now, 16),
    },
    {
      id: 10,
      name: 'Makaron penne',
      qty: '500 g',
      category: 'suche',
      price: 449,
      receipt_id: 1,
      expiry: addDays(now, 240),
      estimated: 1,
      opened: '',
      left_pct: 100,
      owner_id: null,
      locked: 0,
      effective: addDays(now, 240),
    },
    {
      id: 11,
      name: 'Cola zero',
      qty: '1,5 l',
      category: 'napoje',
      price: 699,
      receipt_id: 1,
      expiry: addDays(now, 90),
      estimated: 0,
      opened: '',
      left_pct: 85,
      owner_id: 3,
      locked: 1,
      effective: addDays(now, 90),
    },
    {
      id: 12,
      name: 'Pesto bazyliowe',
      qty: '190 g',
      category: 'sosy',
      price: 899,
      receipt_id: 1,
      expiry: addDays(now, 20),
      estimated: 0,
      opened: '',
      left_pct: 65,
      owner_id: 1,
      locked: 0,
      effective: addDays(now, 20),
    },
    {
      id: 13,
      name: 'Płyn do naczyń',
      qty: '900 ml',
      category: 'chemia',
      price: 749,
      receipt_id: 1,
      expiry: '',
      estimated: 0,
      opened: '',
      left_pct: 90,
      owner_id: null,
      locked: 0,
      effective: '',
    },
  ],
  events: [
    { id: 10, user_id: 1, title: 'Wykład z sieci', start: unixAt(now, 0, 10, 0), end: unixAt(now, 0, 12, 0), source: 'manual' },
    { id: 11, user_id: 2, title: 'Zajęcia', start: unixAt(now, 0, 13, 0), end: unixAt(now, 0, 18, 30), source: 'ics' },
    { id: 12, user_id: 3, title: 'Praca', start: unixAt(now, 1, 9, 0), end: unixAt(now, 1, 17, 0), source: 'manual' },
    { id: 13, user_id: 1, title: 'Laboratorium', start: unixAt(now, 1, 12, 0), end: unixAt(now, 1, 16, 0), source: 'chat' },
    { id: 14, user_id: 2, title: 'Zajęcia', start: unixAt(now, 2, 10, 0), end: unixAt(now, 2, 15, 0), source: 'ics' },
    { id: 15, user_id: 3, title: 'Siłownia', start: unixAt(now, 3, 18, 0), end: unixAt(now, 3, 20, 0), source: 'manual' },
  ],
  meals: [
    { id: 20, title: 'Makaron z pomidorami i bazylią', created: unixAt(now, 0, 13, 20), by_id: 1 },
  ],
  shopping: [
    { id: 30, name: 'Masło extra 200 g', price: 749, reason: 'skończyło się', done: 0 },
    { id: 31, name: 'Czosnek', price: 299, reason: 'do makaronu', done: 0 },
    { id: 32, name: 'Kawa ziarnista', price: 3499, reason: 'zapas', done: 1 },
  ],
  notifs: [
    {
      id: 40,
      title: 'Jogurt naturalny kończy się dziś',
      body: 'Zostało 40%. Warto dodać do koktajlu albo sosu.',
      created: unixAt(now, 0, 9, 15),
      read: 0,
    },
    {
      id: 41,
      title: 'Tomek ugotował obiad',
      body: 'Makaron z pomidorami i bazylią czeka w lodówce do podgrzania.',
      created: unixAt(now, 0, 13, 25),
      read: 0,
    },
  ],
  equipment: ['kuchenka', 'piekarnik', 'mikrofala', 'blender'],
  budget: 120000,
  spent: 48620,
  spent_by_category: {
    mieso: 11200,
    warzywa: 8940,
    nabial: 7450,
    sery: 6200,
    gotowe: 5490,
    napoje: 4320,
    pieczywo: 2890,
    chemia: 2130,
  },
  wasted: 4700,
  guard: {
    status: 'idle',
    deadline: 0,
    delay: 60,
    devices: [
      { id: 1, name: 'Telefon: Tomek', trusted: 1, connected: 1, user_id: 1 },
      { id: 2, name: 'Telefon: Ola', trusted: 1, connected: 0, user_id: 2 },
      { id: 3, name: 'Telefon: Kuba', trusted: 1, connected: 0, user_id: 3 },
      { id: 4, name: 'Pani Ania (sprzątanie)', trusted: 0, connected: 0, user_id: null },
    ],
    log: [],
  },
};

function guardLog(kind: GuardLogKind, text: string, deviceId: number | null = null, userId: number | null = null) {
  state.guard.log.unshift({
    id: nextId++,
    kind,
    text,
    created: Math.floor(Date.now() / 1000),
    device_id: deviceId,
    user_id: userId,
  });
  state.guard.log = state.guard.log.slice(0, 30);
}

function guardNotify(title: string, body: string) {
  state.notifs.unshift({ id: nextId++, title, body, created: Math.floor(Date.now() / 1000), read: 0 });
}

// The real server fires the alarm in the background; the mock checks the deadline on each request.
function guardExpire() {
  const g = state.guard;
  if (g.status === 'counting' && Date.now() / 1000 >= g.deadline) {
    g.status = 'alarm';
    guardLog('alarm', 'Alarm: nikt z domowników ani znany gość nie połączył się z Wi-Fi.');
    guardNotify('Alarm w domu', 'Ktoś wszedł, a nikt z domowników nie wrócił. Sprawdź Strażnika.');
  }
}

function mockGuard(path: string, method: string, json: unknown): unknown {
  const g = state.guard;
  if (path === 'api/guard' && method === 'PATCH') {
    const delay = (json as { delay?: number }).delay;
    if (typeof delay !== 'number' || !Number.isInteger(delay) || delay < 10 || delay > 60) {
      throw new ApiError(400, 'Czas odliczania musi mieć od 10 do 60 sekund.');
    }
    g.delay = delay;
    return { ok: true };
  }
  if (path === 'api/guard/door' && method === 'POST') {
    if (g.devices.some((d) => d.trusted && d.connected)) {
      guardLog('door', 'Drzwi otwarte, ktoś z domowników jest w domu.');
    } else if (g.status !== 'idle') {
      guardLog('door', 'Drzwi otwarte ponownie.');
    } else {
      g.status = 'counting';
      g.deadline = Math.floor(Date.now() / 1000) + g.delay;
      guardLog('countdown', `Wejście, nikogo z domowników nie ma. Odliczanie ${g.delay} s.`);
    }
    return { ok: true };
  }
  if (path === 'api/guard/wifi' && method === 'POST') {
    const body = json as { id: number; connected: boolean };
    const d = g.devices.find((x) => x.id === body.id);
    if (!d) throw new ApiError(404, 'Nie ma takiego urządzenia.');
    const connected = body.connected ? 1 : 0;
    if (d.connected === connected) return { ok: true };
    d.connected = connected;
    // Like the server: a trusted phone in Wi-Fi means home, unless set by hand; leaving changes nothing.
    const owner = state.users.find((u) => u.id === d.user_id);
    if (owner) {
      owner.wifi = connected === 1;
      if (connected && !owner.manual) {
        owner.status = 'home';
        owner.until = 0;
      }
    }
    if (!connected) {
      guardLog('wifi', `${d.name} rozłącza się z Wi-Fi.`, d.id);
    } else if (g.status !== 'counting') {
      guardLog('wifi', `${d.name} łączy się z Wi-Fi.`, d.id);
    } else {
      g.status = 'idle';
      g.deadline = 0;
      if (d.trusted) {
        guardLog('ok', `${d.name} w domu. Odliczanie przerwane.`, d.id, d.user_id);
      } else {
        guardLog('guest', `Gość: ${d.name}. Odliczanie przerwane, bez alarmu.`, d.id);
        guardNotify('Gość w domu', `Do domu wszedł gość: ${d.name}.`);
      }
    }
    return { ok: true };
  }
  if (path === 'api/guard/devices' && method === 'POST') {
    const name = ((json as { name?: string }).name ?? '').trim().slice(0, 40);
    if (name.length < 2) throw new ApiError(400, 'Nazwa urządzenia powinna mieć od 2 do 40 znaków.');
    const id = nextId++;
    g.devices.push({ id, name, trusted: 0, connected: 0, user_id: null });
    guardLog('device', `Nowe urządzenie gościa: ${name}.`, id, state.me.id);
    return { ok: true };
  }
  if (path.startsWith('api/guard/devices/') && method === 'DELETE') {
    const id = Number(path.split('/')[3]);
    const d = g.devices.find((x) => x.id === id && !x.trusted);
    if (!d) throw new ApiError(404, 'Nie ma takiego urządzenia gościa.');
    g.devices = g.devices.filter((x) => x !== d);
    guardLog('device', `Usunięto urządzenie gościa: ${d.name}.`, null, state.me.id);
    return { ok: true };
  }
  if (path === 'api/guard/dismiss' && method === 'POST') {
    if (g.status !== 'alarm') throw new ApiError(409, 'Alarm nie jest włączony.');
    g.status = 'idle';
    g.deadline = 0;
    guardLog('dismiss', `Alarm wyłączony przez: ${state.me.name}.`, null, state.me.id);
    return { ok: true };
  }
  if (path === 'api/guard/reset' && method === 'POST') {
    g.status = 'idle';
    g.deadline = 0;
    g.devices.forEach((d) => (d.connected = 0));
    state.users.forEach((u) => (u.wifi = false));
    g.log = [];
    guardLog('reset', `Symulacja wyzerowana przez: ${state.me.name}.`, null, state.me.id);
    return { ok: true };
  }
  return undefined;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export async function mockRequest<T>(
  path: string,
  options: { method?: string; json?: unknown; body?: BodyInit }
): Promise<T> {
  const method = options.method ?? 'GET';
  await sleep(160);

  if (path === 'api/login' && method === 'POST') {
    loggedIn = true;
    return { ok: true } as T;
  }
  if (path === 'api/join' && method === 'POST') {
    const body = options.json as { name?: string; code?: string };
    if (body.code?.trim().toLowerCase() !== state.invite) {
      throw new ApiError(403, 'Zły kod domu. Poproś domownika o aktualny.');
    }
    loggedIn = true;
    return { ok: true } as T;
  }
  if (path === 'api/logout' && method === 'POST') {
    loggedIn = false;
    return { ok: true } as T;
  }

  if (!loggedIn) {
    throw new ApiError(401, 'Zaloguj się.');
  }

  guardExpire();
  if (path.startsWith('api/guard')) {
    const res = mockGuard(path, method, options.json);
    if (res !== undefined) return res as T;
  }

  if (path === 'api/state' && method === 'GET') {
    return structuredClone(state) as T;
  }

  if (path === 'api/me' && method === 'PATCH') {
    const p = options.json as { diet?: string; allergens?: string[]; ics_url?: string; presence?: '' | 'home' | 'away' };
    if (p.diet !== undefined) state.me.diet = p.diet;
    if (p.allergens !== undefined) state.me.allergens = p.allergens;
    if (p.ics_url !== undefined) {
      state.me.ics_url = p.ics_url;
      state.me.ics_error = '';
      state.me.ics_at = p.ics_url ? Math.floor(Date.now() / 1000) : 0;
    }
    const meUser = state.users.find((u) => u.id === state.me.id);
    if (meUser) {
      if (p.diet !== undefined) meUser.diet = p.diet;
      if (p.allergens !== undefined) meUser.allergens = p.allergens;
      if (p.presence !== undefined) {
        if (p.presence === '') {
          meUser.manual = false;
          meUser.status = 'home';
        } else {
          meUser.manual = true;
          meUser.status = p.presence;
        }
      }
    }
    return { ok: true } as T;
  }

  if (path === 'api/me/ics' && method === 'POST') {
    return { ok: true, count: 4 } as T;
  }

  if (path === 'api/receipt/scan' && method === 'POST') {
    await sleep(900);
    const res: ReceiptScanResult = {
      store: 'Biedronka',
      date: today,
      total: 31.46,
      match: true,
      items: [
        { name: 'Kefir naturalny 400 g', qty: '400 g', price: 3.49, category: 'nabial', skip: false, expiry: addDays(now, 7) },
        { name: 'Tofu wędzone', qty: '180 g', price: 5.99, category: 'warzywa', skip: false, expiry: addDays(now, 14) },
        { name: 'Rukola', qty: '100 g', price: 4.99, category: 'warzywa', skip: false, expiry: addDays(now, 3) },
        { name: 'Torba reklamówka', qty: '1 szt.', price: 0.99, category: 'inne', skip: true, expiry: '' },
        { name: 'Ser mozzarella kulka', qty: '125 g', price: 4.99, category: 'sery', skip: false, expiry: addDays(now, 9) },
        { name: 'Passata pomidorowa', qty: '700 g', price: 6.49, category: 'sosy', skip: false, expiry: addDays(now, 180) },
        { name: 'Banany', qty: '0,75 kg', price: 4.52, category: 'owoce', skip: false, expiry: addDays(now, 4) },
      ],
    };
    return res as T;
  }

  if (path === 'api/receipt' && method === 'POST') {
    const body = options.json as {
      items: {
        name: string;
        qty: string;
        price: number;
        category: Category;
        expiry: string;
        estimated: boolean;
        owner_id: number | null;
        locked: boolean;
      }[];
    };
    for (const item of body.items) {
      const priceGrosze = Math.round(item.price * 100);
      state.products.push({
        id: nextId++,
        name: item.name,
        qty: item.qty,
        category: item.category,
        price: priceGrosze,
        receipt_id: 99,
        expiry: item.expiry,
        estimated: item.estimated ? 1 : 0,
        opened: '',
        left_pct: 100,
        owner_id: item.owner_id,
        locked: item.locked && item.owner_id ? 1 : 0,
        effective: item.expiry,
      });
      state.spent += priceGrosze;
      state.spent_by_category[item.category] = (state.spent_by_category[item.category] ?? 0) + priceGrosze;
    }
    return { ok: true } as T;
  }

  if (path === 'api/products' && method === 'POST') {
    const p = options.json as {
      name: string;
      qty?: string;
      category?: Category;
      expiry?: string;
      owner_id?: number | null;
      locked?: boolean;
    };
    const cat: Category = p.category || 'inne';
    const exp = p.expiry || (cat === 'chemia' ? '' : addDays(now, 7));
    const prod: Product = {
      id: nextId++,
      name: p.name,
      qty: p.qty ?? '',
      category: cat,
      price: 0,
      receipt_id: null,
      expiry: exp,
      estimated: p.expiry ? 0 : 1,
      opened: '',
      left_pct: 100,
      owner_id: p.owner_id ?? null,
      locked: p.locked && p.owner_id ? 1 : 0,
      effective: exp,
    };
    state.products.push(prod);
    return { ok: true } as T;
  }

  if (path.startsWith('api/products/')) {
    const id = Number(path.split('/')[2]);
    const idx = state.products.findIndex((x) => x.id === id);
    if (idx === -1) throw new ApiError(404, 'Tego produktu już nie ma.');
    const prod = state.products[idx];
    if (prod.locked && prod.owner_id && prod.owner_id !== state.me.id) {
      const owner = state.users.find((u) => u.id === prod.owner_id);
      throw new ApiError(403, `Nie ruszać! Właściciel: ${owner?.name ?? 'domownik'}.`);
    }
    if (method === 'DELETE') {
      state.products.splice(idx, 1);
      return { ok: true } as T;
    }
    if (method === 'PATCH') {
      const patch = options.json as Record<string, unknown>;
      if (typeof patch.name === 'string') prod.name = patch.name;
      if (typeof patch.expiry === 'string') {
        prod.expiry = patch.expiry;
        prod.effective = patch.expiry;
        prod.estimated = 0;
      }
      if (typeof patch.left_pct === 'number') {
        prod.left_pct = patch.left_pct;
        if (patch.left_pct === 0) state.products.splice(idx, 1);
      }
      if (typeof patch.opened === 'boolean') {
        prod.opened = patch.opened ? today : '';
      }
      if ('owner_id' in patch) {
        prod.owner_id = (patch.owner_id as number | null) ?? null;
        if (prod.owner_id === null) prod.locked = 0;
      }
      if (typeof patch.locked === 'boolean') {
        prod.locked = patch.locked && prod.owner_id !== null ? 1 : 0;
      }
      if (patch.status === 'trashed') {
        state.wasted += Math.round((prod.price * prod.left_pct) / 100);
      }
      if (patch.status === 'used' || patch.status === 'trashed') {
        state.products.splice(idx, 1);
      }
      return { ok: true } as T;
    }
  }

  if (path === 'api/recipes' && method === 'POST') {
    await sleep(600);
    const res: RecipesResult = {
      rejected: 1,
      recipes: [
        {
          title: 'Shakshuka ze szpinakiem i pomidorami',
          minutes: 20,
          portions: 2,
          uses: [
            { id: 3, name: 'Szpinak baby' },
            { id: 5, name: 'Pomidory malinowe' },
            { id: 9, name: 'Jajka L z wolnego wybiegu' },
          ],
          missing: ['cebula', 'kmin rzymski'],
          steps: [
            'Pokrój pomidory w kostkę i duś na patelni z odrobiną oliwy przez 7 minut.',
            'Dodaj szpinak baby i mieszaj, aż zwiędnie.',
            'Zrób wgłębienia w sosie, wbij jajka, przykryj i ścinaj białko przez 5 minut.',
            'Podaj z kromką chleba żytniego.',
          ],
          note: 'Bez mięsa i orzechów — odpowiednie dla Oli i Tomka.',
        },
        {
          title: 'Makaron penne z kremowym sosem jogurtowo-pomidorowym',
          minutes: 25,
          portions: 3,
          uses: [
            { id: 1, name: 'Jogurt naturalny' },
            { id: 10, name: 'Makaron penne' },
            { id: 7, name: 'Ser gouda w plastrach' },
          ],
          missing: ['czosnek'],
          steps: [
            'Ugotuj makaron penne al dente w osolonej wodzie.',
            'Wymieszaj jogurt naturalny z rozdrobnionym serem i odrobiną wody z makaronu.',
            'Połącz gorący makaron z sosem poza ogniem, dopraw pieprzem.',
          ],
          note: '',
        },
      ],
    };
    return res as T;
  }

  if (path === 'api/dinner' && method === 'POST') {
    return { start: unixAt(now, 1, 18) } as T;
  }

  if (path === 'api/meals' && method === 'POST') {
    const body = options.json as { title: string; uses: { id: number; left_pct: number }[] };
    for (const u of body.uses) {
      const idx = state.products.findIndex((p) => p.id === u.id);
      if (idx !== -1) {
        if (u.left_pct <= 0) state.products.splice(idx, 1);
        else {
          if (u.left_pct < state.products[idx].left_pct && !state.products[idx].opened) {
            state.products[idx].opened = today;
          }
          state.products[idx].left_pct = u.left_pct;
        }
      }
    }
    state.meals.unshift({
      id: nextId++,
      title: body.title,
      created: Math.floor(Date.now() / 1000),
      by_id: state.me.id,
    });
    return { ok: true } as T;
  }

  if (path.startsWith('api/meals/') && method === 'DELETE') {
    const id = Number(path.split('/')[2]);
    state.meals = state.meals.filter((m) => m.id !== id);
    return { ok: true } as T;
  }

  if (path === 'api/settings' && method === 'PATCH') {
    const p = options.json as { equipment?: string[]; budget?: number };
    if (p.equipment !== undefined) state.equipment = p.equipment;
    if (p.budget !== undefined) state.budget = p.budget;
    return { ok: true } as T;
  }

  if (path === 'api/events' && method === 'POST') {
    const body = options.json as { title: string; start: string; end: string; source?: 'manual' | 'chat' };
    const startSec = Math.floor(new Date(body.start).getTime() / 1000);
    const endSec = Math.floor(new Date(body.end).getTime() / 1000);
    const ev: CalendarEvent = {
      id: nextId++,
      user_id: state.me.id,
      title: body.title,
      start: startSec,
      end: endSec,
      source: body.source ?? 'manual',
    };
    state.events.push(ev);
    return { ok: true } as T;
  }

  if (path.startsWith('api/events?') && method === 'GET') {
    const q = new URLSearchParams(path.split('?')[1]);
    const from = Number(q.get('from'));
    const to = Number(q.get('to'));
    return { events: state.events.filter((e) => e.end > from && e.start < to) } as T;
  }

  if (path.startsWith('api/events/') && method === 'DELETE') {
    const id = Number(path.split('/')[2]);
    state.events = state.events.filter((e) => e.id !== id);
    return { ok: true } as T;
  }

  if (path === 'api/chat' && method === 'POST') {
    await sleep(450);
    const body = options.json as {
      messages: { role: string; content: string }[];
      session_id?: string;
      delivery?: 'async';
    };
    const last = body.messages[body.messages.length - 1]?.content.toLowerCase() ?? '';
    const actions: ChatAction[] = [];
    let reply = 'Jasne, sprawdziłem kalendarz i lodówkę. Możesz potwierdzić poniższą propozycję.';
    if (last.includes('zajęc') || last.includes('nie ma') || last.includes('jutro')) {
      const tomorrow = addDays(now, 1);
      actions.push({
        type: 'event',
        title: 'Zajęcia',
        start: `${tomorrow}T09:00`,
        end: `${tomorrow}T16:00`,
      });
      reply = 'Wpisać jutrzejsze zajęcia od 9:00 do 16:00 do wspólnego kalendarza?';
    } else if (last.includes('kup') || last.includes('brakuje') || last.includes('mleko')) {
      actions.push({ type: 'shopping', name: 'Mleko owsiane' });
      reply = 'Dodać mleko owsiane do listy zakupów?';
    } else {
      actions.push({ type: 'shopping', name: 'Cebula żółta' });
      reply = 'W lodówce kończy się dziś jogurt naturalny, a szpinak jest już po terminie. Dopisać cebulę do zakupów?';
    }
    if (body.delivery === 'async') {
      const sid = body.session_id || 'default';
      const eventId = nextId++;
      const list = mockChatHistories.get(sid) ?? [];
      list.push({
        id: nextId++,
        event_id: eventId,
        role: 'assistant',
        content: reply,
        created: Math.floor(Date.now() / 1000),
        actions,
      });
      mockChatHistories.set(sid, list);
      return { event_id: eventId, status: 'queued' } as T;
    }
    return { reply, actions } as T;
  }

  if (path.startsWith('api/chat/history') && method === 'GET') {
    const params = new URLSearchParams(path.split('?')[1] ?? '');
    const sid = params.get('session_id') ?? 'default';
    const after = Number(params.get('after') ?? '0');
    const messages = (mockChatHistories.get(sid) ?? []).filter((m) => m.id > after);
    return { messages, status: 'done' } as T;
  }

  if (path === 'api/shopping/suggest' && method === 'POST') {
    await sleep(500);
    const res: ShoppingSuggestResult = {
      left: Math.max(0, state.budget - state.spent),
      items: [
        { name: 'Cebula żółta 1 kg', price: 399, reason: 'baza do obiadów na cały tydzień' },
        { name: 'Oliwa z oliwek 500 ml', price: 2499, reason: 'brakuje do smażenia i sałatek' },
        { name: 'Ryż basmati 1 kg', price: 999, reason: 'szybki dodatek do kurczaka i warzyw' },
      ],
    };
    return res as T;
  }

  if (path === 'api/shopping' && method === 'POST') {
    const body = options.json as { items: { name: string; price: number; reason: string }[] };
    for (const it of body.items) {
      state.shopping.push({ id: nextId++, name: it.name, price: it.price, reason: it.reason, done: 0 });
    }
    return { ok: true } as T;
  }

  if (path.startsWith('api/shopping/')) {
    const id = Number(path.split('/')[2]);
    if (method === 'PATCH') {
      const it = state.shopping.find((s) => s.id === id);
      if (it) it.done = (options.json as { done: boolean }).done ? 1 : 0;
      return { ok: true } as T;
    }
    if (method === 'DELETE') {
      state.shopping = state.shopping.filter((s) => s.id !== id);
      return { ok: true } as T;
    }
    if (method === 'POST') {
      const it = state.shopping.find((s) => s.id === id && s.done);
      if (!it) throw new ApiError(404, 'Tej pozycji nie ma już wśród kupionych.');
      state.shopping = state.shopping.filter((s) => s !== it);
      return mockRequest<T>('api/products', { method: 'POST', json: { name: it.name } });
    }
  }

  if (path === 'api/notifs/read' && method === 'POST') {
    state.notifs.forEach((n) => (n.read = 1));
    return { ok: true } as T;
  }

  if (path === 'api/push' && method === 'POST') {
    return { ok: true } as T;
  }

  if (path === 'api/demo') {
    return { ok: true } as T;
  }

  if (path === 'api/domofon/visits' && method === 'POST') {
    const body = options.json as { mode: 'text' | 'live' };
    const id = nextId++;
    const token = `mock-tok-${id}`;
    const visit: DomofonVisit = {
      id,
      mode: body.mode ?? 'text',
      name: 'Gość przy domofonie',
      purpose: 'Nowe połączenie',
      created: Math.floor(Date.now() / 1000),
      ended: 0,
      transcript: [
        {
          role: 'assistant',
          text: 'Dzień dobry! Tu Domofon AI mieszkania nr 7. W czym mogę pomóc?',
          at: Math.floor(Date.now() / 1000),
        },
      ],
      outcome: 'active',
      opened: 0,
    };
    mockVisits.set(id, { token, visit });
    return { id, token } as T;
  }

  if (path.match(/^api\/domofon\/visits\/\d+\/text$/) && method === 'POST') {
    await sleep(450);
    const id = Number(path.split('/')[3]);
    const body = options.json as { token: string; text: string };
    const entry = mockVisits.get(id);
    if (!entry) throw new ApiError(404, 'Nie znaleziono wizyty.');
    if (entry.token !== body.token) throw new ApiError(401, 'Nieprawidłowy token.');
    const nowSec = Math.floor(Date.now() / 1000);
    entry.visit.transcript.push({ role: 'visitor', text: body.text, at: nowSec });
    const low = body.text.toLowerCase();
    let reply = 'Dziękuję, przekazałem informację domownikom. Proszę chwilę poczekać.';
    if (low.includes('zos') || low.includes('koleżank') || low.includes('wpuść')) {
      entry.visit.name = 'Koleżanki Zosi';
      entry.visit.purpose = 'Zapowiedziana wizyta';
      entry.visit.opened = nowSec;
      entry.visit.outcome = 'opened';
      reply = 'Witajcie! Zosia zostawiła dyspozycję, żeby was wpuścić. Już otwieram drzwi!';
      entry.visit.transcript.push({ role: 'assistant', text: reply, at: nowSec });
      entry.visit.transcript.push({ role: 'system', text: 'Drzwi otwarte zdalnie.', at: nowSec });
      return { reply, visit: { ...entry.visit, transcript: [...entry.visit.transcript] } } as T;
    }
    if (low.includes('kurier') || low.includes('paczk') || low.includes('inpost')) {
      entry.visit.name = 'Kurier InPost';
      entry.visit.purpose = 'Dostawa paczki';
      reply = 'Dzień dobry! Domownik zostawił instrukcję: „Paczkę proszę zostawić u sąsiada spod 4”.';
    }
    entry.visit.transcript.push({ role: 'assistant', text: reply, at: nowSec });
    return { reply, visit: { ...entry.visit, transcript: [...entry.visit.transcript] } } as T;
  }

  if (path.match(/^api\/domofon\/visits\/\d+\/text$/) && method === 'GET') {
    const id = Number(path.split('/')[3]);
    const entry = mockVisits.get(id);
    if (!entry) throw new ApiError(404, 'Nie znaleziono wizyty.');
    return { visit: { ...entry.visit, transcript: [...entry.visit.transcript] } } as T;
  }

  if (path.match(/^api\/domofon\/visits\/\d+\/end$/) && method === 'POST') {
    const id = Number(path.split('/')[3]);
    const entry = mockVisits.get(id);
    if (entry && !entry.visit.ended) {
      entry.visit.ended = Math.floor(Date.now() / 1000);
      if (entry.visit.outcome === 'active') entry.visit.outcome = 'ended';
    }
    return { ok: true } as T;
  }

  if (path === 'api/guard/incidents' && method === 'GET') {
    return { incidents: mockIncidents.map((i) => ({ ...i })) } as T;
  }

  if (path.match(/^api\/guard\/incidents\/\d+\/confirm$/) && method === 'POST') {
    const id = Number(path.split('/')[3]);
    const inc = mockIncidents.find((i) => i.id === id);
    if (inc) {
      inc.status = 'cleared';
      inc.reason = `Potwierdzono przez ${state.me.name} („To ja”).`;
    }
    return { ok: true } as T;
  }

  if (path === 'api/guard/camera' && method === 'GET') {
    return { roi: { ...mockCameraConfig.roi }, enabled: mockCameraConfig.enabled } as T;
  }

  if (path === 'api/guard/camera' && method === 'PUT') {
    const body = options.json as GuardCameraConfig;
    mockCameraConfig = { roi: { ...body.roi }, enabled: Boolean(body.enabled) };
    return { ok: true } as T;
  }

  if (path === 'api/guard/camera/frame' && method === 'POST') {
    return { ok: true } as T;
  }

  throw new ApiError(404, 'Nieznany adres API.');
}
