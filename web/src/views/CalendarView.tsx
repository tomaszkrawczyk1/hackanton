import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError, serverNow } from '../api';
import { userInitial } from '../format';
import type { AppState, CalendarEvent, HouseholdUser } from '../types';
import { ChevronLeftIcon, ChevronRightIcon, PlusIcon, TrashIcon } from '../components/Icons';
import { Sheet } from '../components/Sheet';

interface CalendarViewProps {
  state: AppState;
  onRefresh: () => Promise<void>;
  onToast: (msg: string, tone?: 'info' | 'error') => void;
}

type Mode = 'day' | 'week' | 'month';

const HOUR_PX = 48;
const WEEKDAYS = ['Pon', 'Wt', 'Śr', 'Czw', 'Pt', 'Sob', 'Ndz'];
const MONTHS = ['styczeń', 'luty', 'marzec', 'kwiecień', 'maj', 'czerwiec', 'lipiec', 'sierpień', 'wrzesień', 'październik', 'listopad', 'grudzień'];
const MONTHS_SHORT = ['sty', 'lut', 'mar', 'kwi', 'maj', 'cze', 'lip', 'sie', 'wrz', 'paź', 'lis', 'gru'];
const FALLBACK_COLOR = '#0e7490';

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function addDays(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
}

function startOfWeek(d: Date): Date {
  return addDays(startOfDay(d), -((d.getDay() + 6) % 7));
}

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function ymd(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function hm(d: Date): string {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Wall-clock minutes since midnight, so blocks line up with the hour labels also on DST days. */
function minutesOfDay(d: Date): number {
  return d.getHours() * 60 + d.getMinutes();
}

function visibleRange(mode: Mode, anchor: Date): { from: Date; days: number } {
  if (mode === 'day') return { from: startOfDay(anchor), days: 1 };
  if (mode === 'week') return { from: startOfWeek(anchor), days: 7 };
  return { from: startOfWeek(new Date(anchor.getFullYear(), anchor.getMonth(), 1)), days: 42 };
}

function rangeTitle(mode: Mode, anchor: Date): string {
  if (mode === 'month') return `${MONTHS[anchor.getMonth()]} ${anchor.getFullYear()}`;
  if (mode === 'day') return `${anchor.getDate()} ${MONTHS_SHORT[anchor.getMonth()]} ${anchor.getFullYear()}`;
  const from = startOfWeek(anchor);
  const to = addDays(from, 6);
  if (from.getMonth() === to.getMonth()) return `${from.getDate()}–${to.getDate()} ${MONTHS_SHORT[to.getMonth()]} ${to.getFullYear()}`;
  return `${from.getDate()} ${MONTHS_SHORT[from.getMonth()]} – ${to.getDate()} ${MONTHS_SHORT[to.getMonth()]} ${to.getFullYear()}`;
}

function isLong(ev: CalendarEvent): boolean {
  return ev.end - ev.start >= 86_400;
}

function overlapsDay(ev: CalendarEvent, day: Date): boolean {
  return ev.start * 1000 < addDays(day, 1).getTime() && ev.end * 1000 > day.getTime();
}

function formatSpan(ev: CalendarEvent): string {
  const s = new Date(ev.start * 1000);
  const e = new Date(ev.end * 1000);
  const date = (d: Date) => `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}`;
  if (sameDay(s, e)) return `${date(s)}, ${hm(s)}–${hm(e)}`;
  return `${date(s)} ${hm(s)} – ${date(e)} ${hm(e)}`;
}

interface Placed {
  ev: CalendarEvent;
  top: number;
  height: number;
  col: number;
  cols: number;
}

/** Lays out one day's timed events side by side where they overlap, like Google Calendar. */
function layoutDay(events: CalendarEvent[], day: Date): Placed[] {
  const dayStart = day.getTime();
  const dayEnd = addDays(day, 1).getTime();
  const items = events
    .filter((ev) => !isLong(ev) && overlapsDay(ev, day))
    .map((ev) => {
      const s = Math.max(ev.start * 1000, dayStart);
      const e = Math.min(ev.end * 1000, dayEnd);
      const startMin = s === dayStart ? 0 : minutesOfDay(new Date(s));
      const endMin = e === dayEnd ? 24 * 60 : minutesOfDay(new Date(e));
      return { ev, startMin, endMin: Math.max(endMin, startMin + 20) };
    })
    .sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin);

  const out: Placed[] = [];
  let cluster: { item: (typeof items)[number]; col: number }[] = [];
  let colEnds: number[] = [];
  let clusterEnd = -1;
  const flush = () => {
    for (const c of cluster) {
      out.push({
        ev: c.item.ev,
        top: (c.item.startMin / 60) * HOUR_PX,
        height: ((c.item.endMin - c.item.startMin) / 60) * HOUR_PX,
        col: c.col,
        cols: colEnds.length,
      });
    }
    cluster = [];
    colEnds = [];
  };
  for (const item of items) {
    if (item.startMin >= clusterEnd) flush();
    let col = colEnds.findIndex((end) => end <= item.startMin);
    if (col === -1) {
      col = colEnds.length;
      colEnds.push(item.endMin);
    } else {
      colEnds[col] = item.endMin;
    }
    cluster.push({ item, col });
    clusterEnd = Math.max(clusterEnd, item.endMin);
  }
  flush();
  return out;
}

interface Draft {
  date: string;
  start: string;
  endDate: string;
  end: string;
}

export const CalendarView: React.FC<CalendarViewProps> = ({ state, onRefresh, onToast }) => {
  const [mode, setMode] = useState<Mode>(() => (window.matchMedia('(min-width: 700px)').matches ? 'week' : 'day'));
  const [anchor, setAnchor] = useState(() => startOfDay(new Date(serverNow())));
  const [events, setEvents] = useState<CalendarEvent[]>(state.events);
  const [hidden, setHidden] = useState<Set<number>>(new Set());
  const [draft, setDraft] = useState<Draft | null>(null);
  const [selected, setSelected] = useState<CalendarEvent | null>(null);
  const [now, setNow] = useState(() => new Date(serverNow()));
  const scrollRef = useRef<HTMLDivElement>(null);

  const usersById = useMemo(() => new Map<number, HouseholdUser>(state.users.map((u) => [u.id, u])), [state.users]);
  const colorOf = (id: number) => usersById.get(id)?.color ?? FALLBACK_COLOR;

  const { from, days } = visibleRange(mode, anchor);
  const fromMs = from.getTime();
  const toMs = addDays(from, days).getTime();
  // Polling replaces state.events every few seconds; refetch only when its content changes.
  const stateKey = state.events.map((e) => `${e.id}:${e.start}:${e.end}`).join(',');

  useEffect(() => {
    let cancelled = false;
    api
      .listEvents(Math.floor(fromMs / 1000), Math.floor(toMs / 1000))
      .then((res) => {
        if (!cancelled) setEvents(res.events);
      })
      .catch((err) => {
        if (!cancelled) onToast(err instanceof ApiError ? err.message : 'Nie udało się wczytać kalendarza.', 'error');
      });
    return () => {
      cancelled = true;
    };
  }, [fromMs, toMs, stateKey, onToast]);

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date(serverNow())), 60_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (mode !== 'month' && scrollRef.current) scrollRef.current.scrollTop = 7 * HOUR_PX;
  }, [mode]);

  const visible = useMemo(() => events.filter((e) => !hidden.has(e.user_id)), [events, hidden]);
  const dayList = useMemo(() => Array.from({ length: days }, (_, i) => addDays(new Date(fromMs), i)), [fromMs, days]);

  function shift(dir: -1 | 1) {
    if (mode === 'day') setAnchor((a) => addDays(a, dir));
    else if (mode === 'week') setAnchor((a) => addDays(a, 7 * dir));
    else setAnchor((a) => new Date(a.getFullYear(), a.getMonth() + dir, 1));
  }

  function toggleUser(id: number) {
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function openDraft(day: Date, hour = 9) {
    const end = Math.min(hour + 1, 23);
    setDraft({ date: ymd(day), start: `${pad(hour)}:00`, endDate: ymd(day), end: end === hour ? '23:59' : `${pad(end)}:00` });
  }

  function onGridClick(e: React.MouseEvent<HTMLDivElement>, day: Date) {
    if (e.target !== e.currentTarget) return;
    const y = e.clientY - e.currentTarget.getBoundingClientRect().top;
    openDraft(day, Math.max(0, Math.min(23, Math.floor(y / HOUR_PX))));
  }

  const renderChip = (ev: CalendarEvent, showTime: boolean) => (
    <button
      key={ev.id}
      type="button"
      className="cal-chip"
      style={{ '--ev': colorOf(ev.user_id) } as React.CSSProperties}
      onClick={() => setSelected(ev)}
      title={`${ev.title} · ${formatSpan(ev)}`}
    >
      {showTime && !isLong(ev) && <span className="cal-chip-time">{hm(new Date(ev.start * 1000))}</span>}
      <span className="cal-chip-title">{ev.title}</span>
    </button>
  );

  return (
    <div className="view-calm cal">
      <div className="page-head page-head--row">
        <div>
          <h1 className="page-title">Kalendarz</h1>
          <p className="page-sub">Kiedy kto ma plany i nie ma go w domu</p>
        </div>
        <button type="button" className="btn btn--primary btn--sm" onClick={() => openDraft(mode === 'month' ? startOfDay(now) : anchor)}>
          <PlusIcon size={16} />
          <span>Dodaj plan</span>
        </button>
      </div>

      <div className="cal-toolbar">
        <div className="cal-nav">
          <button type="button" className="btn btn--secondary btn--sm" onClick={() => setAnchor(startOfDay(now))}>
            Dziś
          </button>
          <button type="button" className="icon-btn" onClick={() => shift(-1)} aria-label="Wcześniej">
            <ChevronLeftIcon size={18} />
          </button>
          <button type="button" className="icon-btn" onClick={() => shift(1)} aria-label="Później">
            <ChevronRightIcon size={18} />
          </button>
          <h2 className="cal-range">{rangeTitle(mode, anchor)}</h2>
        </div>
        <div className="segmented cal-modes" role="group" aria-label="Widok kalendarza">
          {(['day', 'week', 'month'] as Mode[]).map((m) => (
            <button
              key={m}
              type="button"
              className={`seg-btn${mode === m ? ' seg-btn--active' : ''}`}
              aria-pressed={mode === m}
              onClick={() => setMode(m)}
            >
              {m === 'day' ? 'Dzień' : m === 'week' ? 'Tydzień' : 'Miesiąc'}
            </button>
          ))}
        </div>
      </div>

      <div className="cal-people" role="group" aria-label="Pokaż plany domowników">
        {state.users.map((u) => {
          const on = !hidden.has(u.id);
          return (
            <button
              key={u.id}
              type="button"
              className={`cal-person${on ? '' : ' cal-person--off'}`}
              style={{ '--ev': u.color } as React.CSSProperties}
              aria-pressed={on}
              onClick={() => toggleUser(u.id)}
            >
              <span className="cal-person-dot">{userInitial(u.name)}</span>
              {u.name}
            </button>
          );
        })}
      </div>

      {mode === 'month' ? (
        <div className="cal-month">
          {WEEKDAYS.map((w) => (
            <div key={w} className="cal-month-head">
              {w}
            </div>
          ))}
          {dayList.map((day) => {
            const list = visible.filter((ev) => overlapsDay(ev, day)).sort((a, b) => Number(isLong(b)) - Number(isLong(a)) || a.start - b.start);
            const outside = day.getMonth() !== anchor.getMonth();
            return (
              <div
                key={day.getTime()}
                className={`cal-month-cell${outside ? ' cal-month-cell--out' : ''}`}
                onClick={(e) => e.target === e.currentTarget && openDraft(day)}
              >
                <button
                  type="button"
                  className={`cal-daynum${sameDay(day, now) ? ' cal-daynum--today' : ''}`}
                  onClick={() => {
                    setAnchor(day);
                    setMode('day');
                  }}
                  aria-label={`Pokaż dzień ${day.getDate()} ${MONTHS_SHORT[day.getMonth()]}`}
                >
                  {day.getDate()}
                </button>
                {list.slice(0, 3).map((ev) => renderChip(ev, true))}
                {list.length > 3 && (
                  <button
                    type="button"
                    className="cal-more"
                    onClick={() => {
                      setAnchor(day);
                      setMode('day');
                    }}
                  >
                    +{list.length - 3} więcej
                  </button>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="cal-grid" style={{ '--days': days } as React.CSSProperties}>
          <div className="cal-grid-head">
            <div className="cal-gutter" />
            {dayList.map((day) => (
              <div key={day.getTime()} className={`cal-colhead${sameDay(day, now) ? ' cal-colhead--today' : ''}`}>
                <span className="cal-colhead-wd">{WEEKDAYS[(day.getDay() + 6) % 7]}</span>
                <span className="cal-colhead-num">{day.getDate()}</span>
              </div>
            ))}
          </div>
          <div className="cal-allday">
            <div className="cal-gutter cal-allday-label">cały dzień</div>
            {dayList.map((day) => (
              <div key={day.getTime()} className="cal-allday-cell">
                {visible.filter((ev) => isLong(ev) && overlapsDay(ev, day)).map((ev) => renderChip(ev, false))}
              </div>
            ))}
          </div>
          <div className="cal-scroll" ref={scrollRef}>
            <div className="cal-body" style={{ height: 24 * HOUR_PX }}>
              <div className="cal-gutter">
                {Array.from({ length: 23 }, (_, i) => (
                  <span key={i} className="cal-hour" style={{ top: (i + 1) * HOUR_PX }}>
                    {pad(i + 1)}:00
                  </span>
                ))}
              </div>
              {dayList.map((day) => (
                <div key={day.getTime()} className="cal-col" onClick={(e) => onGridClick(e, day)}>
                  {layoutDay(visible, day).map((p) => {
                    const user = usersById.get(p.ev.user_id);
                    // Like Google Calendar, overlapping blocks are wider than their column and later ones sit on top.
                    const width = p.col === p.cols - 1 ? 1 / p.cols : Math.min(1 - p.col / p.cols, 1.7 / p.cols);
                    return (
                      <button
                        key={p.ev.id}
                        type="button"
                        className={`cal-block${p.height < 36 ? ' cal-block--short' : ''}`}
                        style={
                          {
                            '--ev': colorOf(p.ev.user_id),
                            top: p.top,
                            height: p.height - 2,
                            left: `calc(${(p.col / p.cols) * 100}% + 2px)`,
                            width: `calc(${width * 100}% - 4px)`,
                          } as React.CSSProperties
                        }
                        onClick={() => setSelected(p.ev)}
                      >
                        <span className="cal-block-title">{p.ev.title}</span>
                        <span className="cal-block-meta">
                          {hm(new Date(p.ev.start * 1000))}–{hm(new Date(p.ev.end * 1000))}
                          {user ? ` · ${user.name}` : ''}
                        </span>
                      </button>
                    );
                  })}
                  {sameDay(day, now) && (
                    <div className="cal-now" style={{ top: (minutesOfDay(now) / 60) * HOUR_PX }} aria-hidden="true" />
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      <EventSheet
        draft={draft}
        onClose={() => setDraft(null)}
        onSaved={async () => {
          setDraft(null);
          await onRefresh();
          onToast('Dodano plan do kalendarza.');
        }}
        onError={(msg) => onToast(msg, 'error')}
      />

      <DetailSheet
        event={selected}
        user={selected ? usersById.get(selected.user_id) : undefined}
        canDelete={selected?.user_id === state.me.id}
        onClose={() => setSelected(null)}
        onDeleted={async () => {
          setSelected(null);
          await onRefresh();
          onToast('Usunięto plan z kalendarza.');
        }}
        onError={(msg) => onToast(msg, 'error')}
      />
    </div>
  );
};

interface EventSheetProps {
  draft: Draft | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onError: (msg: string) => void;
}

const EventSheet: React.FC<EventSheetProps> = ({ draft, onClose, onSaved, onError }) => {
  const [title, setTitle] = useState('');
  const [allDay, setAllDay] = useState(false);
  const [form, setForm] = useState<Draft>({ date: '', start: '', endDate: '', end: '' });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (draft) {
      setForm(draft);
      setTitle('');
      setAllDay(false);
    }
  }, [draft]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) {
      onError('Podaj nazwę planu.');
      return;
    }
    const start = allDay ? `${form.date}T00:00` : `${form.date}T${form.start}`;
    const end = allDay ? `${ymd(addDays(new Date(`${form.endDate}T00:00`), 1))}T00:00` : `${form.endDate}T${form.end}`;
    setBusy(true);
    try {
      await api.addEvent({ title: title.trim(), start, end, source: 'manual' });
      await onSaved();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Nie udało się dodać planu.');
    } finally {
      setBusy(false);
    }
  }

  const set = (k: keyof Draft) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    setForm((f) => {
      const next = { ...f, [k]: value };
      // Moving the start day past the end day drags the end day along.
      if (k === 'date' && next.endDate < value) next.endDate = value;
      return next;
    });
  };

  return (
    <Sheet open={draft !== null} onClose={onClose} title="Nowy plan" subtitle="Domownicy zobaczą, kiedy nie ma Cię w domu.">
      <form className="stack-form" onSubmit={handleSubmit}>
        <div className="form-group">
          <label htmlFor="cal-title">Co planujesz?</label>
          <input
            id="cal-title"
            type="text"
            placeholder="np. Kino, Trening, Wyjazd"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={100}
            autoFocus
            required
          />
        </div>
        <label className="cal-check">
          <input type="checkbox" checked={allDay} onChange={(e) => setAllDay(e.target.checked)} />
          Cały dzień
        </label>
        <div className="form-row-2">
          <div className="form-group">
            <label htmlFor="cal-date">Od dnia</label>
            <input id="cal-date" type="date" value={form.date} onChange={set('date')} required />
          </div>
          {!allDay && (
            <div className="form-group">
              <label htmlFor="cal-start">Godzina</label>
              <input id="cal-start" type="time" value={form.start} onChange={set('start')} required />
            </div>
          )}
        </div>
        <div className="form-row-2">
          <div className="form-group">
            <label htmlFor="cal-end-date">Do dnia</label>
            <input id="cal-end-date" type="date" value={form.endDate} min={form.date} onChange={set('endDate')} required />
          </div>
          {!allDay && (
            <div className="form-group">
              <label htmlFor="cal-end">Godzina</label>
              <input id="cal-end" type="time" value={form.end} onChange={set('end')} required />
            </div>
          )}
        </div>
        <button type="submit" className="btn btn--primary btn--full" disabled={busy}>
          {busy ? 'Zapisywanie…' : 'Dodaj do kalendarza'}
        </button>
      </form>
    </Sheet>
  );
};

interface DetailSheetProps {
  event: CalendarEvent | null;
  user?: HouseholdUser;
  canDelete: boolean;
  onClose: () => void;
  onDeleted: () => Promise<void>;
  onError: (msg: string) => void;
}

const DetailSheet: React.FC<DetailSheetProps> = ({ event, user, canDelete, onClose, onDeleted, onError }) => {
  const [busy, setBusy] = useState(false);
  if (!event) return null;

  async function handleDelete() {
    if (!event) return;
    setBusy(true);
    try {
      await api.deleteEvent(event.id);
      await onDeleted();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Nie udało się usunąć planu.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open onClose={onClose} title={event.title}>
      <div className="cal-detail" style={{ '--ev': user?.color ?? FALLBACK_COLOR } as React.CSSProperties}>
        <p className="cal-detail-row">
          <span className="cal-person-dot">{user ? userInitial(user.name) : '?'}</span>
          {user?.name ?? 'Domownik'}
        </p>
        <p className="cal-detail-row">{formatSpan(event)}</p>
        {event.source !== 'manual' && (
          <p className="hint-text">{event.source === 'ics' ? 'Z zaimportowanego kalendarza iCal' : 'Dodane przez czat'}</p>
        )}
        {canDelete && (
          <button type="button" className="btn btn--warn btn--full" disabled={busy} onClick={handleDelete}>
            <TrashIcon size={16} />
            <span>{busy ? 'Usuwanie…' : 'Usuń plan'}</span>
          </button>
        )}
      </div>
    </Sheet>
  );
};
