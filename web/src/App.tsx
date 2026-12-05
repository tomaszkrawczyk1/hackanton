import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, serverNow } from './api';
import { storageGet, storageSet } from './constants';
import { userInitial } from './format';
import type { AppState, TabId } from './types';
import { BellIcon, CalendarIcon, ChatIcon, ChefIcon, FridgeIcon, HomeIcon, ShieldIcon, ShoppingIcon } from './components/Icons';
import { AlarmOverlay } from './components/AlarmOverlay';
import { useGuardDemo } from './guardDemo';
import { NotifsSheet } from './components/NotifsSheet';
import { ProfileSheet } from './components/ProfileSheet';
import { AuthView } from './views/AuthView';
import { CalendarView } from './views/CalendarView';
import { ChatView } from './views/ChatView';
import { ChefView } from './views/ChefView';
import { DomofonGuestView } from './views/DomofonGuestView';
import { FridgeView } from './views/FridgeView';
import { GuardView } from './views/GuardView';
import { HomeView } from './views/HomeView';
import { ShoppingView } from './views/ShoppingView';
import { resolveWebVariant } from './variants/registry';

const TABS: { id: TabId; label: string; icon: React.FC<{ size?: number }> }[] = [
  { id: 'fridge', label: 'Lodówka', icon: FridgeIcon },
  { id: 'chef', label: 'Kucharz', icon: ChefIcon },
  { id: 'home', label: 'Dom', icon: HomeIcon },
  { id: 'calendar', label: 'Kalendarz', icon: CalendarIcon },
  { id: 'guard', label: 'Strażnik', icon: ShieldIcon },
  { id: 'shopping', label: 'Zakupy', icon: ShoppingIcon },
  { id: 'chat', label: 'Czat', icon: ChatIcon },
];

function initialTab(): TabId {
  const saved = storageGet('tab');
  if (TABS.some((t) => t.id === saved)) return saved as TabId;
  return 'fridge';
}

function isGuestHash(): boolean {
  return window.location.hash === '#domofon-gosc';
}

export const App: React.FC = () => {
  const activeVariant = resolveWebVariant();
  const [guestMode, setGuestMode] = useState(isGuestHash);
  const [state, setState] = useState<AppState | null>(null);
  const [authRequired, setAuthRequired] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [tab, setTab] = useState<TabId>(initialTab);
  const [profileOpen, setProfileOpen] = useState(false);
  const [notifsOpen, setNotifsOpen] = useState(false);
  const [toast, setToast] = useState<{ msg: string; tone: 'info' | 'error' } | null>(null);
  // Deadline of the alarm whose overlay was shrunk to a strip with "Pokaż Strażnika".
  const [alarmMinimized, setAlarmMinimized] = useState<number | null>(null);
  const toastTimer = useRef<number | null>(null);
  const mainRef = useRef<HTMLElement>(null);
  const latestRefresh = useRef(0);
  const finishedRefresh = useRef(0);

  const showToast = useCallback((msg: string, tone: 'info' | 'error' = 'info') => {
    setToast({ msg, tone });
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3600);
  }, []);

  const refreshState = useCallback(async () => {
    const current = ++latestRefresh.current;
    try {
      const next = await api.getState();
      if (current !== latestRefresh.current) return;
      setState(next);
      setAuthRequired(false);
      setLoadError('');
    } catch (err) {
      if (current !== latestRefresh.current) return;
      if (err instanceof ApiError && err.status === 401) {
        setAuthRequired(true);
        setState(null);
      } else {
        setLoadError(err instanceof ApiError ? err.message : 'Nie udało się pobrać danych.');
      }
    } finally {
      if (current === latestRefresh.current) {
        finishedRefresh.current = current;
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!activeVariant) return;
    const root = document.documentElement;
    root.dataset.variant = activeVariant.id;
    root.dataset.theme = activeVariant.dark ? 'dark' : 'light';
    if (activeVariant.rootClassName) {
      root.classList.add(activeVariant.rootClassName);
    }
    const entries = Object.entries(activeVariant.cssVars ?? {});
    for (const [key, val] of entries) {
      root.style.setProperty(key, val);
    }
    return () => {
      delete root.dataset.variant;
      delete root.dataset.theme;
      if (activeVariant.rootClassName) {
        root.classList.remove(activeVariant.rootClassName);
      }
      for (const [key] of entries) {
        root.style.removeProperty(key);
      }
    };
  }, [activeVariant]);

  useEffect(() => {
    const onHash = () => setGuestMode(isGuestHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    refreshState();
  }, [refreshState]);

  const guardDemo = useGuardDemo(state, refreshState, showToast);

  // Show changes made by other people. The profile form survives refreshes, so an alarm shows there too.
  const live = state !== null;
  useEffect(() => {
    if (!live) return;
    const refreshVisible = () => {
      const idle = finishedRefresh.current === latestRefresh.current;
      if (idle && !document.hidden) refreshState();
    };
    const id = window.setInterval(refreshVisible, 5000);
    document.addEventListener('visibilitychange', refreshVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', refreshVisible);
    };
  }, [live, refreshState]);

  useEffect(() => {
    storageSet('tab', tab);
  }, [tab]);

  // Fetch the state right after the countdown runs out, so the alarm shows without waiting for the poll.
  // The server loop fires the alarm up to a second after the deadline, so retry briefly while still counting.
  // Each retry waits for the previous request: a newer request would make refreshState drop the older answer.
  const guardStatus = state?.guard.status;
  const guardDeadline = state?.guard.deadline ?? 0;
  useEffect(() => {
    if (guardStatus !== 'counting') return;
    let tries = 0;
    let id = 0;
    let cancelled = false;
    const check = async () => {
      const started = Date.now();
      await refreshState();
      if (!cancelled && ++tries < 8) id = window.setTimeout(check, Math.max(0, 700 - (Date.now() - started)));
    };
    id = window.setTimeout(check, Math.max(0, guardDeadline * 1000 - serverNow()) + 300);
    return () => {
      cancelled = true;
      window.clearTimeout(id);
    };
  }, [guardStatus, guardDeadline, refreshState]);

  // Where the alarm is shown. When the overlay or the strip goes away with focus inside,
  // focus moves to the guard status (or the main content) instead of falling to <body>.
  const alarmView = guardStatus !== 'alarm' ? 'none' : alarmMinimized === guardDeadline ? 'strip' : 'full';
  const lastAlarmView = useRef(alarmView);
  useEffect(() => {
    const before = lastAlarmView.current;
    lastAlarmView.current = alarmView;
    if (before === alarmView || before === 'none' || alarmView === 'full') return;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    (document.getElementById('guard-status-title') ?? mainRef.current)?.focus();
  }, [alarmView]);

  const dismissAlarm = useCallback(async () => {
    try {
      await api.dismissAlarm();
      showToast('Alarm wyłączony.');
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Nie udało się wyłączyć alarmu.', 'error');
    }
    await refreshState();
  }, [refreshState, showToast]);

  async function handleLogout() {
    // A countdown left by the scenario would end in an alarm for everybody.
    if (guardDemo.active) await guardDemo.stop();
    try {
      await api.logout();
    } catch {
      // ignore
    }
    latestRefresh.current++;
    setProfileOpen(false);
    setState(null);
    setAuthRequired(true);
  }

  if (loading) {
    return (
      <div className="boot-screen">
        <div className="spinner" aria-hidden="true" />
        <p className="hint-text">Otwieram lodówkę…</p>
      </div>
    );
  }

  if (authRequired) {
    return <AuthView onSuccess={refreshState} />;
  }

  if (!state) {
    return (
      <div className="boot-screen">
        <p className="empty-title">Nie udało się załadować aplikacji</p>
        <p className="hint-text">{loadError || 'Sprawdź połączenie i spróbuj ponownie.'}</p>
        <button type="button" className="btn btn--primary" onClick={refreshState}>
          Spróbuj ponownie
        </button>
      </div>
    );
  }

  const ActiveGuestView = activeVariant?.DomofonGuestView ?? DomofonGuestView;
  const ActiveGuardView = activeVariant?.GuardView ?? GuardView;
  const ActiveChatView = activeVariant?.ChatView ?? ChatView;
  const ActiveHomeView = activeVariant?.HomeView ?? HomeView;

  if (guestMode) {
    return (
      <ActiveGuestView
        onBack={() => {
          window.location.hash = '';
          setGuestMode(false);
        }}
      />
    );
  }

  const unreadNotifs = state.notifs.filter((n) => n.read === 0).length;
  const homeCount = state.users.filter((u) => u.status === 'home').length;
  const guard = state.guard;
  const alarmEntry = guard.log.find((e) => e.kind === 'alarm');
  const guardDot = guard.status === 'idle' ? null : (
    <span className={`tab-dot tab-dot--${guard.status}`} role="img" aria-label={guard.status === 'alarm' ? 'alarm' : 'odliczanie'} />
  );

  return (
    <>
      {/* While the full alarm overlay is shown, the rest of the app is out of reach for keyboard and screen readers. */}
      <div className={`app-shell${activeVariant?.rootClassName ? ` ${activeVariant.rootClassName}` : ''}`} inert={alarmView === 'full'}>
        {/* Desktop sidebar rail */}
        <aside className="side-rail" aria-label="Nawigacja główna">
          <div className="rail-brand">
            <div className="brand-mark brand-mark--sm">
              <FridgeIcon size={20} />
            </div>
            <div>
              <div className="rail-title">Domownik</div>
              <div className="rail-sub">W domu {homeCount}/{state.users.length}</div>
            </div>
          </div>

          <nav className="rail-nav">
            {TABS.map((t) => {
              const Icon = t.icon;
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  className={`rail-item${active ? ' rail-item--active' : ''}`}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => setTab(t.id)}
                >
                  <Icon size={20} />
                  <span>{t.label}</span>
                  {t.id === 'guard' && guardDot}
                </button>
              );
            })}
          </nav>

          <div className="rail-footer">
            <button
              type="button"
              className="rail-action"
              onClick={() => setNotifsOpen(true)}
            >
              <BellIcon size={20} />
              <span>Powiadomienia</span>
              {unreadNotifs > 0 && <span className="badge">{unreadNotifs}</span>}
            </button>

            <button
              type="button"
              className="rail-profile"
              onClick={() => setProfileOpen(true)}
            >
              <span className="mini-magnet" style={{ backgroundColor: state.me.color }}>
                {userInitial(state.me.name)}
              </span>
              <span className="rail-profile-name">{state.me.name}</span>
            </button>
          </div>
        </aside>

        {/* Mobile top bar */}
        <header className="top-bar">
          <div className="top-bar-brand">
            <span className="top-bar-title">Domownik</span>
            <span className="top-bar-pill">W domu {homeCount}/{state.users.length}</span>
          </div>
          <div className="top-bar-actions">
            <button
              type="button"
              className="icon-btn notif-btn"
              onClick={() => setNotifsOpen(true)}
              aria-label="Powiadomienia"
            >
              <BellIcon size={20} />
              {unreadNotifs > 0 && <span className="notif-dot">{unreadNotifs}</span>}
            </button>
            <button
              type="button"
              className="avatar-btn"
              style={{ backgroundColor: state.me.color }}
              onClick={() => setProfileOpen(true)}
              aria-label="Profil i ustawienia"
            >
              {userInitial(state.me.name)}
            </button>
          </div>
        </header>

        {/* Main scrollable content */}
        <main className="main-scroll" ref={mainRef} tabIndex={-1}>
          {alarmView === 'strip' && (
            <AlarmOverlay minimized entry={alarmEntry} onDismiss={dismissAlarm} />
          )}
          <div className="main-inner">
            {tab === 'fridge' && (
              <FridgeView state={state} onRefresh={refreshState} onToast={showToast} />
            )}
            {/* Stay mounted, so AI answers survive switching tabs. */}
            <div hidden={tab !== 'chef'}>
              <ChefView state={state} onRefresh={refreshState} onToast={showToast} />
            </div>
            {tab === 'home' && (
              <ActiveHomeView state={state} onRefresh={refreshState} onToast={showToast} />
            )}
            {tab === 'calendar' && (
              <CalendarView state={state} onRefresh={refreshState} onToast={showToast} />
            )}
            {tab === 'guard' && (
              <ActiveGuardView state={state} demo={guardDemo} onRefresh={refreshState} onToast={showToast} onDismiss={dismissAlarm} />
            )}
            {tab === 'shopping' && (
              <ShoppingView state={state} onRefresh={refreshState} onToast={showToast} />
            )}
            <div hidden={tab !== 'chat'}>
              <ActiveChatView active={tab === 'chat'} onRefresh={refreshState} onToast={showToast} />
            </div>
          </div>
        </main>

        {/* Mobile bottom tab bar */}
        <nav className="bottom-nav" aria-label="Zakładki aplikacji">
          {TABS.map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                className={`bottom-tab${active ? ' bottom-tab--active' : ''}`}
                aria-current={active ? 'page' : undefined}
                onClick={() => setTab(t.id)}
              >
                <span className="bottom-tab-icon">
                  <Icon size={21} />
                  {t.id === 'guard' && guardDot}
                </span>
                <span>{t.label}</span>
              </button>
            );
          })}
        </nav>

        <ProfileSheet
          open={profileOpen}
          state={state}
          onClose={() => setProfileOpen(false)}
          onRefresh={refreshState}
          onLogout={handleLogout}
          onToast={showToast}
        />

        <NotifsSheet
          open={notifsOpen}
          notifs={state.notifs}
          onClose={() => setNotifsOpen(false)}
          onRefresh={refreshState}
        />
      </div>

      {alarmView === 'full' && (
        <AlarmOverlay
          minimized={false}
          entry={alarmEntry}
          onDismiss={dismissAlarm}
          onShow={() => {
            setTab('guard');
            setAlarmMinimized(guard.deadline);
          }}
        />
      )}

      {toast && (
        <div className={`toast toast--${toast.tone}`} role="status" aria-live="polite">
          {toast.msg}
        </div>
      )}
    </>
  );
};
