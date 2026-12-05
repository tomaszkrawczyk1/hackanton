import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError, serverNow } from '../../api';
import type { AppState, GuardIncident, GuardLogKind } from '../../types';
import { DEMO_SCENARIOS, type DemoScenario, type GuardDemo } from '../../guardDemo';
import { GuardCameraPanel } from '../../components/GuardCameraPanel';
import { DoorIcon, PhoneIcon, PlusIcon, ResetIcon, TrashIcon } from '../../components/Icons';
import { CheckIcon, HandIcon, ShieldIcon, SirenIcon, WifiIcon } from './icons';
import { AlertDot, HazardTape, SirenBadge, ThemeToggle, WaveHand, useHotkeys } from './bits';

interface GuardViewProps {
  state: AppState;
  demo: GuardDemo;
  onRefresh: () => Promise<void>;
  onToast: (msg: string, tone?: 'info' | 'error') => void;
  onDismiss: () => Promise<void>;
}

const LOG_TONE: Record<GuardLogKind, string> = {
  door: 'neutral',
  countdown: 'soon',
  wifi: 'neutral',
  ok: 'fresh',
  guest: 'soon',
  alarm: 'urgent',
  dismiss: 'accent',
  device: 'neutral',
  reset: 'neutral',
};

function countdownText(sec: number): string {
  return `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
}

function logTime(sec: number): string {
  return new Date(sec * 1000).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export const GuardView: React.FC<GuardViewProps> = ({ state, demo, onRefresh, onToast, onDismiss }) => {
  const guard = state.guard;
  const [incidents, setIncidents] = useState<GuardIncident[]>([]);
  const [incidentsLoaded, setIncidentsLoaded] = useState(false);
  const [now, setNow] = useState(() => Math.floor(serverNow() / 1000));
  const [busy, setBusy] = useState('');
  const [guestName, setGuestName] = useState('');
  const [delay, setDelay] = useState(guard.delay);
  const [delayDirty, setDelayDirty] = useState(false);
  const [waveOpen, setWaveOpen] = useState(false);
  const [waveProgress, setWaveProgress] = useState(0);
  const [dialOpen, setDialOpen] = useState(false);
  const [dialCalling, setDialCalling] = useState(false);
  const [panelTab, setPanelTab] = useState<'devices' | 'log'>('devices');
  const waveTimer = useRef<number | null>(null);

  const usersById = useMemo(() => new Map(state.users.map((user) => [user.id, user])), [state.users]);
  const activeIncident = incidents.find((incident) => incident.status === 'verify' || incident.status === 'warning') ?? null;
  const alarmIncident = incidents.find((incident) => incident.status === 'alarm') ?? null;
  const remaining = guard.status === 'counting' ? Math.max(0, guard.deadline - now) : 0;
  const connected = guard.devices.filter((device) => device.connected).length;
  const warningVisible = guard.status === 'counting' || !!activeIncident;
  const alarmVisible = guard.status === 'alarm';
  const locked = busy !== '' || demo.active;

  useEffect(() => {
    if (!delayDirty) setDelay(guard.delay);
  }, [guard.delay, delayDirty]);

  useEffect(() => {
    const id = window.setInterval(() => setNow(Math.floor(serverNow() / 1000)), 500);
    return () => window.clearInterval(id);
  }, []);

  const loadIncidents = useCallback(async () => {
    try {
      const res = await api.getGuardIncidents();
      setIncidents(res.incidents ?? []);
    } catch {
      // The guard may be empty on a fresh install.
    } finally {
      setIncidentsLoaded(true);
    }
  }, []);

  useEffect(() => {
    void loadIncidents();
    const id = window.setInterval(() => void loadIncidents(), 4000);
    return () => window.clearInterval(id);
  }, [loadIncidents]);

  useEffect(() => {
    if (alarmVisible) setWaveOpen(false);
  }, [alarmVisible]);

  useEffect(() => {
    if (!waveOpen) {
      if (waveTimer.current) window.clearInterval(waveTimer.current);
      waveTimer.current = null;
      setWaveProgress(0);
      return;
    }
    setWaveProgress(0);
    const started = Date.now();
    waveTimer.current = window.setInterval(() => {
      setWaveProgress(Math.min(5, Math.floor((Date.now() - started) / 700)));
    }, 180);
    return () => {
      if (waveTimer.current) window.clearInterval(waveTimer.current);
      waveTimer.current = null;
    };
  }, [waveOpen]);

  async function run(key: string, action: () => Promise<unknown>, done?: string, fallback = 'Nie udało się.') {
    setBusy(key);
    try {
      await action();
      await onRefresh();
      await loadIncidents();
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

  async function confirmMe() {
    const myDevice = guard.devices.find((device) => device.user_id === state.me.id);
    if (activeIncident) {
      await run('confirm', () => api.confirmGuardIncident(activeIncident.id), 'Potwierdzono: to domownik.');
    } else if (alarmVisible) {
      await onDismiss();
      await loadIncidents();
      onToast('Alarm wyłączony.');
    } else if (guard.status === 'counting' && myDevice) {
      await run('wifi-me', () => api.guardWifi(myDevice.id, true), 'Twój telefon jest w Wi-Fi — odliczanie przerwane.');
    } else {
      onToast('Brak aktywnego incydentu do potwierdzenia.');
    }
    setWaveOpen(false);
  }

  async function handleAddGuest(event: React.FormEvent) {
    event.preventDefault();
    const name = guestName.trim();
    if (!name) return;
    if (await run('add', () => api.addGuardDevice(name), 'Dodano urządzenie gościa.')) setGuestName('');
  }

  async function saveDelay() {
    if (await run('delay', () => api.patchGuard(delay), `Odliczanie: ${delay} s.`)) setDelayDirty(false);
  }

  const openWave = useCallback(() => {
    setWaveOpen(true);
    setWaveProgress(0);
  }, []);

  useHotkeys(
    useCallback(
      (key) => {
        if (key === '5') openWave();
        if (key === 'Escape') {
          setWaveOpen(false);
          setDialOpen(false);
        }
      },
      [openWave]
    )
  );

  const statusTitle =
    guard.status === 'counting'
      ? `ODLICZANIE ${countdownText(remaining)}`
      : guard.status === 'alarm'
        ? 'ALARM'
        : 'CZUWA';
  const statusText =
    guard.status === 'counting'
      ? 'Ktoś wszedł, a w Wi-Fi nie ma żadnego domownika. Czekam na potwierdzenie.'
      : guard.status === 'alarm'
        ? 'Nikt nie potwierdził wejścia. Powiadomienia poszły do wszystkich.'
        : 'Drzwi zamknięte, wszyscy domownicy na miejscu. Nikt nieproszony nie wszedł.';

  return (
    <div className="v02-guard">
      <div className="v02-page-head">
        <div>
          <div className="v02-eyebrow">
            <ShieldIcon size={18} />
            <span>STRAŻNIK · CZUJNIK DRZWI + WI-FI</span>
          </div>
          <h1>STRAŻNIK</h1>
          <p className="v02-page-sub">Kamera, strefa ROI i obecność telefonów. Wszystko lokalnie, bez chmury.</p>
        </div>
        <div className="v02-head-actions">
          <ThemeToggle compact />
          <span className={`v02-status-chip v02-status-chip--${guard.status}`}>
            <AlertDot tone={alarmVisible ? 'urgent' : warningVisible ? 'soon' : 'fresh'} />
            {guard.status === 'counting' ? 'ODLICZANIE' : guard.status === 'alarm' ? 'ALARM' : 'CZUWA'}
          </span>
          <button type="button" className="v02-btn v02-btn--danger" onClick={() => setDialOpen(true)}>
            <SirenIcon size={20} />
            112 (DEMO)
          </button>
        </div>
      </div>

      <section className="v02-demo-strip" aria-label="Scenariusze prezentacji">
        {DEMO_SCENARIOS.map((scenario, index) => {
          const active = demo.run?.scenario === scenario.id;
          return (
            <button
              key={scenario.id}
              type="button"
              className={`v02-demo-card${active ? ' is-active' : ''}`}
              disabled={demo.active && !active}
              onClick={() => (active ? void demo.stop() : demo.start(scenario.id as DemoScenario))}
            >
              <span className="v02-demo-no">{String(index + 1).padStart(2, '0')}</span>
              <span className="v02-demo-copy">
                <strong>{scenario.title.toUpperCase()}</strong>
                <small>{scenario.text}</small>
              </span>
              <span className="v02-demo-state">{active ? 'STOP' : `${scenario.steps.length} KROKÓW`}</span>
            </button>
          );
        })}
      </section>

      {demo.run && (
        <div className={`v02-demo-run v02-demo-run--${demo.run.tone}`} role="status">
          <span className="v02-mono">SCENARIUSZ · {demo.run.scenario.toUpperCase()}</span>
          <strong>{demo.run.text}</strong>
          <span className="v02-mono">KROK {demo.run.step + 1}</span>
        </div>
      )}

      <div className="v02-guard-grid">
        <div className="v02-guard-main">
          {warningVisible && (
            <div className="v02-warning-banner" role="alert">
              <div className="v02-warning-banner-main">
                <HazardTape tone="warning" />
                <div className="v02-warning-banner-body">
                  <AlertDot tone="soon" />
                  <div>
                    <strong>WYKRYTO OBECNOŚĆ</strong>
                    <span>
                      {activeIncident?.status === 'verify'
                        ? 'Kamera widzi ruch. Pomachaj albo potwierdź „To ja”.'
                        : 'Ktoś wszedł, a w Wi-Fi nie ma żadnego domownika.'}
                    </span>
                  </div>
                  <span className="v02-warning-time v02-mono">
                    {activeIncident?.deadline
                      ? countdownText(Math.max(0, Math.round(activeIncident.deadline - now)))
                      : countdownText(remaining)}
                  </span>
                  <button type="button" className="v02-btn v02-btn--yellow" onClick={openWave}>
                    <HandIcon size={22} />
                    POMACHAJ
                  </button>
                  <button type="button" className="v02-btn v02-btn--paper" onClick={() => void confirmMe()} disabled={locked}>
                    TO JA
                  </button>
                </div>
                <HazardTape tone="warning" />
              </div>
            </div>
          )}

          <div className="v02-camera-slot">
            <div className="v02-slot-head">
              <span className="v02-label">KAMERA 01 · ROI</span>
              <span className="v02-mono">{warningVisible ? 'WERYFIKACJA' : 'PODGLĄD'}</span>
            </div>
            <GuardCameraPanel onToast={onToast} />
          </div>

          <section className={`v02-status-slab v02-status-slab--${guard.status}`} aria-live="polite">
            <div className="v02-status-main">
              <span className="v02-status-icon">
                {alarmVisible ? <SirenIcon size={40} /> : guard.status === 'counting' ? <HandIcon size={40} /> : <ShieldIcon size={40} />}
              </span>
              <div>
                <h2 id="guard-status-title" tabIndex={-1}>{statusTitle}</h2>
                <p>{statusText}</p>
              </div>
            </div>
            <div className="v02-metrics">
              <div><span>DRZWI</span><strong>{guard.log.some((entry) => entry.kind === 'door' && now - entry.created < 30) ? 'OTWARTE' : 'ZAMKNIĘTE'}</strong></div>
              <div><span>W WI-FI</span><strong>{connected}/{guard.devices.length}</strong></div>
              <div><span>ODLICZANIE</span><strong>{guard.delay} s</strong></div>
            </div>
            <div className="v02-status-actions">
              <button
                type="button"
                className="v02-btn v02-btn--paper"
                disabled={locked}
                onClick={() => void run('door', () => api.guardDoor(), undefined, 'Nie udało się otworzyć drzwi.')}
              >
                <DoorIcon size={20} />
                DRZWI OTWARTE
              </button>
              <button
                type="button"
                className="v02-btn v02-btn--ghost"
                disabled={locked}
                onClick={() => void run('reset', () => api.resetGuard(), 'Symulacja wyzerowana.')}
              >
                <ResetIcon size={18} />
                RESET
              </button>
              {alarmVisible && (
                <button type="button" className="v02-btn v02-btn--danger" disabled={locked} onClick={() => void confirmMe()}>
                  <ShieldIcon size={20} />
                  WYŁĄCZ ALARM
                </button>
              )}
            </div>
          </section>
        </div>

        <aside className="v02-guard-side">
          <section className={`v02-panel v02-panel--incident v02-panel--${activeIncident?.status ?? (alarmVisible ? 'alarm' : guard.status === 'counting' ? 'warning' : 'calm')}`}>
            <div className="v02-panel-head">
              <h2>{alarmVisible ? 'ALARM' : warningVisible ? 'WERYFIKACJA' : 'SPOKOJNIE'}</h2>
              <span className="v02-mono">{activeIncident ? `#${activeIncident.id}` : '—'}</span>
            </div>
            {alarmVisible ? (
              <>
                <SirenBadge>ALARM W DOMU</SirenBadge>
                <p className="v02-incident-copy">{alarmIncident?.reason || 'Nikt nie potwierdził wejścia.'}</p>
                <button type="button" className="v02-btn v02-btn--danger v02-btn--wide" onClick={() => void confirmMe()} disabled={locked}>
                  <ShieldIcon size={22} />
                  TO JA — WYŁĄCZ
                </button>
              </>
            ) : warningVisible ? (
              <>
                <SirenBadge>WYKRYTO OBECNOŚĆ</SirenBadge>
                <p className="v02-incident-copy">
                  {activeIncident?.reason || 'Kamera wykryła ruch w strefie ROI. Potwierdź tożsamość.'}
                </p>
                <div className="v02-incident-count v02-mono">
                  {countdownText(activeIncident?.deadline ? Math.max(0, Math.round(activeIncident.deadline - now)) : remaining)}
                </div>
                <div className="v02-incident-actions">
                  <button type="button" className="v02-btn v02-btn--yellow" onClick={openWave}>
                    <HandIcon size={22} />
                    POMACHAJ
                  </button>
                  <button type="button" className="v02-btn v02-btn--paper" onClick={() => void confirmMe()} disabled={locked}>
                    TO JA
                  </button>
                </div>
              </>
            ) : !incidentsLoaded ? (
              <div className="v02-loading" role="status">
                <span className="v02-loading-bar" />
                <span className="v02-loading-bar" />
                <span className="v02-mono">ŁADUJĘ INCYDENTY…</span>
              </div>
            ) : (
              <>
                <div className="v02-calm">
                  <CheckIcon size={34} />
                  <div>
                    <strong>BRAK INYCYDENTÓW</strong>
                    <p>Ostatnie zdarzenia są w dzienniku. Kamera pracuje, gdy ją włączysz.</p>
                  </div>
                </div>
                <button type="button" className="v02-btn v02-btn--paper v02-btn--wide" onClick={loadIncidents}>
                  ODŚWIEŻ
                </button>
              </>
            )}
          </section>

          <section className="v02-panel">
            <div className="v02-panel-head">
              <h2>PANEL</h2>
              <div className="v02-tabs">
                <button type="button" className={panelTab === 'devices' ? 'is-active' : ''} onClick={() => setPanelTab('devices')}>URZĄDZENIA</button>
                <button type="button" className={panelTab === 'log' ? 'is-active' : ''} onClick={() => setPanelTab('log')}>DZIENNIK</button>
              </div>
            </div>

            {panelTab === 'devices' ? (
              <>
                <ul className="v02-devices">
                  {guard.devices.map((device) => {
                    const owner = device.user_id != null ? usersById.get(device.user_id) : undefined;
                    const title = owner ? owner.name : device.name;
                    const on = device.connected === 1;
                    return (
                      <li key={device.id} className="v02-device">
                        <span className="v02-device-avatar" aria-hidden="true">
                          {owner ? title.slice(0, 1).toUpperCase() : <PhoneIcon size={18} />}
                        </span>
                        <div className="v02-device-main">
                          <strong>{title}{owner?.id === state.me.id ? ' (Ty)' : ''}</strong>
                          <span>{device.trusted ? 'TELEFON · ZAUFANY' : 'GOŚĆ · NIEZAUFANY'} · {on ? 'W WI-FI' : 'POZA WI-FI'}</span>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={on}
                          aria-label={`Wi-Fi: ${title}`}
                          className={`v02-switch${on ? ' is-on' : ''}`}
                          disabled={locked}
                          onClick={() => void run(`wifi${device.id}`, () => api.guardWifi(device.id, !on))}
                        >
                          <WifiIcon size={16} />
                          <span className="v02-switch-track"><span /></span>
                        </button>
                        {!device.trusted && (
                          <button
                            type="button"
                            className="v02-icon-btn"
                            aria-label={`Usuń ${device.name}`}
                            disabled={locked}
                            onClick={() => void run(`del${device.id}`, () => api.deleteGuardDevice(device.id), 'Usunięto urządzenie gościa.')}
                          >
                            <TrashIcon size={16} />
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
                <form className="v02-inline-form" onSubmit={handleAddGuest}>
                  <input
                    type="text"
                    value={guestName}
                    maxLength={40}
                    placeholder="Gość, np. Laptop Oli"
                    aria-label="Nazwa urządzenia gościa"
                    onChange={(event) => setGuestName(event.target.value)}
                  />
                  <button type="submit" className="v02-btn v02-btn--paper v02-btn--sm" disabled={locked || guestName.trim().length < 2}>
                    <PlusIcon size={18} />
                    DODAJ
                  </button>
                </form>
                <div className="v02-delay">
                  <label htmlFor="v02-guard-delay">CZAS NA POWRÓT: <strong>{delay} s</strong></label>
                  <input
                    id="v02-guard-delay"
                    type="range"
                    min={10}
                    max={60}
                    step={5}
                    value={delay}
                    onChange={(event) => {
                      setDelay(Number(event.target.value));
                      setDelayDirty(true);
                    }}
                  />
                  <button type="button" className="v02-btn v02-btn--sm" disabled={locked || !delayDirty || delay === guard.delay} onClick={() => void saveDelay()}>
                    ZAPISZ
                  </button>
                </div>
              </>
            ) : (
              <ol className="v02-log">
                {guard.log.length === 0 ? (
                  <li className="v02-log-empty">Na razie nic się nie wydarzyło.</li>
                ) : (
                  guard.log.slice(0, 8).map((entry) => (
                    <li key={entry.id} className={`v02-log-row v02-log-row--${LOG_TONE[entry.kind] ?? 'neutral'}`}>
                      <span className="v02-log-dot" aria-hidden="true" />
                      <div>
                        <p>{entry.text}</p>
                        <time dateTime={new Date(entry.created * 1000).toISOString()}>{logTime(entry.created)}</time>
                      </div>
                    </li>
                  ))
                )}
              </ol>
            )}
          </section>
        </aside>
      </div>

      {waveOpen && (
        <div className="v02-wave-modal" role="dialog" aria-modal="true" aria-labelledby="v02-wave-title">
          <div className="v02-wave-card">
            <div className="v02-wave-card-head">
              <span className="v02-live"><AlertDot tone="soon" /> WERYFIKACJA</span>
              <button type="button" className="v02-modal-close" onClick={() => setWaveOpen(false)} aria-label="Zamknij">×</button>
            </div>
            <div className="v02-wave-card-body">
              <div className="v02-camera v02-camera--modal">
                <span className="v02-cam-tag">KAMERA 01 · ROI</span>
                <WaveHand progress={waveProgress} />
                <span className="v02-camera-foot v02-mono">WYKRYWAM RUCH… {waveProgress >= 5 ? 'OK' : '12 kl./s'}</span>
              </div>
              <div className="v02-wave-copy">
                <h2 id="v02-wave-title">POMACHAJ<br />DO KAMERY</h2>
                <p>Zostań w kadrze 2 sekundy. Po ruchu w ROI potwierdzimy obecność.</p>
                <div className="v02-wave-actions">
                  <button type="button" className="v02-btn v02-btn--yellow v02-btn--big" onClick={() => void confirmMe()} disabled={locked}>
                    <CheckIcon size={24} />
                    TO JA
                  </button>
                  <button type="button" className="v02-btn v02-btn--paper" onClick={() => setWaveOpen(false)}>
                    ANULUJ
                  </button>
                </div>
                <p className="v02-mono v02-muted">DEMO: DETEKCJA RUCHU, NIE ROZPOZNAWANIE GESTÓW</p>
              </div>
            </div>
          </div>
        </div>
      )}

      {dialOpen && (
        <div className="v02-modal-backdrop" role="presentation" onClick={() => setDialOpen(false)}>
          <div className="v02-modal" role="dialog" aria-modal="true" aria-labelledby="v02-guard-dial" onClick={(event) => event.stopPropagation()}>
            <div className="v02-modal-head">
              <h3 id="v02-guard-dial">SYMULACJA 112</h3>
              <button type="button" className="v02-modal-close" onClick={() => setDialOpen(false)} aria-label="Zamknij">×</button>
            </div>
            <div className="v02-dial-number">112</div>
            <p className="v02-dial-copy">To tylko demonstracja. Aplikacja nie wykonuje prawdziwych połączeń alarmowych.</p>
            <p className="v02-mono">{dialCalling ? 'SYMULOWANIE POŁĄCZENIA…' : 'GOTOWY DO SYMULACJI'}</p>
            <div className="v02-modal-actions">
              <button type="button" className={`v02-btn ${dialCalling ? 'v02-btn--paper' : 'v02-btn--danger'}`} onClick={() => setDialCalling((value) => !value)}>
                {dialCalling ? 'ZAKOŃCZ SYMULACJĘ' : 'SYMULUJ POŁĄCZENIE'}
              </button>
              <button type="button" className="v02-btn v02-btn--ghost" onClick={() => setDialOpen(false)}>ZAMKNIJ</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
