import { mockRequest } from './mockData';
import type {
  AppState,
  ChatAction,
  ChatHistoryMessage,
  DomofonExpectedAction,
  DomofonState,
  GuardCameraConfig,
  GuardIncident,
} from './types';

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export const DEFAULT_BASE_URL =
  process.env.EXPO_PUBLIC_API_URL || 'http://127.0.0.1:8080';

export const ENV_MOCK_DEFAULT: boolean =
  process.env.EXPO_PUBLIC_USE_MOCK === '1'
    ? true
    : process.env.EXPO_PUBLIC_USE_MOCK === '0'
      ? false
      : !process.env.EXPO_PUBLIC_API_URL;

interface ClientConfig {
  baseUrl: string;
  token: string | null;
  mockMode: boolean;
}

let config: ClientConfig = {
  baseUrl: DEFAULT_BASE_URL,
  token: null,
  mockMode: ENV_MOCK_DEFAULT,
};

export function configureApi(next: Partial<ClientConfig>) {
  config = { ...config, ...next };
}

export function getApiConfig(): ClientConfig {
  return config;
}

export function domofonEventsWsUrl(): string {
  const clean = config.baseUrl.replace(/\/+$/, '');
  const wsBase = clean.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
  return `${wsBase}/api/domofon/events`;
}

export function guardIncidentClipUrl(id: number): string {
  const clean = config.baseUrl.replace(/\/+$/, '');
  return `${clean}/api/guard/incidents/${id}/clip`;
}

export function getAuthHeaders(): Record<string, string> {
  return config.token ? { Authorization: `Bearer ${config.token}` } : {};
}

async function request<T>(
  path: string,
  options: { method?: string; json?: unknown; skipAuth?: boolean; baseUrl?: string } = {}
): Promise<T> {
  const method = options.method ?? 'GET';
  if (config.mockMode && options.baseUrl === undefined) {
    return mockRequest<T>(path, method, options.json);
  }

  const base = (options.baseUrl ?? config.baseUrl).replace(/\/+$/, '');
  const headers: Record<string, string> = {};
  if (options.json !== undefined) headers['Content-Type'] = 'application/json';
  if (!options.skipAuth && config.token) {
    headers['Authorization'] = `Bearer ${config.token}`;
  }

  const res = await fetch(`${base}${path}`, {
    method,
    headers,
    body: options.json !== undefined ? JSON.stringify(options.json) : undefined,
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
}

export type DemoLoginAccount = { id: number; name: string; role: string; color: string };

export const api = {
  demoAccounts: (baseUrl: string) =>
    request<{ accounts: DemoLoginAccount[] }>('/api/demo/accounts', { baseUrl, skipAuth: true }),
  demoLogin: (id: number) =>
    request<{ token: string }>('/api/mobile/demo/login', { method: 'POST', json: { id }, skipAuth: true }),
  mobileLogin: (name: string, password: string) =>
    request<{ token: string; expires: number }>('/api/mobile/login', {
      method: 'POST',
      json: { name, password },
      skipAuth: true,
    }),

  mobilePush: (token: string) =>
    request<{ ok: boolean }>('/api/mobile/push', {
      method: 'POST',
      json: { token },
    }),

  mobileLogout: () =>
    request<{ ok: boolean }>('/api/mobile/logout', {
      method: 'POST',
      json: {},
    }),

  getState: () => request<AppState>('/api/state'),

  patchPresence: (presence: '' | 'home' | 'away') =>
    request<{ ok: boolean }>('/api/me', {
      method: 'PATCH',
      json: { presence },
    }),

  addEvent: (payload: {
    title: string;
    start: string;
    end: string;
    source?: 'manual' | 'chat';
    status?: 'home' | 'away';
  }) => request<{ ok: boolean }>('/api/events', { method: 'POST', json: payload }),

  deleteEvent: (id: number) =>
    request<{ ok: boolean }>(`/api/events/${id}`, { method: 'DELETE' }),

  chat: (
    messages: { role: 'user' | 'assistant'; content: string }[],
    sessionId?: string,
    delivery?: 'async'
  ) =>
    request<{
      reply?: string;
      actions?: ChatAction[];
      event_id?: number;
      status?: string;
    }>('/api/chat', {
      method: 'POST',
      json: {
        messages: messages.slice(-10),
        ...(sessionId ? { session_id: sessionId } : {}),
        ...(delivery ? { delivery } : {}),
      },
    }),

  getChatHistory: (sessionId: string, after = 0) =>
    request<{ messages: ChatHistoryMessage[]; status: string }>(
      `/api/chat/history?session_id=${encodeURIComponent(sessionId)}&after=${after}`
    ),

  getGuardIncidents: () =>
    request<{ incidents: GuardIncident[] }>('/api/guard/incidents'),

  confirmGuardIncident: (id: number) =>
    request<{ ok: boolean }>(`/api/guard/incidents/${id}/confirm`, {
      method: 'POST',
      json: {},
    }),

  getGuardCamera: () => request<GuardCameraConfig>('/api/guard/camera'),

  putGuardCamera: (cfg: GuardCameraConfig) =>
    request<{ ok: boolean }>('/api/guard/camera', {
      method: 'PUT',
      json: cfg,
    }),

  postGuardPresence: (payload: {
    inside: boolean;
    observed_at: number;
    accuracy: number;
    source: 'gps' | 'gps-demo';
  }) =>
    request<{ ok: boolean }>('/api/guard/presence', {
      method: 'POST',
      json: payload,
    }),

  getDomofon: () => request<DomofonState>('/api/domofon'),

  openVisitDoor: (visitId: number) =>
    request<{ ok: boolean }>(`/api/domofon/visits/${visitId}/open`, {
      method: 'POST',
      json: {},
    }),

  decideRequest: (
    id: number,
    decision: 'reply' | 'accept' | 'reject' | 'open',
    text?: string
  ) =>
    request<{ ok: boolean }>(`/api/domofon/requests/${id}`, {
      method: 'POST',
      json: text !== undefined ? { decision, text } : { decision },
    }),

  addExpected: (payload: {
    name: string;
    purpose: string;
    start: string;
    end: string;
    action: DomofonExpectedAction;
    instructions: string;
  }) => request<{ id: number }>('/api/domofon/expected', { method: 'POST', json: payload }),

  deleteExpected: (id: number) =>
    request<{ ok: boolean }>(`/api/domofon/expected/${id}`, { method: 'DELETE' }),

  addSchedule: (payload: {
    weekday: number;
    start: string;
    end: string;
    title: string;
    status: 'home' | 'away';
  }) => request<{ id: number }>('/api/domofon/schedules', { method: 'POST', json: payload }),

  deleteSchedule: (id: number) =>
    request<{ ok: boolean }>(`/api/domofon/schedules/${id}`, { method: 'DELETE' }),
};
