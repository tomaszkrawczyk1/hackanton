import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { api, ApiError, configureApi, DEFAULT_BASE_URL, domofonEventsWsUrl, ENV_MOCK_DEFAULT } from './api';
import { registerExpoPushToken } from './push';
import { getStoredBaseUrl, getStoredToken, setStoredBaseUrl, setStoredToken } from './storage';
import type { AppState, ChatHistoryMessage, DomofonState, GuardCameraConfig, GuardIncident } from './types';

export interface AgentAnswerEvent {
  session_id: string;
  event_id: number;
  message: ChatHistoryMessage;
}

interface DomofonContextValue {
  ready: boolean;
  loggedIn: boolean;
  mockMode: boolean;
  baseUrl: string;
  appState: AppState | null;
  domofon: DomofonState | null;
  guardIncidents: GuardIncident[];
  guardCamera: GuardCameraConfig | null;
  guardPendingCount: number;
  lastAgentAnswer: AgentAnswerEvent | null;
  pendingCount: number;
  toast: { msg: string; tone: 'info' | 'error' } | null;
  setMockMode: (v: boolean) => void;
  setBaseUrl: (url: string) => Promise<void>;
  loginDemo: (id: number, serverUrl: string) => Promise<void>;
  login: (name: string, password: string, mock: boolean, serverUrl: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshAll: () => Promise<void>;
  showToast: (msg: string, tone?: 'info' | 'error') => void;
}

const DomofonContext = createContext<DomofonContextValue | null>(null);

export const DomofonProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [ready, setReady] = useState(false);
  const [loggedIn, setLoggedIn] = useState(false);
  const [mockMode, setMockMode] = useState(ENV_MOCK_DEFAULT);
  const [baseUrl, setBaseUrlState] = useState(DEFAULT_BASE_URL);
  const [token, setToken] = useState<string | null>(null);
  const [appState, setAppState] = useState<AppState | null>(null);
  const [domofon, setDomofon] = useState<DomofonState | null>(null);
  const [guardIncidents, setGuardIncidents] = useState<GuardIncident[]>([]);
  const [guardCamera, setGuardCamera] = useState<GuardCameraConfig | null>(null);
  const [lastAgentAnswer, setLastAgentAnswer] = useState<AgentAnswerEvent | null>(null);
  const [toast, setToast] = useState<{ msg: string; tone: 'info' | 'error' } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((msg: string, tone: 'info' | 'error' = 'info') => {
    setToast({ msg, tone });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3500);
  }, []);

  const refreshAll = useCallback(async () => {
    try {
      const [st, dm] = await Promise.all([api.getState(), api.getDomofon()]);
      setAppState(st);
      setDomofon(dm);
      const [incRes, camRes] = await Promise.allSettled([
        api.getGuardIncidents(),
        api.getGuardCamera(),
      ]);
      if (incRes.status === 'fulfilled') {
        setGuardIncidents(incRes.value.incidents ?? []);
      }
      if (camRes.status === 'fulfilled') {
        setGuardCamera(camRes.value);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        await setStoredToken(null);
        configureApi({ token: null });
        setToken(null);
        setLoggedIn(false);
      }
    }
  }, []);

  // Bootstrap from SecureStore / localStorage
  useEffect(() => {
    (async () => {
      const [savedTok, savedUrl] = await Promise.all([getStoredToken(), getStoredBaseUrl()]);
      const resolvedUrl = savedUrl || DEFAULT_BASE_URL;
      setBaseUrlState(resolvedUrl);
      configureApi({ baseUrl: resolvedUrl, token: savedTok, mockMode: ENV_MOCK_DEFAULT });

      if (savedTok) {
        setToken(savedTok);
        setLoggedIn(true);
        await refreshAll();
        void registerExpoPushToken();
      } else if (ENV_MOCK_DEFAULT && Platform.OS === 'web') {
        // In web preview with mock mode, keep login screen accessible unless token was stored.
      }
      setReady(true);
    })();
  }, [refreshAll]);

  const setBaseUrl = useCallback(async (url: string) => {
    const clean = url.trim() || DEFAULT_BASE_URL;
    setBaseUrlState(clean);
    configureApi({ baseUrl: clean });
    await setStoredBaseUrl(clean);
  }, []);

  const loginWith = useCallback(
    async (mock: boolean, serverUrl: string, authenticate: () => Promise<{ token: string }>) => {
      const cleanUrl = serverUrl.trim() || DEFAULT_BASE_URL;
      setMockMode(mock);
      setBaseUrlState(cleanUrl);
      await setStoredBaseUrl(cleanUrl);
      configureApi({ mockMode: mock, baseUrl: cleanUrl, token: null });

      const res = await authenticate();
      await setStoredToken(res.token);
      configureApi({ token: res.token, mockMode: mock, baseUrl: cleanUrl });
      setToken(res.token);
      setLoggedIn(true);
      await refreshAll();
      void registerExpoPushToken();
    },
    [refreshAll]
  );

  const logout = useCallback(async () => {
    try {
      await api.mobileLogout();
    } catch {
      // ignore
    }
    await setStoredToken(null);
    configureApi({ token: null });
    setToken(null);
    setLoggedIn(false);
    setAppState(null);
    setDomofon(null);
    setGuardIncidents([]);
    setGuardCamera(null);
  }, []);

  // Live WS events (/api/domofon/events) + polling fallback every 2.5s
  useEffect(() => {
    if (!loggedIn) return;
    const pollId = setInterval(() => {
      void refreshAll();
    }, 2500);

    if (mockMode || !token || Platform.OS === 'web') {
      return () => clearInterval(pollId);
    }

    let ws: WebSocket | null = null;
    let closed = false;
    try {
      // React Native WebSocket supports custom headers via 3rd arg
      const WsCtor = WebSocket as unknown as new (
        url: string,
        protocols?: string | string[],
        options?: { headers?: Record<string, string> }
      ) => WebSocket;
      ws = new WsCtor(domofonEventsWsUrl(), undefined, {
        headers: { Authorization: `Bearer ${token}` },
      });
      ws.onopen = () => {
        if (!closed) void refreshAll();
      };
      ws.onmessage = (ev) => {
        if (closed) return;
        try {
          const msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
          const type = String(msg.type ?? '');
          if (type === 'agent.answer' && msg.message && typeof msg.session_id === 'string') {
            setLastAgentAnswer({
              session_id: msg.session_id,
              event_id: Number(msg.event_id ?? 0),
              message: msg.message as ChatHistoryMessage,
            });
            return;
          }
          if (type === 'guard.alarm' || type === 'guard.warning' || type === 'guard.verify') {
            const reason = typeof msg.reason === 'string' && msg.reason ? msg.reason : 'Zdarzenie Strażnika';
            showToast(type === 'guard.alarm' ? `ALARM: ${reason}` : reason, type === 'guard.alarm' ? 'error' : 'info');
          } else if (type === 'guard.cleared') {
            showToast('Incydent Strażnika wyciszony.');
          }
        } catch {
          // ignore non-json frames
        }
        void refreshAll();
      };
    } catch {
      // Polling handles fallback
    }

    return () => {
      closed = true;
      clearInterval(pollId);
      if (ws) ws.close();
    };
  }, [loggedIn, mockMode, token, refreshAll]);

  useEffect(() => {
    if (!loggedIn || Platform.OS === 'web') return;
    const handleResponse = (response: Notifications.NotificationResponse | null) => {
      const data = response?.notification?.request?.content?.data as
        | { screen?: string; incident_id?: number | string }
        | undefined;
      if (data?.screen === 'guard') {
        if (data.incident_id != null) {
          router.push({ pathname: '/(tabs)/guard', params: { incident_id: String(data.incident_id) } });
        } else {
          router.push('/(tabs)/guard');
        }
      }
    };

    if (typeof Notifications.getLastNotificationResponseAsync === 'function') {
      void Notifications.getLastNotificationResponseAsync().then(handleResponse).catch(() => undefined);
    }

    const sub =
      typeof Notifications.addNotificationResponseReceivedListener === 'function'
        ? Notifications.addNotificationResponseReceivedListener(handleResponse)
        : null;

    return () => {
      sub?.remove();
    };
  }, [loggedIn]);

  const pendingCount = useMemo(
    () => (domofon?.requests ?? []).filter((r) => r.decision === '').length,
    [domofon]
  );

  const guardPendingCount = useMemo(
    () => guardIncidents.filter((i) => i.status !== 'cleared').length,
    [guardIncidents]
  );

  return (
    <DomofonContext.Provider
      value={{
        ready,
        loggedIn,
        mockMode,
        baseUrl,
        appState,
        domofon,
        guardIncidents,
        guardCamera,
        guardPendingCount,
        lastAgentAnswer,
        pendingCount,
        toast,
        setMockMode: (v) => {
          setMockMode(v);
          configureApi({ mockMode: v });
        },
        setBaseUrl,
        login: (name, password, mock, url) => loginWith(mock, url, () => api.mobileLogin(name, password)),
        loginDemo: (id, url) => loginWith(false, url, () => api.demoLogin(id)),
        logout,
        refreshAll,
        showToast,
      }}
    >
      {children}
    </DomofonContext.Provider>
  );
};

export function useDomofon(): DomofonContextValue {
  const ctx = useContext(DomofonContext);
  if (!ctx) throw new Error('useDomofon must be used inside DomofonProvider');
  return ctx;
}
