import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, serverNow } from './api';
import { storageGet, storageSet } from './constants';
import type { AppState } from './types';

// Presentation mode of the guard: guided scenarios built from the ordinary guard API calls.
// The runner lives in App, so a scenario keeps going when the presenter switches tabs.

export type DemoScenario = 'home' | 'guest' | 'burglary';

export const DEMO_SCENARIOS: { id: DemoScenario; title: string; text: string; steps: string[] }[] = [
  {
    id: 'home',
    title: 'Domownik wraca',
    text: 'Drzwi się otwierają, a po chwili Twój telefon łączy się z Wi-Fi.',
    steps: ['Przygotowanie', 'Drzwi otwarte', 'Odliczanie', 'Twój telefon w Wi-Fi', 'Wszystko w porządku'],
  },
  {
    id: 'guest',
    title: 'Gość wchodzi',
    text: 'Drzwi się otwierają i łączy się urządzenie gościa.',
    steps: ['Przygotowanie', 'Drzwi otwarte', 'Odliczanie', 'Gość w Wi-Fi', 'Powiadomienie, bez alarmu'],
  },
  {
    id: 'burglary',
    title: 'Włamanie',
    text: 'Drzwi się otwierają i nikt nie łączy się z Wi-Fi.',
    steps: ['Przygotowanie', 'Drzwi otwarte', 'Odliczanie', 'Nikt się nie łączy', 'ALARM u wszystkich'],
  },
];

export const DEMO_DELAY = 10;
const GUEST_NAME = 'Telefon gościa';
const RESTORE_KEY = 'guardDemoDelay';

export interface DemoRun {
  scenario: DemoScenario;
  step: number; // index in steps
  text: string;
  phase: 'running' | 'done' | 'stopped' | 'failed';
  tone: 'info' | 'warn' | 'ok' | 'alarm' | 'error';
}

export interface GuardDemo {
  run: DemoRun | null;
  active: boolean;
  shortTime: boolean;
  setShortTime: (on: boolean) => void;
  restoreDelay: number | null; // delay to bring back after a shortened presentation
  start: (scenario: DemoScenario) => void;
  stop: () => void;
  restore: () => void;
  clear: () => void;
}

class Aborted extends Error {}

const sleep = (ms: number) => new Promise((r) => window.setTimeout(r, ms));

function storedRestore(): number | null {
  const n = Number(storageGet(RESTORE_KEY));
  return n >= 10 && n <= 60 ? n : null;
}

export function useGuardDemo(
  state: AppState | null,
  onRefresh: () => Promise<void>,
  onToast: (msg: string, tone?: 'info' | 'error') => void
): GuardDemo {
  const [run, setRun] = useState<DemoRun | null>(null);
  const [active, setActive] = useState(false);
  const [shortTime, setShortTime] = useState(true);
  const [restoreDelay, setRestoreDelay] = useState<number | null>(storedRestore);
  const stateRef = useRef(state);
  stateRef.current = state;
  const token = useRef<{ stopped: boolean } | null>(null);
  const pending = useRef<Promise<unknown> | null>(null);
  const restoreRef = useRef(restoreDelay);

  const rememberRestore = useCallback((delay: number | null) => {
    restoreRef.current = delay;
    setRestoreDelay(delay);
    storageSet(RESTORE_KEY, delay === null ? '' : String(delay));
  }, []);

  // Brings back the delay from before the presentation, unless someone changed it meanwhile.
  // Reads the server state itself: the last refresh may predate the shortening PATCH.
  const restoreNow = useCallback(async () => {
    const delay = restoreRef.current;
    if (delay === null) return;
    try {
      if ((await api.getState()).guard.delay === DEMO_DELAY) await api.patchGuard(delay);
      rememberRestore(null);
    } catch (err) {
      onToast(err instanceof ApiError ? err.message : 'Nie udało się przywrócić czasu odliczania.', 'error');
    }
  }, [onToast, rememberRestore]);

  const start = useCallback(
    (scenario: DemoScenario) => {
      if (token.current || !stateRef.current) return;
      const me = stateRef.current.me.id;
      const tok = { stopped: false };
      token.current = tok;
      setActive(true);
      const set = (step: number, text: string, tone: DemoRun['tone'] = 'info', phase: DemoRun['phase'] = 'running') => {
        if (tok.stopped) throw new Aborted();
        setRun({ scenario, step, text, tone, phase });
      };
      const pause = async (ms: number) => {
        await sleep(ms);
        if (tok.stopped) throw new Aborted();
      };
      // One API call; stop() waits for it, so a late request cannot undo the reset.
      const act = async (call: () => Promise<unknown>) => {
        if (tok.stopped) throw new Aborted();
        const p = call();
        pending.current = p;
        try {
          await p;
        } finally {
          pending.current = null;
        }
        await onRefresh();
        if (tok.stopped) throw new Aborted();
      };
      const fail = (): never => {
        throw new Error('Strażnik zachował się inaczej niż w scenariuszu (może ktoś inny go teraz używa). Spróbuj jeszcze raz.');
      };
      const waitFor = async (ok: (s: AppState) => boolean, ms: number) => {
        const end = Date.now() + ms;
        while (!stateRef.current || !ok(stateRef.current)) {
          if (Date.now() > end) fail();
          await pause(200);
        }
        return stateRef.current;
      };
      const guard = () => stateRef.current!.guard;

      (async () => {
        set(0, 'Przygotowuję scenę: wszyscy poza Wi-Fi, bez odliczania i alarmu.');
        let guest = guard().devices.find((d) => !d.trusted);
        if (scenario === 'guest' && !guest) {
          await act(() => api.addGuardDevice(GUEST_NAME));
          guest = (await waitFor((s) => s.guard.devices.some((d) => !d.trusted), 3000)).guard.devices.find((d) => !d.trusted);
        }
        if (shortTime && guard().delay !== DEMO_DELAY) {
          if (restoreRef.current === null) rememberRestore(guard().delay);
          await act(() => api.patchGuard(DEMO_DELAY));
        } else if (!shortTime && restoreRef.current !== null) {
          await restoreNow();
        }
        await act(() => api.resetGuard());
        await waitFor((s) => s.guard.status === 'idle' && !s.guard.devices.some((d) => d.connected), 3000);
        const phone = guard().devices.find((d) => d.user_id === me);
        await pause(1500);

        set(1, 'Dom jest pusty. Ktoś otwiera drzwi…');
        await pause(1800);
        await act(() => api.guardDoor());
        const { deadline } = (await waitFor((s) => s.guard.status === 'counting', 3000)).guard;
        set(2, `Żadnego telefonu domownika nie ma w Wi-Fi, więc rusza odliczanie (${guard().delay} s).`, 'warn');
        await pause(3500);

        if (scenario === 'burglary') {
          set(3, 'Nikt nie łączy się z Wi-Fi. Czekam, aż skończy się odliczanie…', 'warn');
          await waitFor((s) => s.guard.status !== 'counting', Math.max(0, deadline * 1000 - serverNow()) + 15000);
          if (guard().status !== 'alarm') fail();
          set(4, 'ALARM! Powiadomienie poszło na telefony wszystkich domowników.', 'alarm', 'done');
          return;
        }
        const device = (scenario === 'home' ? phone : guest) ?? fail();
        set(3, scenario === 'home' ? 'Wracasz do domu: Twój telefon łączy się z domowym Wi-Fi…' : `Wchodzi gość: ${device.name} łączy się z Wi-Fi…`);
        await pause(1500);
        await act(() => api.guardWifi(device.id, true));
        await waitFor((s) => s.guard.status === 'idle', 3000);
        if (scenario === 'home') {
          set(4, 'Strażnik rozpoznał domownika. Odliczanie przerwane, alarmu nie ma.', 'ok', 'done');
        } else {
          set(4, 'Domownicy dostali powiadomienie „Gość w domu”. Alarmu nie ma.', 'ok', 'done');
        }
      })()
        .catch((err) => {
          if (err instanceof Aborted || tok.stopped) return;
          const text = err instanceof Error ? err.message : 'Scenariusz się nie udał.';
          setRun((r) => ({ scenario, step: r?.step ?? 0, text, tone: 'error', phase: 'failed' }));
        })
        .finally(async () => {
          if (tok.stopped) return;
          token.current = null;
          await restoreNow();
          await onRefresh();
          setActive(false);
        });
    },
    [onRefresh, restoreNow, rememberRestore, shortTime]
  );

  // Stops the steps and leaves a clean simulation, so no countdown is left to turn into an alarm.
  const stop = useCallback(async () => {
    const tok = token.current;
    if (!tok) return;
    tok.stopped = true;
    setRun((r) => r && { ...r, text: 'Zatrzymano. Zeruję symulację…', tone: 'info', phase: 'stopped' });
    try {
      await pending.current?.catch(() => undefined);
      await api.resetGuard();
      await restoreNow();
      await onRefresh();
      setRun((r) => r && { ...r, text: 'Scenariusz zatrzymany, symulacja wyzerowana.' });
    } catch (err) {
      onToast(err instanceof ApiError ? err.message : 'Nie udało się wyzerować symulacji.', 'error');
    } finally {
      token.current = null;
      setActive(false);
    }
  }, [onRefresh, onToast, restoreNow]);

  const restore = useCallback(async () => {
    await restoreNow();
    await onRefresh();
  }, [onRefresh, restoreNow]);

  // Logged out: drop the scenario without further calls.
  const loggedIn = state !== null;
  useEffect(() => {
    if (loggedIn || !token.current) return;
    token.current.stopped = true;
    token.current = null;
    setActive(false);
    setRun(null);
  }, [loggedIn]);

  return {
    run,
    active,
    shortTime,
    setShortTime,
    restoreDelay,
    start,
    stop,
    restore,
    clear: () => setRun(null),
  };
}
