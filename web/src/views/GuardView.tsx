import React, { useEffect, useMemo, useState } from 'react';
import { api, ApiError, serverNow } from '../api';
import { formatDateTimeShort, toLocalDateString, userInitial } from '../format';
import type { AppState, GuardLogKind } from '../types';
import { formatCountdown, GuardHouse } from '../components/GuardHouse';
import { GuardDemoPanel } from '../components/GuardDemoPanel';
import { GuardCameraPanel } from '../components/GuardCameraPanel';
import type { GuardDemo } from '../guardDemo';
import {
  AlertIcon,
  CheckIcon,
  DoorIcon,
  GuestIcon,
  PhoneIcon,
  PlusIcon,
  ResetIcon,
  ShieldIcon,
  TimerIcon,
  TrashIcon,
  WifiIcon,
} from '../components/Icons';

interface GuardViewProps {
  state: AppState;
  demo: GuardDemo;
  onRefresh: () => Promise<void>;
  onToast: (msg: string, tone?: 'info' | 'error') => void;
  onDismiss: () => Promise<void>;
}

// How long the drawing shows the door open after a door event (there is no "closed" event).
const DOOR_OPEN_SEC = 30;

const LOG_LOOK: Record<GuardLogKind, { icon: React.FC<{ size?: number }>; tone: string }> = {
  door: { icon: DoorIcon, tone: 'neutral' },
  countdown: { icon: TimerIcon, tone: 'soon' },
  wifi: { icon: WifiIcon, tone: 'neutral' },
  ok: { icon: CheckIcon, tone: 'fresh' },
  guest: { icon: GuestIcon, tone: 'soon' },
  alarm: { icon: AlertIcon, tone: 'urgent' },
  dismiss: { icon: ShieldIcon, tone: 'accent' },
  device: { icon: PhoneIcon, tone: 'neutral' },
  reset: { icon: ResetIcon, tone: 'neutral' },
};

/** Server time in whole seconds, refreshed a few times per second. */
function useServerSeconds(): number {
  const [now, setNow] = useState(() => Math.floor(serverNow() / 1000));
  useEffect(() => {
    const id = window.setInterval(() => setNow(Math.floor(serverNow() / 1000)), 250);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

function formatLogTime(unixSec: number, today: string): string {
  const d = new Date(unixSec * 1000);
  if (toLocalDateString(d) !== today) return formatDateTimeShort(unixSec);
  return d.toLocaleTimeString('pl-PL', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZone: 'Europe/Warsaw',
  });
}

export const GuardView: React.FC<GuardViewProps> = ({ state, demo, onRefresh, onToast, onDismiss }) => {
  const { guard } = state;
  const nowSec = useServerSeconds();
  const [busy, setBusy] = useState('');
  const [guestName, setGuestName] = useState('');
  const [delay, setDelay] = useState(guard.delay);
  const [delayDirty, setDelayDirty] = useState(false);

  useEffect(() => {
    if (!delayDirty) setDelay(guard.delay);
  }, [guard.delay, delayDirty]);

  const usersById = useMemo(() => new Map(state.users.map((u) => [u.id, u])), [state.users]);
  const remaining = guard.status === 'counting' ? Math.max(0, guard.deadline - nowSec) : 0;
  const lastDoor = guard.log.find((e) => e.kind === 'door' || e.kind === 'countdown');
  const doorOpen = !!lastDoor && nowSec - lastDoor.created < DOOR_OPEN_SEC;
  const connectedCount = guard.devices.filter((d) => d.connected).length;
  // Manual controls wait while a presentation scenario drives the guard.
  const locked = busy !== '' || demo.active;

  async function run(key: string, action: () => Promise<unknown>, done?: string, fallback = 'Nie udało się.') {
    setBusy(key);
    try {
      await action();
      await onRefresh();
      if (done) onToast(done);
      return true;
    } catch (err) {
      onToast(err instanceof ApiError ? err.message : fallback, 'error');
      await onRefresh();
      return false;
    } finally {
      setBusy('');
    }
  }

  async function handleAddGuest(e: React.FormEvent) {
    e.preventDefault();
    const name = guestName.trim();
    if (!name) return;
    if (await run('add', () => api.addGuardDevice(name), 'Dodano urządzenie gościa.')) setGuestName('');
  }

  async function handleSaveDelay() {
    if (await run('delay', () => api.patchGuard(delay), `Odliczanie: ${delay} s.`)) setDelayDirty(false);
  }

  async function handleDismiss() {
    setBusy('dismiss');
    try {
      await onDismiss();
    } finally {
      setBusy('');
    }
  }

  const statusTitle =
    guard.status === 'counting'
      ? `Odliczanie ${formatCountdown(remaining)}`
      : guard.status === 'alarm'
        ? 'ALARM'
        : 'Czuwa';
  const statusText =
    guard.status === 'counting'
      ? 'Ktoś wszedł, a nikogo z domowników nie ma. Czekam, aż zaufany telefon połączy się z Wi-Fi.'
      : guard.status === 'alarm'
        ? 'Nikt z domowników ani znany gość nie połączył się z Wi-Fi. Wszyscy dostali powiadomienie.'
        : 'Gdy drzwi się otworzą, a w Wi-Fi nie ma żadnego telefonu domownika, zacznie się odliczanie.';

  return (
    <div className="view-calm">
      <div className="page-head">
        <h1 className="page-title">Strażnik</h1>
        <p className="page-sub">Czujnik drzwi i domowe Wi-Fi (symulacja)</p>
      </div>

      <GuardDemoPanel demo={demo} delay={guard.delay} />

      <GuardCameraPanel onToast={onToast} />

      <div className="guard-layout">
        <section className={`section-block guard-status guard-status--${guard.status}`} aria-live="polite">
          <div className="guard-status-head">
            <span className="guard-status-icon" aria-hidden="true">
              {guard.status === 'alarm' ? <AlertIcon size={24} /> : guard.status === 'counting' ? <TimerIcon size={24} /> : <ShieldIcon size={24} />}
            </span>
            <div className="guard-status-main">
              <h2 id="guard-status-title" className="guard-status-title" tabIndex={-1}>
                {statusTitle}
              </h2>
              <p className="guard-status-text">{statusText}</p>
            </div>
          </div>

          <GuardHouse guard={guard} users={state.users} doorOpen={doorOpen} remaining={remaining} />

          <p className="guard-caption">
            <span>
              Drzwi: <strong>{doorOpen ? 'otwarte' : 'zamknięte'}</strong>
            </span>
            <span>
              W Wi-Fi: <strong>{connectedCount}</strong> z {guard.devices.length}
            </span>
            <span>
              Odliczanie: <strong>{guard.delay} s</strong>
            </span>
          </p>

          <div className="guard-controls">
            {guard.status === 'alarm' && (
              <button type="button" className="btn btn--danger" disabled={locked} onClick={handleDismiss}>
                <ShieldIcon size={18} />
                <span>Wyłącz alarm</span>
              </button>
            )}
            <button
              type="button"
              className="btn btn--secondary"
              disabled={locked}
              onClick={() => run('door', () => api.guardDoor(), undefined, 'Nie udało się otworzyć drzwi.')}
            >
              <DoorIcon size={18} />
              <span>Drzwi otwarte</span>
            </button>
            <button
              type="button"
              className="btn btn--secondary"
              disabled={locked}
              onClick={() => run('reset', () => api.resetGuard(), 'Symulacja wyzerowana.')}
            >
              <ResetIcon size={18} />
              <span>Reset</span>
            </button>
          </div>
        </section>

        <div className="guard-side">
          <section className="section-block">
            <h2 className="section-heading">Urządzenia</h2>
            <div className="clean-list">
              {guard.devices.map((d) => {
                const owner = d.user_id != null ? usersById.get(d.user_id) : undefined;
                const on = d.connected === 1;
                const title = owner ? owner.name : d.name;
                return (
                  <div key={d.id} className="list-row">
                    <div className="presence-user">
                      {d.trusted ? (
                        <span className="mini-magnet mini-magnet--lg" style={{ backgroundColor: owner?.color ?? 'var(--accent)' }}>
                          {userInitial(title)}
                        </span>
                      ) : (
                        <span className="guest-magnet" aria-hidden="true">
                          <GuestIcon size={17} />
                        </span>
                      )}
                      <div className="list-row-main">
                        <div className="list-row-title">
                          {title} {owner && owner.id === state.me.id && <span className="muted-tag">(Ty)</span>}
                        </div>
                        <div className="list-row-sub">
                          {d.trusted ? 'Telefon · zaufany' : 'Gość · niezaufane'} · {on ? 'w Wi-Fi' : 'poza Wi-Fi'}
                        </div>
                      </div>
                    </div>
                    <div className="guard-device-actions">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={on}
                        aria-label={`Wi-Fi: ${title}`}
                        className={`wifi-switch${on ? ' wifi-switch--on' : ''}`}
                        disabled={locked}
                        onClick={() => run(`wifi${d.id}`, () => api.guardWifi(d.id, !on))}
                      >
                        <WifiIcon size={15} />
                        <span className="wifi-switch-track" aria-hidden="true">
                          <span className="wifi-switch-knob" />
                        </span>
                      </button>
                      {!d.trusted && (
                        <button
                          type="button"
                          className="icon-btn icon-btn--muted"
                          aria-label={`Usuń ${d.name}`}
                          disabled={locked}
                          onClick={() => run(`del${d.id}`, () => api.deleteGuardDevice(d.id), 'Usunięto urządzenie gościa.')}
                        >
                          <TrashIcon size={15} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <form className="guard-add-form" onSubmit={handleAddGuest}>
              <input
                type="text"
                value={guestName}
                maxLength={40}
                placeholder="Gość, np. Laptop Oli"
                aria-label="Nazwa urządzenia gościa"
                onChange={(e) => setGuestName(e.target.value)}
              />
              <button type="submit" className="btn btn--secondary" disabled={locked || guestName.trim().length < 2}>
                <PlusIcon size={18} />
                <span>Dodaj</span>
              </button>
            </form>

            <div className="guard-delay">
              <label htmlFor="guard-delay" className="guard-delay-label">
                Czas na powrót domownika: <strong>{delay} s</strong>
              </label>
              <div className="guard-delay-row">
                <input
                  id="guard-delay"
                  type="range"
                  min={10}
                  max={60}
                  step={5}
                  value={delay}
                  onChange={(e) => {
                    setDelay(Number(e.target.value));
                    setDelayDirty(true);
                  }}
                />
                <button
                  type="button"
                  className="btn btn--primary btn--sm"
                  disabled={locked || !delayDirty || delay === guard.delay}
                  onClick={handleSaveDelay}
                >
                  Zapisz
                </button>
              </div>
              <p className="hint-text">Dotyczy następnego wejścia.</p>
            </div>
          </section>

          <section className="section-block">
            <h2 className="section-heading">Dziennik</h2>
            {guard.log.length === 0 ? (
              <p className="empty-inline">Na razie nic się nie wydarzyło.</p>
            ) : (
              <ol className="guard-log">
                {guard.log.map((e) => {
                  const look = LOG_LOOK[e.kind] ?? LOG_LOOK.door;
                  const Icon = look.icon;
                  return (
                    <li key={e.id} className="guard-log-item">
                      <span className={`guard-log-icon guard-log-icon--${look.tone}`} aria-hidden="true">
                        <Icon size={15} />
                      </span>
                      <div className="guard-log-main">
                        <p className="guard-log-text">{e.text}</p>
                        <time className="guard-log-time" dateTime={new Date(e.created * 1000).toISOString()}>
                          {formatLogTime(e.created, state.today)}
                        </time>
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
