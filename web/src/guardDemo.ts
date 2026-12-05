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
const RUN_KEY = 'guardDemoRun'; // deadline of the countdown a scenario started, so a reload can offer to stop it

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
  interrupted: boolean; // a countdown from a scenario interrupted by a reload is still running
  start: (scenario: DemoScenario) => void;
  stop: () => Promise<void>;
  restore: () => void;
  clear: () => void;
}

class Aborted extends Error {}

const sleep = (ms: number) => new Promise((r) => window.setTimeout(r, ms));

function storedRestore(): number | null {
  const n = Number(storageGet(RESTORE_KEY));
  return n >= 10 && n <= 60 ? n : null;
}

const storedRun = () => Number(storageGet(RUN_KEY)) || 0;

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
  const [runDeadline, setRunDeadline] = useState(storedRun);
  const guestAdded = useRef(false); // the guest scenario added its own guest device

  const rememberRestore = useCallback((delay: number | null) => {
    restoreRef.current = delay;
    setRestoreDelay(delay);
    storageSet(RESTORE_KEY, delay === null ? '' : String(delay));
  }, []);

  const markRun = useCallback((deadline: number) => {
    setRunDeadline(deadline);
    storageSet(RUN_KEY, deadline ? String(deadline) : '');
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

  // Removes the guest device the guest scenario added, so it does not stay after the show.
  const removeGuest = useCallback(async () => {
    if (!guestAdded.current) return;
    guestAdded.current = false;
    const added = (await api.getState()).guard.devices.filter((d) => !d.trusted && d.name === GUEST_NAME).pop();
    if (added) await api.deleteGuardDevice(added.id);
  }, []);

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
      let failed = false;

      (async () => {
        set(0, 'Przygotowuję scenę: wszyscy poza Wi-Fi, bez odliczania i alarmu.');
        let guest = guard().devices.find((d) => !d.trusted);
        if (scenario === 'guest' && !guest) {
          guestAdded.current = true;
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
        markRun(deadline);
        set(2, `Żadnego telefonu domownika nie ma w Wi-Fi, więc rusza odliczanie (${guard().delay} s).`, 'warn');
        await pause(3500);

        if (scenario === 'burglary') {
          set(3, 'Nikt nie łączy się z Wi-Fi. Czekam, aż skończy się odliczanie…', 'warn');
          const end = (await waitFor((s) => s.guard.status !== 'counting', Math.max(0, deadline * 1000 - serverNow()) + 15000)).guard;
          if (end.status !== 'alarm' || end.log[0]?.kind !== 'alarm') fail();
          set(4, 'ALARM! Powiadomienie poszło na telefony wszystkich domowników.', 'alarm', 'done');
          return;
        }
        const device = (scenario === 'home' ? phone : guest) ?? fail();
        set(3, scenario === 'home' ? 'Wracasz do domu: Twój telefon łączy się z domowym Wi-Fi…' : `Wchodzi gość: ${device.name} łączy się z Wi-Fi…`);
        await pause(1500);
        // After a Reset by someone else, connecting would only log a Wi-Fi connection.
        if ((await api.getState()).guard.status !== 'counting') fail();
        await act(() => api.guardWifi(device.id, true));
        const end = (await waitFor((s) => s.guard.status === 'idle', 3000)).guard;
        if (end.log[0]?.kind !== (scenario === 'home' ? 'ok' : 'guest')) fail();
        if (scenario === 'home') {
          set(4, 'Strażnik rozpoznał domownika. Odliczanie przerwane, alarmu nie ma.', 'ok', 'done');
        } else {
          set(4, 'Domownicy dostali powiadomienie „Gość w domu”. Alarmu nie ma.', 'ok', 'done');
        }
      })()
        .catch((err) => {
          if (err instanceof Aborted || tok.stopped) return;
          failed = true;
          const text = err instanceof Error ? err.message : 'Scenariusz się nie udał.';
          setRun((r) => ({ scenario, step: r?.step ?? 0, text, tone: 'error', phase: 'failed' }));
        })
        .finally(async () => {
          if (tok.stopped) return;
          token.current = null;
          // A failed scenario must not leave a countdown that turns into a real alarm.
          try {
            if (failed && (await api.getState()).guard.status === 'counting') await api.resetGuard();
            await removeGuest();
          } catch (err) {
            onToast(err instanceof ApiError ? err.message : 'Nie udało się wyzerować symulacji.', 'error');
          }
          markRun(0);
          await restoreNow();
          await onRefresh();
          setActive(false);
        });
    },
    [onRefresh, onToast, restoreNow, rememberRestore, markRun, removeGuest, shortTime]
  );

  // Stops the steps and leaves a clean simulation, so no countdown is left to turn into an alarm.
  // Also stops the countdown of a scenario interrupted by a reload.
  const stop = useCallback(async () => {
    const tok = token.current;
    if (tok) {
      tok.stopped = true;
      setRun((r) => r && { ...r, text: 'Zatrzymano. Zeruję symulację…', tone: 'info', phase: 'stopped' });
    } else if (!storedRun()) {
      return;
    }
    setActive(true);
    try {
      await pending.current?.catch(() => undefined);
      await api.resetGuard();
      await removeGuest();
      markRun(0);
      await restoreNow();
      await onRefresh();
      setRun((r) => r && { ...r, text: 'Scenariusz zatrzymany, symulacja wyzerowana.' });
    } catch (err) {
      onToast(err instanceof ApiError ? err.message : 'Nie udało się wyzerować symulacji.', 'error');
    } finally {
      token.current = null;
      setActive(false);
    }
  }, [onRefresh, onToast, restoreNow, markRun, removeGuest]);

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
    interrupted: !active && runDeadline !== 0 && state?.guard.status === 'counting' && state.guard.deadline === runDeadline,
    start,
    stop,
    restore,
    clear: () => setRun(null),
  };
}
