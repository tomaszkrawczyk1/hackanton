import React, { useMemo, useState } from 'react';
import { api, ApiError } from '../api';
import { formatTimeFromUnix, parseYMD, toLocalDateString, userInitial } from '../format';
import type { AppState, CalendarEvent, HouseholdUser } from '../types';
import { PlusIcon, TrashIcon, WifiIcon } from '../components/Icons';
import { Sheet } from '../components/Sheet';

interface HomeViewProps {
  state: AppState;
  onRefresh: () => Promise<void>;
  onToast: (msg: string, tone?: 'info' | 'error') => void;
}

const DAY_NAMES = ['Ndz', 'Pon', 'Wt', 'Śr', 'Czw', 'Pt', 'Sob'];
const MONTHS = ['sty', 'lut', 'mar', 'kwi', 'maj', 'cze', 'lip', 'sie', 'wrz', 'paź', 'lis', 'gru'];

export const HomeView: React.FC<HomeViewProps> = ({ state, onRefresh, onToast }) => {
  const [updatingPresence, setUpdatingPresence] = useState(false);
  const [addEventOpen, setAddEventOpen] = useState(false);
  const [deletingEventId, setDeletingEventId] = useState<number | null>(null);

  const usersById = useMemo(() => new Map<number, HouseholdUser>(state.users.map((u) => [u.id, u])), [state.users]);
  const meUser = usersById.get(state.me.id);

  const currentManualChoice: '' | 'home' | 'away' = meUser?.manual
    ? meUser.status
    : '';

  async function setPresence(value: '' | 'home' | 'away') {
    setUpdatingPresence(true);
    try {
      await api.patchMe({ presence: value });
      await onRefresh();
      onToast(
        value === ''
          ? 'Status ustawiony według kalendarza.'
          : value === 'home'
            ? 'Oznaczono: w domu.'
            : 'Oznaczono: poza domem.'
      );
    } catch (err) {
      onToast(err instanceof ApiError ? err.message : 'Nie udało się zmienić statusu.', 'error');
    } finally {
      setUpdatingPresence(false);
    }
  }

  async function handleDeleteEvent(id: number) {
    setDeletingEventId(id);
    try {
      await api.deleteEvent(id);
      await onRefresh();
      onToast('Usunięto wpis z kalendarza.');
    } catch (err) {
      onToast(err instanceof ApiError ? err.message : 'Nie udało się usunąć wpisu.', 'error');
    } finally {
      setDeletingEventId(null);
    }
  }

  const weekDays = useMemo(() => {
    const base = parseYMD(state.today) ?? new Date();
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(base.getTime() + i * 86_400_000);
      const ymd = d.toISOString().slice(0, 10);
      return {
        ymd,
        label: i === 0 ? 'Dziś' : i === 1 ? 'Jutro' : DAY_NAMES[d.getUTCDay()],
        dateText: `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`,
      };
    });
  }, [state.today]);

  const eventsByDay = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>();
    for (const day of weekDays) map.set(day.ymd, []);
    for (const ev of state.events) {
      const startDay = toLocalDateString(new Date(ev.start * 1000));
      const list = map.get(startDay);
      if (list) list.push(ev);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.start - b.start);
    }
    return map;
  }, [state.events, weekDays]);

  return (
    <div className="view-calm">
      <div className="page-head page-head--row">
        <div>
          <h1 className="page-title">Dom</h1>
          <p className="page-sub">Obecność domowników i wspólny plan tygodnia</p>
        </div>
        <button type="button" className="btn btn--primary btn--sm" onClick={() => setAddEventOpen(true)}>
          <PlusIcon size={16} />
          <span>Dodaj wpis</span>
        </button>
      </div>

      <section className="section-block">
        <h2 className="section-heading">Kto jest w domu</h2>
        <div className="clean-list">
          {state.users.map((u) => {
            const isHome = u.status === 'home';
            return (
              <div key={u.id} className="list-row">
                <div className="presence-user">
                  <span className="mini-magnet mini-magnet--lg" style={{ backgroundColor: u.color }}>
                    {userInitial(u.name)}
                  </span>
                  <div>
                    <div className="list-row-title">
                      {u.name} {u.id === state.me.id && <span className="muted-tag">(Ty)</span>}
                    </div>
                    <div className="list-row-sub">
                      {isHome
                        ? u.manual
                          ? 'W domu · ustawione ręcznie'
                          : u.wifi
                            ? 'W domu · telefon w Wi-Fi'
                            : 'W domu'
                        : u.until
                          ? `Poza domem do ${formatTimeFromUnix(u.until)}`
                          : 'Poza domem'}
                    </div>
                  </div>
                </div>
                <div className="presence-status">
                  <span
                    className={`wifi-mark${u.wifi ? ' wifi-mark--on' : ''}`}
                    role="img"
                    aria-label={u.wifi ? 'Telefon w Wi-Fi' : 'Telefon poza Wi-Fi'}
                    title={u.wifi ? 'Telefon w Wi-Fi' : 'Telefon poza Wi-Fi'}
                  >
                    <WifiIcon size={16} />
                  </span>
                  <span className={`status-badge status-badge--${u.status}`}>
                    {isHome ? 'W domu' : 'Poza domem'}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section className="section-block">
        <h2 className="section-heading">Twój status</h2>
        <div className="segmented" role="group" aria-label="Ręczny status obecności">
          <button
            type="button"
            className={`seg-btn${currentManualChoice === '' ? ' seg-btn--active' : ''}`}
            disabled={updatingPresence}
            onClick={() => setPresence('')}
          >
            Wg kalendarza
          </button>
          <button
            type="button"
            className={`seg-btn${currentManualChoice === 'home' ? ' seg-btn--active' : ''}`}
            disabled={updatingPresence}
            onClick={() => setPresence('home')}
          >
            W domu
          </button>
          <button
            type="button"
            className={`seg-btn${currentManualChoice === 'away' ? ' seg-btn--active' : ''}`}
            disabled={updatingPresence}
            onClick={() => setPresence('away')}
          >
            Poza domem
          </button>
        </div>
        <p className="hint-text section-note">
          Ręczny wybór obowiązuje do północy. Bez niego liczy się telefon w Wi-Fi Strażnika, a potem kalendarz.
        </p>
      </section>

      <section className="section-block">
        <h2 className="section-heading">Kalendarz tygodnia</h2>
        <div className="week-list">
          {weekDays.map((day) => {
            const list = eventsByDay.get(day.ymd) ?? [];
            return (
              <div key={day.ymd} className="day-group">
                <div className="day-header">
                  <strong>{day.label}</strong>
                  <span>{day.dateText}</span>
                </div>
                {list.length === 0 ? (
                  <p className="day-empty">Brak wpisów</p>
                ) : (
                  <div className="day-events">
                    {list.map((ev) => {
                      const user = usersById.get(ev.user_id);
                      const canDelete = ev.user_id === state.me.id;
                      return (
                        <div key={ev.id} className="event-row">
                          <span
                            className="event-bar"
                            style={{ backgroundColor: user?.color ?? '#0E7490' }}
                            aria-hidden="true"
                          />
                          <div className="event-main">
                            <div className="event-title">{ev.title}</div>
                            <div className="event-meta">
                              {formatTimeFromUnix(ev.start)}–{formatTimeFromUnix(ev.end)} · {user?.name ?? 'Domownik'}
                              {ev.source === 'ics' ? ' · iCal' : ev.source === 'chat' ? ' · czat' : ''}
                            </div>
                          </div>
                          {canDelete && (
                            <button
                              type="button"
                              className="icon-btn icon-btn--muted"
                              disabled={deletingEventId === ev.id}
                              onClick={() => handleDeleteEvent(ev.id)}
                              aria-label={`Usuń wpis ${ev.title}`}
                            >
                              <TrashIcon size={15} />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      <AddEventSheet
        open={addEventOpen}
        today={state.today}
        onClose={() => setAddEventOpen(false)}
        onSaved={async () => {
          setAddEventOpen(false);
          await onRefresh();
          onToast('Dodano wpis do kalendarza.');
        }}
        onError={(msg) => onToast(msg, 'error')}
      />
    </div>
  );
};

interface AddEventSheetProps {
  open: boolean;
  today: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onError: (msg: string) => void;
}

const AddEventSheet: React.FC<AddEventSheetProps> = ({ open, today, onClose, onSaved, onError }) => {
  const [title, setTitle] = useState('');
  const [date, setDate] = useState(today);
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('15:00');
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) {
      onError('Podaj nazwę wydarzenia.');
      return;
    }
    setBusy(true);
    try {
      await api.addEvent({
        title: title.trim(),
        start: `${date}T${startTime}`,
        end: `${date}T${endTime}`,
        source: 'manual',
      });
      setTitle('');
      await onSaved();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Nie udało się dodać wpisu.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title="Nowy wpis w kalendarzu" subtitle="Domownicy zobaczą, kiedy nie ma Cię w domu.">
      <form className="stack-form" onSubmit={handleSubmit}>
        <div className="form-group">
          <label htmlFor="ev-title">Nazwa</label>
          <input
            id="ev-title"
            type="text"
            placeholder="np. Zajęcia, Praca, Wyjazd"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
          />
        </div>
        <div className="form-group">
          <label htmlFor="ev-date">Dzień</label>
          <input id="ev-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
        </div>
        <div className="form-row-2">
          <div className="form-group">
            <label htmlFor="ev-start">Od</label>
            <input
              id="ev-start"
              type="time"
              value={startTime}
              onChange={(e) => setStartTime(e.target.value)}
              required
            />
          </div>
          <div className="form-group">
            <label htmlFor="ev-end">Do</label>
            <input
              id="ev-end"
              type="time"
              value={endTime}
              onChange={(e) => setEndTime(e.target.value)}
              required
            />
          </div>
        </div>
        <button type="submit" className="btn btn--primary btn--full" disabled={busy}>
          {busy ? 'Zapisywanie…' : 'Dodaj do kalendarza'}
        </button>
      </form>
    </Sheet>
  );
};
