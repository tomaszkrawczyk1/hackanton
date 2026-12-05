import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../../api';
import type { AppState } from '../../types';
import { ChatView as DefaultChatView } from '../../views/ChatView';
import { AlertDot, ThemeToggle } from './bits';
import { ShieldIcon, SparkIcon } from './icons';

interface Props {
  active: boolean;
  onRefresh: () => Promise<void>;
  onToast: (msg: string, tone?: 'info' | 'error') => void;
}

const timeOf = (sec: number): string =>
  new Date(sec * 1000).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' });

const dayOf = (sec: number): string =>
  new Date(sec * 1000).toLocaleDateString('pl-PL', { weekday: 'short', day: '2-digit', month: '2-digit' });

export const ChatView: React.FC<Props> = (props) => {
  const [state, setState] = useState<AppState | null>(null);

  useEffect(() => {
    if (!props.active) return;
    let cancelled = false;
    const load = async () => {
      try {
        const next = await api.getState();
        if (!cancelled) setState(next);
      } catch {
        // Keep the last snapshot; the chat itself reports its own errors.
      }
    };
    void load();
    const id = window.setInterval(() => void load(), 15_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [props.active]);

  const homeUsers = useMemo(() => state?.users.filter((user) => user.status === 'home') ?? [], [state]);
  const nextEvents = useMemo(() => {
    const now = Math.floor(Date.now() / 1000);
    return [...(state?.events ?? [])]
      .filter((event) => event.end >= now)
      .sort((a, b) => a.start - b.start)
      .slice(0, 3);
  }, [state]);

  return (
    <div className="v02-chat-shell">
      <div className="v02-chat-main">
        <DefaultChatView {...props} />
      </div>

      <aside className="v02-chat-side" aria-label="Kontekst domu">
        <section className="v02-panel">
          <div className="v02-panel-head">
            <h2>KONTEKST DOMU</h2>
            <span className="v02-mono">LIVE</span>
          </div>
          <div className="v02-context-block">
            <span className="v02-label">W DOMU</span>
            <strong className="v02-context-big">
              {homeUsers.length}/{state?.users.length ?? 0}
            </strong>
            <ul className="v02-mini-list">
              {(state?.users ?? []).slice(0, 4).map((user) => (
                <li key={user.id}>
                  <span className="v02-mini-avatar" style={{ backgroundColor: user.color }}>
                    {user.name.slice(0, 1).toUpperCase()}
                  </span>
                  <span>{user.name}</span>
                  <span className="v02-mini-state">
                    <AlertDot tone={user.status === 'home' ? 'fresh' : 'neutral'} />
                    {user.status === 'home' ? 'W DOMU' : 'POZA'}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          <div className="v02-context-block">
            <span className="v02-label">NAJBLIŻSZE</span>
            {nextEvents.length === 0 ? (
              <p className="v02-context-empty">Brak wpisów. Powiedz „dopisz…”, a przygotuję propozycję.</p>
            ) : (
              <ul className="v02-event-mini">
                {nextEvents.map((event) => (
                  <li key={event.id}>
                    <span className="v02-mono">{dayOf(event.start)} · {timeOf(event.start)}</span>
                    <strong>{event.title}</strong>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="v02-context-block v02-context-block--guard">
            <span className="v02-label">STRAŻNIK</span>
            <div className="v02-guard-mini">
              <ShieldIcon size={22} />
              <strong>{state?.guard.status === 'alarm' ? 'ALARM' : state?.guard.status === 'counting' ? 'ODLICZANIE' : 'CZUWA'}</strong>
              <AlertDot tone={state?.guard.status === 'alarm' ? 'urgent' : state?.guard.status === 'counting' ? 'soon' : 'fresh'} />
            </div>
          </div>
        </section>

        <section className="v02-panel v02-panel--agent">
          <div className="v02-panel-head">
            <h2>AGENT</h2>
            <span className="v02-mono">PL</span>
          </div>
          <p className="v02-agent-copy">
            <SparkIcon size={18} />
            <span>Proponuje wpisy w kalendarzu, gości i odpowiedzi. Każdą zmianę potwierdzasz przyciskiem.</span>
          </p>
          <div className="v02-agent-rules">
            <span>01 · NIE ZMIENIA BEZ POTWIERDZENIA</span>
            <span>02 · ROZUMIE KONTEKST DOMU</span>
            <span>03 · ODPOWIADA PO POLSKU</span>
          </div>
        </section>

        <section className="v02-panel v02-panel--look">
          <div className="v02-look-row">
            <div>
              <span className="v02-label">WYGLĄD</span>
              <strong>JASNY / CIEMNY</strong>
            </div>
            <ThemeToggle />
          </div>
        </section>
      </aside>
    </div>
  );
};
