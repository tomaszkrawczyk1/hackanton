import type {
  AppState,
  CalendarEvent,
  ChatAction,
  ChatHistoryMessage,
  DomofonExpected,
  DomofonExpectedAction,
  DomofonSchedule,
  DomofonState,
  GuardCameraConfig,
  GuardIncident,
} from './types';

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
let nextId = 700;

let guardCameraConfig: GuardCameraConfig = {
  roi: { x: 0.15, y: 0.2, width: 0.7, height: 0.6 },
  enabled: true,
};

const guardIncidents: GuardIncident[] = [
  {
    id: 901,
    status: 'verify',
    opened_at: Math.floor(Date.now() / 1000) - 45,
    deadline: Math.floor(Date.now() / 1000) + 180,
    reason: 'Wykryto ruch w strefie ROI drzwi, a żaden domownik nie jest w domu.',
    has_clip: true,
  },
  {
    id: 900,
    status: 'cleared',
    opened_at: unixAt(now, -1, 19, 12),
    deadline: unixAt(now, -1, 19, 13),
    reason: 'Potwierdzono przez Tomka („To ja”).',
    has_clip: false,
  },
];

const chatHistories = new Map<string, ChatHistoryMessage[]>();

const appState: AppState = {
  me: {
    id: 1,
    name: 'Tomek',
    color: '#0E7490',
    diet: '',
    allergens: ['orzeszki ziemne'],
  },
  today,
  users: [
    {
      id: 1,
      name: 'Tomek',
      color: '#0E7490',
      status: 'home',
      until: 0,
      manual: false,
    },
    {
      id: 2,
      name: 'Ola',
      color: '#8A4FB0',
      status: 'away',
      until: unixAt(now, 0, 18, 30),
      manual: false,
    },
    {
      id: 3,
      name: 'Kuba',
      color: '#2F8F5B',
      status: 'home',
      until: 0,
      manual: true,
    },
  ],
  events: [
    {
      id: 11,
      user_id: 2,
      title: 'Zajęcia na uczelni',
      start: unixAt(now, 0, 14, 0),
      end: unixAt(now, 0, 18, 30),
      source: 'ics',
      status: 'away',
    },
    {
      id: 12,
      user_id: 1,
      title: 'Praca zdalna z domu',
      start: unixAt(now, 1, 9, 0),
      end: unixAt(now, 1, 17, 0),
      source: 'manual',
      status: 'home',
    },
  ],
  notifs: [
    {
      id: 1,
      title: 'Domofon AI',
      body: 'Kurier InPost pyta, o której ktoś będzie w domu.',
      created: Math.floor(Date.now() / 1000) - 120,
      read: 0,
    },
  ],
};

const domofonState: DomofonState = {
  visits: [
    {
      id: 101,
      mode: 'live',
      name: 'Kurier InPost',
      purpose: 'Paczka do odbioru',
      created: Math.floor(Date.now() / 1000) - 160,
      ended: 0,
      outcome: 'waiting',
      opened: 0,
      transcript: [
        {
          role: 'visitor',
          text: 'Dzień dobry, mam paczkę dla państwa Krawczyków.',
          at: Math.floor(Date.now() / 1000) - 155,
        },
        {
          role: 'assistant',
          text: 'Dzień dobry! Sprawdzam dyspozycje domowników. Chwileczkę…',
          at: Math.floor(Date.now() / 1000) - 150,
        },
        {
          role: 'assistant',
          text: 'Zapytałem domowników, o której ktoś będzie lub czy zostawić paczkę u sąsiada.',
          at: Math.floor(Date.now() / 1000) - 140,
        },
      ],
    },
    {
      id: 100,
      mode: 'live',
      name: 'Koleżanki Zosi',
      purpose: 'Wizyta umówiona',
      created: unixAt(now, -1, 16, 2),
      ended: unixAt(now, -1, 16, 4),
      outcome: 'opened',
      opened: unixAt(now, -1, 16, 3),
      transcript: [
        {
          role: 'visitor',
          text: 'Cześć, jesteśmy koleżankami Zosi, umawiałyśmy się na 16.',
          at: unixAt(now, -1, 16, 2),
        },
        {
          role: 'assistant',
          text: 'Cześć! Zosia zostawiła informację, żeby was wpuścić. Już otwieram drzwi.',
          at: unixAt(now, -1, 16, 3),
        },
        {
          role: 'system',
          text: 'Drzwi otwarte automatycznie.',
          at: unixAt(now, -1, 16, 3),
        },
      ],
    },
  ],
  requests: [
    {
      id: 201,
      visit_id: 101,
      kind: 'question',
      member_id: null,
      text: 'Kurier pyta, o której ktoś będzie w domu albo czy zostawić paczkę u sąsiada.',
      decision: '',
      answer: '',
      created: Math.floor(Date.now() / 1000) - 140,
    },
    {
      id: 202,
      visit_id: 101,
      kind: 'call',
      member_id: 1,
      text: 'Kurier InPost prosi o rozmowę z Tobą.',
      decision: '',
      answer: '',
      created: Math.floor(Date.now() / 1000) - 85,
    },
  ],
  expected_visitors: [
    {
      id: 301,
      user_id: 1,
      name: 'Kurier InPost',
      purpose: 'Paczka z Allegro',
      start: unixAt(now, 0, 9, 0),
      end: unixAt(now, 0, 18, 0),
      action: 'leave_package',
      instructions: 'Paczkę zostaw u sąsiada spod 4',
    },
    {
      id: 302,
      user_id: 2,
      name: 'Koleżanki Zosi',
      purpose: 'Wspólna nauka',
      start: unixAt(now, 0, 15, 45),
      end: unixAt(now, 0, 17, 30),
      action: 'open',
      instructions: 'Wpuść od razu na klatkę',
    },
  ],
  fixed_schedules: [
    { id: 401, user_id: 1, weekday: 1, start: '08:30', end: '16:30', title: 'Praca (biuro)', status: 'away' },
    { id: 402, user_id: 1, weekday: 2, start: '08:30', end: '16:30', title: 'Praca (biuro)', status: 'away' },
    { id: 403, user_id: 1, weekday: 3, start: '08:30', end: '16:30', title: 'Praca (biuro)', status: 'away' },
    { id: 404, user_id: 1, weekday: 3, start: '18:00', end: '20:00', title: 'Siłownia', status: 'away' },
    { id: 405, user_id: 2, weekday: 1, start: '09:00', end: '14:30', title: 'Uczelnia', status: 'away' },
    { id: 406, user_id: 2, weekday: 2, start: '17:00', end: '21:00', title: 'W domu', status: 'home' },
    { id: 407, user_id: 3, weekday: 1, start: '08:00', end: '15:00', title: 'Szkoła', status: 'away' },
  ],
};

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

export async function mockRequest<T>(path: string, method = 'GET', json?: unknown): Promise<T> {
  await sleep(120);

  if (path === '/api/mobile/login' && method === 'POST') {
    const body = (json ?? {}) as { name?: string };
    if (body.name?.trim()) {
      appState.me.name = body.name.trim();
      const meUser = appState.users.find((u) => u.id === appState.me.id);
      if (meUser) meUser.name = appState.me.name;
    }
    return { token: 'mock-bearer-token-domownik', expires: Math.floor(Date.now() / 1000) + 86400 * 7 } as T;
  }

  if (path === '/api/mobile/push' && method === 'POST') {
    return { ok: true } as T;
  }

  if (path === '/api/mobile/logout' && method === 'POST') {
    return { ok: true } as T;
  }

  if (path === '/api/state' && method === 'GET') {
    return {
      ...appState,
      users: appState.users.map((u) => ({ ...u })),
      events: appState.events.map((e) => ({ ...e })),
      notifs: appState.notifs.map((n) => ({ ...n })),
    } as T;
  }

  if (path === '/api/me' && method === 'PATCH') {
    const body = (json ?? {}) as { presence?: '' | 'home' | 'away' };
    const me = appState.users.find((u) => u.id === appState.me.id);
    if (me && body.presence !== undefined) {
      if (body.presence === '') {
        me.manual = false;
        me.status = 'home';
      } else {
        me.manual = true;
        me.status = body.presence;
      }
    }
    return { ok: true } as T;
  }

  if (path === '/api/events' && method === 'POST') {
    const body = json as {
      title: string;
      start: string;
      end: string;
      source?: 'manual' | 'chat';
      status?: 'home' | 'away';
    };
    const ev: CalendarEvent = {
      id: nextId++,
      user_id: appState.me.id,
      title: body.title,
      start: Math.floor(new Date(body.start).getTime() / 1000),
      end: Math.floor(new Date(body.end).getTime() / 1000),
      source: body.source ?? 'manual',
      status: body.status ?? 'away',
    };
    appState.events.push(ev);
    return { ok: true } as T;
  }

  if (path.startsWith('/api/events/') && method === 'DELETE') {
    const id = Number(path.split('/')[3]);
    appState.events = appState.events.filter((e) => e.id !== id);
    return { ok: true } as T;
  }

  if (path === '/api/chat' && method === 'POST') {
    await sleep(250);
    const body = json as {
      messages: { role: string; content: string }[];
      session_id?: string;
      delivery?: 'async';
    };
    const last = body.messages[body.messages.length - 1]?.content.toLowerCase() ?? '';
    const actions: ChatAction[] = [];
    let reply = 'Sprawdziłem plan domu i ustawienia domofonu. Zatwierdź propozycję poniżej:';

    if (last.includes('kurier') || last.includes('paczk') || last.includes('sąsiad')) {
      actions.push({
        type: 'expected',
        name: 'Kurier',
        purpose: 'Dostawa paczki',
        start: `${today}T09:00`,
        end: `${today}T18:00`,
        action: 'leave_package',
        instructions: last.includes('4') ? 'Paczkę zostaw u sąsiada spod 4' : 'Zostaw paczkę pod drzwiami lub u sąsiada',
      });
      reply = 'Przygotowałem wpis dla kuriera w Domofonie AI. Kliknij „Potwierdź”, aby zapisać:';
    } else if (last.includes('koleżank') || last.includes('wpuść') || last.includes('przyjd') || last.includes('gość')) {
      actions.push({
        type: 'expected',
        name: last.includes('zos') ? 'Koleżanki Zosi' : 'Oczekiwany gość',
        purpose: 'Wizyta',
        start: `${today}T15:45`,
        end: `${today}T17:30`,
        action: 'open',
        instructions: 'Wpuścić po przedstawieniu się przez domofon',
      });
      reply = 'Dodaję oczekiwanego gościa z opcją automatycznego otwarcia drzwi. Potwierdź kartę poniżej:';
    } else if (last.includes('plan') || last.includes('cyklicz') || last.includes('co tydzień')) {
      actions.push({
        type: 'schedule',
        weekday: 4,
        start: '08:30',
        end: '16:30',
        title: 'Praca (biuro)',
        status: 'away',
      });
      reply = 'Zaproponowałem wpis do tygodniowego planu cyklicznego. Zatwierdź poniżej:';
    } else {
      const tomorrow = addDays(now, 1);
      actions.push({
        type: 'event',
        title: 'Zajęcia / wyjście',
        start: `${tomorrow}T09:00`,
        end: `${tomorrow}T16:00`,
        status: 'away',
      });
      reply = 'Wpisać tę nieobecność do wspólnego kalendarza domowników?';
    }

    if (body.delivery === 'async') {
      const eventId = nextId++;
      const sid = body.session_id || 'default';
      const list = chatHistories.get(sid) ?? [];
      const msgId = nextId++;
      list.push({
        id: msgId,
        event_id: eventId,
        role: 'assistant',
        content: reply,
        created: Math.floor(Date.now() / 1000),
        actions,
      });
      chatHistories.set(sid, list);
      return { event_id: eventId, status: 'queued' } as T;
    }

    return { reply, actions } as T;
  }

  if (path.startsWith('/api/chat/history') && method === 'GET') {
    const query = path.split('?')[1] ?? '';
    const params = new URLSearchParams(query);
    const sid = params.get('session_id') ?? 'default';
    const after = Number(params.get('after') ?? '0');
    const list = (chatHistories.get(sid) ?? []).filter((m) => m.id > after);
    return { messages: list, status: 'done' } as T;
  }

  if (path === '/api/guard/incidents' && method === 'GET') {
    return { incidents: guardIncidents.map((i) => ({ ...i })) } as T;
  }

  if (path.match(/^\/api\/guard\/incidents\/\d+\/confirm$/) && method === 'POST') {
    const id = Number(path.split('/')[4]);
    const inc = guardIncidents.find((i) => i.id === id);
    if (inc) {
      inc.status = 'cleared';
      inc.reason = `Potwierdzono przez ${appState.me.name} („To ja”).`;
    }
    return { ok: true } as T;
  }

  if (path === '/api/guard/camera' && method === 'GET') {
    return { roi: { ...guardCameraConfig.roi }, enabled: guardCameraConfig.enabled } as T;
  }

  if (path === '/api/guard/camera' && method === 'PUT') {
    const body = json as GuardCameraConfig;
    guardCameraConfig = {
      roi: { ...body.roi },
      enabled: Boolean(body.enabled),
    };
    return { ok: true } as T;
  }

  if (path === '/api/guard/presence' && method === 'POST') {
    const body = json as { inside: boolean; observed_at: number; accuracy: number; source: 'gps' };
    const me = appState.users.find((u) => u.id === appState.me.id);
    if (me) {
      me.status = body.inside ? 'home' : 'away';
    }
    return { ok: true } as T;
  }

  if (path === '/api/domofon' && method === 'GET') {
    return {
      visits: domofonState.visits.map((v) => ({ ...v, transcript: [...v.transcript] })),
      requests: domofonState.requests.map((r) => ({ ...r })),
      expected_visitors: domofonState.expected_visitors.map((e) => ({ ...e })),
      fixed_schedules: domofonState.fixed_schedules.map((s) => ({ ...s })),
    } as T;
  }

  if (path.match(/^\/api\/domofon\/visits\/\d+\/open$/) && method === 'POST') {
    const id = Number(path.split('/')[4]);
    const nowSec = Math.floor(Date.now() / 1000);
    const visit = domofonState.visits.find((v) => v.id === id);
    if (visit && !visit.opened) {
      visit.opened = nowSec;
      visit.outcome = 'opened';
      visit.transcript.push({
        role: 'system',
        text: `Drzwi otwarte zdalnie przez ${appState.me.name}.`,
        at: nowSec,
      });
    }
    return { ok: true } as T;
  }

  if (path.match(/^\/api\/domofon\/requests\/\d+$/) && method === 'POST') {
    const id = Number(path.split('/')[4]);
    const body = json as { decision: 'reply' | 'accept' | 'reject' | 'open'; text?: string };
    const req = domofonState.requests.find((r) => r.id === id);
    if (!req) throw new Error('Nie znaleziono prośby.');
    req.decision = body.decision;
    req.answer = body.text ?? '';
    const nowSec = Math.floor(Date.now() / 1000);
    const visit = domofonState.visits.find((v) => v.id === req.visit_id);
    if (visit) {
      if (body.decision === 'open' && !visit.opened) {
        visit.opened = nowSec;
        visit.outcome = 'opened';
        visit.transcript.push({
          role: 'system',
          text: `Drzwi otwarte zdalnie przez ${appState.me.name}.`,
          at: nowSec,
        });
      } else if (body.decision === 'accept') {
        visit.transcript.push({
          role: 'member',
          text: body.text ? `${appState.me.name} odebrał(a): ${body.text}` : `${appState.me.name} odebrał(a) połączenie.`,
          at: nowSec,
        });
      } else if (body.decision === 'reject') {
        visit.transcript.push({
          role: 'member',
          text: body.text ? `${appState.me.name} odrzucił(a): ${body.text}` : `${appState.me.name} odrzucił(a) połączenie.`,
          at: nowSec,
        });
      } else if (body.decision === 'reply' && body.text) {
        visit.transcript.push({
          role: 'member',
          text: `${appState.me.name}: ${body.text}`,
          at: nowSec,
        });
      }
    }
    return { ok: true } as T;
  }

  if (path === '/api/domofon/expected' && method === 'POST') {
    const body = json as {
      name: string;
      purpose: string;
      start: string;
      end: string;
      action: DomofonExpectedAction;
      instructions: string;
    };
    const item: DomofonExpected = {
      id: nextId++,
      user_id: appState.me.id,
      name: body.name,
      purpose: body.purpose,
      start: Math.floor(new Date(body.start).getTime() / 1000),
      end: Math.floor(new Date(body.end).getTime() / 1000),
      action: body.action,
      instructions: body.instructions,
    };
    domofonState.expected_visitors.unshift(item);
    return { id: item.id } as T;
  }

  if (path.startsWith('/api/domofon/expected/') && method === 'DELETE') {
    const id = Number(path.split('/')[4]);
    domofonState.expected_visitors = domofonState.expected_visitors.filter((e) => e.id !== id);
    return { ok: true } as T;
  }

  if (path === '/api/domofon/schedules' && method === 'POST') {
    const body = json as {
      weekday: number;
      start: string;
      end: string;
      title: string;
      status: 'home' | 'away';
    };
    const item: DomofonSchedule = {
      id: nextId++,
      user_id: appState.me.id,
      weekday: body.weekday,
      start: body.start,
      end: body.end,
      title: body.title,
      status: body.status,
    };
    domofonState.fixed_schedules.push(item);
    return { id: item.id } as T;
  }

  if (path.startsWith('/api/domofon/schedules/') && method === 'DELETE') {
    const id = Number(path.split('/')[4]);
    domofonState.fixed_schedules = domofonState.fixed_schedules.filter((s) => s.id !== id);
    return { ok: true } as T;
  }

  throw new Error(`Nieznany adres mock API: ${method} ${path}`);
}
