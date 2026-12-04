import type {
  AppState,
  Category,
  ChatAction,
  ReceiptScanResult,
  RecipesResult,
  ShoppingSuggestResult,
} from './types';

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const USE_MOCK = import.meta.env.DEV && import.meta.env.MODE === 'mock';

async function request<T>(
  path: string,
  options: {
    method?: string;
    json?: unknown;
    body?: BodyInit;
    contentType?: string;
    timeoutMs?: number;
  } = {}
): Promise<T> {
  if (USE_MOCK) {
    const { mockRequest } = await import('./mockApi');
    return mockRequest<T>(path, options);
  }

  const controller = new AbortController();
  const timeout = options.timeoutMs ?? 20_000;
  const timer = window.setTimeout(() => controller.abort(), timeout);

  const headers: Record<string, string> = {};
  let body: BodyInit | undefined = options.body;

  if (options.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.json);
  } else if (options.contentType) {
    headers['Content-Type'] = options.contentType;
  }

  try {
    const res = await fetch(path, {
      method: options.method ?? 'GET',
      headers,
      body,
      credentials: 'same-origin',
      signal: controller.signal,
    });

    const text = await res.text();
    let data: unknown = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
    }

    if (!res.ok) {
      const msg =
        data && typeof data === 'object' && 'error' in data && typeof (data as { error: unknown }).error === 'string'
          ? (data as { error: string }).error
          : `Błąd serwera (${res.status}).`;
      throw new ApiError(res.status, msg);
    }

    return data as T;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiError(408, 'Przekroczono czas oczekiwania. Spróbuj ponownie.');
    }
    throw new ApiError(0, 'Brak połączenia z serwerem.');
  } finally {
    window.clearTimeout(timer);
  }
}

export const api = {
  getState: () => request<AppState>('api/state'),

  login: (name: string, password: string) =>
    request<{ ok: boolean }>('api/login', { method: 'POST', json: { name, password } }),

  join: (name: string, password: string, code: string) =>
    request<{ ok: boolean }>('api/join', { method: 'POST', json: { name, password, code } }),

  logout: () => request<{ ok: boolean }>('api/logout', { method: 'POST', json: {} }),

  patchMe: (patch: { diet?: string; allergens?: string[]; ics_url?: string; presence?: '' | 'home' | 'away' }) =>
    request<{ ok: boolean }>('api/me', { method: 'PATCH', json: patch }),

  uploadICS: (icsContent: string) =>
    request<{ ok: boolean; count?: number }>('api/me/ics', {
      method: 'POST',
      body: icsContent,
      contentType: 'text/calendar',
    }),

  scanReceipt: (blob: Blob) =>
    request<ReceiptScanResult>('api/receipt/scan', {
      method: 'POST',
      body: blob,
      contentType: 'image/jpeg',
      timeoutMs: 75_000,
    }),

  saveReceipt: (payload: {
    store: string;
    date: string;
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
  }) => request<{ ok: boolean }>('api/receipt', { method: 'POST', json: payload }),

  addProduct: (payload: {
    name: string;
    qty: string;
    category?: Category | '';
    expiry?: string;
    owner_id?: number | null;
    locked?: boolean;
  }) => request<{ ok: boolean }>('api/products', { method: 'POST', json: payload }),

  patchProduct: (
    id: number,
    patch: {
      name?: string;
      expiry?: string;
      left_pct?: number;
      opened?: boolean;
      owner_id?: number | null;
      locked?: boolean;
      status?: 'used' | 'trashed';
    }
  ) => request<{ ok: boolean }>(`api/products/${id}`, { method: 'PATCH', json: patch }),

  deleteProduct: (id: number) =>
    request<{ ok: boolean }>(`api/products/${id}`, { method: 'DELETE' }),

  getRecipes: (eaters: number[], wish: string, at: number) =>
    request<RecipesResult>('api/recipes', {
      method: 'POST',
      json: { eaters, wish, at },
      timeoutMs: 75_000,
    }),

  findDinner: (eaters: number[]) =>
    request<{ start: number }>('api/dinner', { method: 'POST', json: { eaters } }),

  addMeal: (title: string, uses: { id: number; left_pct: number }[]) =>
    request<{ ok: boolean }>('api/meals', { method: 'POST', json: { title, uses } }),

  deleteMeal: (id: number) =>
    request<{ ok: boolean }>(`api/meals/${id}`, { method: 'DELETE' }),

  patchSettings: (patch: { equipment?: string[]; budget?: number }) =>
    request<{ ok: boolean }>('api/settings', { method: 'PATCH', json: patch }),

  addEvent: (payload: { title: string; start: string; end: string; source?: 'manual' | 'chat' }) =>
    request<{ ok: boolean }>('api/events', { method: 'POST', json: payload }),

  deleteEvent: (id: number) =>
    request<{ ok: boolean }>(`api/events/${id}`, { method: 'DELETE' }),

  chat: (messages: { role: 'user' | 'assistant'; content: string }[]) =>
    request<{ reply: string; actions: ChatAction[] }>('api/chat', {
      method: 'POST',
      json: { messages: messages.slice(-10) },
      timeoutMs: 65_000,
    }),

  suggestShopping: () =>
    request<ShoppingSuggestResult>('api/shopping/suggest', {
      method: 'POST',
      json: {},
      timeoutMs: 65_000,
    }),

  addShopping: (items: { name: string; price: number; reason: string }[]) =>
    request<{ ok: boolean }>('api/shopping', { method: 'POST', json: { items } }),

  patchShopping: (id: number, done: boolean) =>
    request<{ ok: boolean }>(`api/shopping/${id}`, { method: 'PATCH', json: { done } }),

  deleteShopping: (id: number) =>
    request<{ ok: boolean }>(`api/shopping/${id}`, { method: 'DELETE' }),

  shoppingToFridge: (id: number) =>
    request<{ ok: boolean }>(`api/shopping/${id}/fridge`, { method: 'POST', json: {} }),

  savePush: (sub: PushSubscriptionJSON) =>
    request<{ ok: boolean }>('api/push', { method: 'POST', json: sub }),

  readNotifs: () => request<{ ok: boolean }>('api/notifs/read', { method: 'POST', json: {} }),

  loadDemo: () => request<{ ok: boolean }>('api/demo', { method: 'POST', json: {} }),

  dropDemo: () => request<{ ok: boolean }>('api/demo', { method: 'DELETE' }),
};
