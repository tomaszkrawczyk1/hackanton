import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError, domofonWsUrl, USE_MOCK } from '../../api';
import type { DomofonTranscriptEntry, DomofonVisit } from '../../types';
import {
  AlarmTakeover,
  AlertDot,
  DemoStatePanel,
  type DemoStage,
  HazardTape,
  Stamp,
  ThemeToggle,
  WaveHand,
  useHotkeys,
} from './bits';
import {
  AlertIcon,
  ArrowLeftIcon,
  BellIcon,
  CheckIcon,
  HandIcon,
  MicIcon,
  PhoneOffIcon,
  ShieldIcon,
  SirenIcon,
  SpeakerIcon,
  WaveIcon,
} from './icons';

type GuestMode = 'live' | 'text';
type CallPhase = 'idle' | 'connecting' | 'ready' | 'ended';

const QUICK_PHRASES = [
  'Dzień dobry, kurier InPost z paczką',
  'Cześć, jesteśmy koleżankami Zosi',
  'Czy ktoś jest teraz w domu?',
  'Proszę otworzyć, mam przesyłkę poleconą',
];

const DEMO_TRANSCRIPT: DomofonTranscriptEntry[] = [
  { role: 'visitor', text: 'Dzień dobry, kurier InPost z paczką do Zosi.', at: 0 },
  { role: 'assistant', text: 'Dzień dobry! Zosi nie ma w domu. Czy mogę przyjąć paczkę?', at: 0 },
  { role: 'visitor', text: 'Tak, to paczka do rąk własnych. Poczekam chwilę.', at: 0 },
];

function float32ToPcm16Base64(input: Float32Array, inputRate: number, targetRate = 16000): string {
  const ratio = inputRate / targetRate;
  const outLen = Math.max(1, Math.floor(input.length / ratio));
  const pcm = new Int16Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const idx = Math.min(input.length - 1, Math.floor(i * ratio));
    const s = Math.max(-1, Math.min(1, input[idx]));
    pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  const bytes = new Uint8Array(pcm.buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function pcm16Base64ToFloat32(b64: string): Float32Array {
  const binary = atob(b64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = binary.charCodeAt(i);
  const view = new DataView(bytes.buffer);
  const samples = Math.floor(len / 2);
  const out = new Float32Array(samples);
  for (let i = 0; i < samples; i++) out[i] = view.getInt16(i * 2, true) / 32768;
  return out;
}

const roleLabel = (role: DomofonTranscriptEntry['role']): string =>
  role === 'visitor' ? 'GOŚĆ' : role === 'assistant' ? 'DOMOFON AI' : role === 'member' ? 'DOMOWNIK' : 'SYSTEM';

const clock = (total: number): string =>
  `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;

export const GuestView: React.FC<{ onBack?: () => void }> = ({ onBack }) => {
  const [mode, setMode] = useState<GuestMode>('live');
  const [phase, setPhase] = useState<CallPhase>('idle');
  const [visitId, setVisitId] = useState<number | null>(null);
  const [transcript, setTranscript] = useState<DomofonTranscriptEntry[]>([]);
  const [liveDraft, setLiveDraft] = useState('');
  const [doorOpened, setDoorOpened] = useState(false);
  const [micMuted, setMicMuted] = useState(false);
  const [speakerMuted, setSpeakerMuted] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [inputText, setInputText] = useState('');
  const [sendingText, setSendingText] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [infoMsg, setInfoMsg] = useState('');
  const [wsConnected, setWsConnected] = useState(false);
  const [override, setOverride] = useState<DemoStage | null>(null);
  const [demoOpen, setDemoOpen] = useState(false);
  const [dialOpen, setDialOpen] = useState(false);
  const [dialCalling, setDialCalling] = useState(false);
  const [success, setSuccess] = useState('');
  const [seconds, setSeconds] = useState(20);
  const [elapsed, setElapsed] = useState(0);
  const [now, setNow] = useState(() => new Date());

  const tokenRef = useRef('');
  const visitIdRef = useRef<number | null>(null);
  const fallbackActiveRef = useRef(false);
  const wsRef = useRef<WebSocket | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const playQueueTimeRef = useRef(0);
  const micMutedRef = useRef(false);
  const speakerMutedRef = useRef(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    micMutedRef.current = micMuted;
  }, [micMuted]);
  useEffect(() => {
    speakerMutedRef.current = speakerMuted;
  }, [speakerMuted]);
  useEffect(() => {
    scrollRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [transcript.length, liveDraft, doorOpened]);
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 20_000);
    return () => window.clearInterval(id);
  }, []);

  const view: DemoStage | 'ended' = useMemo(() => {
    if (override) return override;
    if (phase === 'idle') return 'idle';
    if (phase === 'connecting' || phase === 'ready') return 'call';
    return 'ended';
  }, [override, phase]);

  const visibleTranscript = transcript.length > 0 ? transcript : override === 'call' ? DEMO_TRANSCRIPT : [];
  const lastLine = [...visibleTranscript].reverse().find((entry) => entry.role !== 'system');
  const callSeconds = (override === 'call' ? 42 : 0) + elapsed;

  const playDoorChime = useCallback(() => {
    try {
      const ctx = audioCtxRef.current ?? new AudioContext();
      audioCtxRef.current = ctx;
      if (ctx.state === 'suspended') void ctx.resume();
      const start = ctx.currentTime;
      [660, 880].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.001, start + idx * 0.14);
        gain.gain.exponentialRampToValueAtTime(0.18, start + idx * 0.14 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, start + idx * 0.14 + 0.35);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start + idx * 0.14);
        osc.stop(start + idx * 0.14 + 0.36);
      });
    } catch {
      // Audio may be blocked before a user gesture.
    }
  }, []);

  const queuePcm24kPlayback = useCallback((b64: string) => {
    if (speakerMutedRef.current) return;
    try {
      const ctx = audioCtxRef.current ?? new AudioContext();
      audioCtxRef.current = ctx;
      if (ctx.state === 'suspended') void ctx.resume();
      const data = pcm16Base64ToFloat32(b64);
      if (!data.length) return;
      const buffer = ctx.createBuffer(1, data.length, 24000);
      buffer.getChannelData(0).set(data);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      const startAt = Math.max(ctx.currentTime, playQueueTimeRef.current);
      source.start(startAt);
      playQueueTimeRef.current = startAt + buffer.duration;
    } catch {
      // Ignore decode errors.
    }
  }, []);

  const cleanupMediaAndWs = useCallback(() => {
    if (processorRef.current) {
      processorRef.current.disconnect();
      processorRef.current.onaudioprocess = null;
      processorRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((track) => track.stop());
      micStreamRef.current = null;
    }
    if (wsRef.current) {
      const ws = wsRef.current;
      wsRef.current = null;
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) ws.close();
    }
    setWsConnected(false);
    setAudioLevel(0);
  }, []);

  useEffect(
    () => () => {
      cleanupMediaAndWs();
      if (audioCtxRef.current) {
        void audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
    },
    [cleanupMediaAndWs]
  );

  const startMicrophone = useCallback(async (ws: WebSocket) => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setErrorMsg('Brak dostępu do mikrofonu — użyj pola tekstowego.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      micStreamRef.current = stream;
      const ctx = audioCtxRef.current ?? new AudioContext();
      audioCtxRef.current = ctx;
      if (ctx.state === 'suspended') await ctx.resume();
      const source = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      processorRef.current = processor;
      processor.onaudioprocess = (event) => {
        const data = event.inputBuffer.getChannelData(0);
        let peak = 0;
        for (let i = 0; i < data.length; i += 8) {
          const value = Math.abs(data[i]);
          if (value > peak) peak = value;
        }
        setAudioLevel(micMutedRef.current ? 0 : Math.min(1, peak * 3.2));
        if (!micMutedRef.current && ws.readyState === WebSocket.OPEN) {
          ws.send(
            JSON.stringify({
              type: 'input_audio_buffer.append',
              audio: float32ToPcm16Base64(data, ctx.sampleRate, 16000),
            })
          );
        }
      };
      const silent = ctx.createGain();
      silent.gain.value = 0;
      source.connect(processor);
      processor.connect(silent);
      silent.connect(ctx.destination);
    } catch {
      setErrorMsg('Mikrofon niedostępny — możesz pisać tekstem.');
    }
  }, []);

  const appendEntry = useCallback((entry: DomofonTranscriptEntry) => {
    setTranscript((prev) => [...prev, entry]);
  }, []);

  const resetPanel = useCallback(() => {
    fallbackActiveRef.current = false;
    cleanupMediaAndWs();
    tokenRef.current = '';
    visitIdRef.current = null;
    setVisitId(null);
    setTranscript([]);
    setLiveDraft('');
    setDoorOpened(false);
    setErrorMsg('');
    setInfoMsg('');
    setElapsed(0);
    setPhase('idle');
  }, [cleanupMediaAndWs]);

  async function startVisit() {
    setErrorMsg('');
    setInfoMsg('');
    setDoorOpened(false);
    setLiveDraft('');
    setTranscript([]);
    setElapsed(0);
    setOverride(null);
    fallbackActiveRef.current = false;
    setPhase('connecting');

    try {
      const res = await api.createDomofonVisit(mode);
      tokenRef.current = res.token;
      visitIdRef.current = res.id;
      setVisitId(res.id);

      if (mode === 'text' || USE_MOCK) {
        if (USE_MOCK) {
          const initial = await api.getDomofonTextVisit(res.id, res.token);
          setTranscript(initial.visit.transcript);
        } else {
          appendEntry({
            role: 'assistant',
            text: 'Dzień dobry! Połączono z domofonem w trybie tekstowym. W czym mogę pomóc?',
            at: Math.floor(Date.now() / 1000),
          });
        }
        setPhase('ready');
        return;
      }

      const ws = new WebSocket(domofonWsUrl(res.id, res.token));
      wsRef.current = ws;
      ws.onopen = () => setWsConnected(true);
      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data as string) as Record<string, unknown>;
          const type = String(msg.type ?? '');
          if (type === 'domofon.ready') {
            setPhase('ready');
            void startMicrophone(ws);
          } else if (type === 'response.audio.delta' && typeof msg.delta === 'string') {
            queuePcm24kPlayback(msg.delta);
          } else if (type === 'response.audio_transcript.delta' && typeof msg.delta === 'string') {
            setLiveDraft((prev) => prev + msg.delta);
          } else if (type === 'response.done') {
            setLiveDraft((prev) => {
              const clean = prev.trim();
              if (clean) appendEntry({ role: 'assistant', text: clean, at: Math.floor(Date.now() / 1000) });
              return '';
            });
          } else if (
            type === 'conversation.item.input_audio_transcription.completed' &&
            typeof msg.transcript === 'string'
          ) {
            const text = msg.transcript.trim();
            if (text) appendEntry({ role: 'visitor', text, at: Math.floor(Date.now() / 1000) });
          } else if (type === 'domofon.door_opened') {
            setDoorOpened(true);
            playDoorChime();
            appendEntry({
              role: 'system',
              text: 'Przekaźnik zamka uruchomiony — drzwi otwarte.',
              at: Number(msg.opened ?? Math.floor(Date.now() / 1000)),
            });
          } else if (type === 'domofon.fallback') {
            const fallbackText =
              typeof msg.message === 'string' && msg.message.trim()
                ? msg.message
                : 'Limit sesji głosowej — przełączono na tryb tekstowy.';
            fallbackActiveRef.current = true;
            setInfoMsg(fallbackText);
            setMode('text');
            setPhase('ready');
            appendEntry({ role: 'system', text: fallbackText, at: Math.floor(Date.now() / 1000) });
            cleanupMediaAndWs();
          } else if (type === 'error') {
            const errObj = msg.error as { message?: string } | undefined;
            setErrorMsg(errObj?.message || 'Błąd połączenia z asystentem.');
          }
        } catch {
          // Ignore malformed frames.
        }
      };
      ws.onerror = () => {
        if (!fallbackActiveRef.current) {
          setErrorMsg('Nie udało się połączyć z dźwiękiem. Przełącz na tryb tekstowy.');
        }
      };
      ws.onclose = () => {
        setWsConnected(false);
        if (fallbackActiveRef.current) {
          fallbackActiveRef.current = false;
          cleanupMediaAndWs();
          return;
        }
        setPhase('ended');
        cleanupMediaAndWs();
      };
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Nie udało się rozpocząć rozmowy.');
      setPhase('idle');
    }
  }

  useEffect(() => {
    if (phase !== 'ready' || !visitId || !tokenRef.current) return;
    if (mode !== 'text' && !USE_MOCK) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await api.getDomofonTextVisit(visitId, tokenRef.current);
        if (cancelled) return;
        const visit: DomofonVisit = res.visit;
        setTranscript(visit.transcript);
        if (visit.opened > 0) {
          setDoorOpened((was) => {
            if (!was) playDoorChime();
            return true;
          });
        }
        if (visit.ended > 0) setPhase('ended');
      } catch {
        // Transient poll error.
      }
    };
    const id = window.setInterval(poll, 2000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [phase, visitId, mode, playDoorChime]);

  async function sendTextMessage(text: string) {
    const clean = text.trim();
    if (!clean || phase !== 'ready') {
      if (override === 'call') {
        appendEntry({ role: 'visitor', text: clean, at: Math.floor(Date.now() / 1000) });
        setInputText('');
      }
      return;
    }
    setInputText('');
    setErrorMsg('');
    if (mode === 'live' && !USE_MOCK && wsRef.current?.readyState === WebSocket.OPEN) {
      appendEntry({ role: 'visitor', text: clean, at: Math.floor(Date.now() / 1000) });
      wsRef.current.send(
        JSON.stringify({
          type: 'conversation.item.create',
          item: { type: 'message', role: 'user', content: [{ type: 'input_text', text: clean }] },
        })
      );
      wsRef.current.send(JSON.stringify({ type: 'response.create' }));
      return;
    }
    setSendingText(true);
    try {
      const res = await api.sendDomofonText(visitIdRef.current ?? 0, tokenRef.current, clean);
      setTranscript(res.visit.transcript);
      if (res.visit.opened > 0) setDoorOpened(true);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Nie udało się wysłać wiadomości.');
    } finally {
      setSendingText(false);
    }
  }

  async function endVisit() {
    cleanupMediaAndWs();
    if (visitIdRef.current && tokenRef.current) {
      try {
        await api.endDomofonVisit(visitIdRef.current, tokenRef.current);
      } catch {
        // Ignore.
      }
    }
    setPhase('ended');
    setOverride(null);
  }

  function toggleMicMute() {
    if (!micMuted && wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'input_audio_buffer.commit' }));
    }
    setMicMuted((value) => !value);
  }

  const confirmIdentity = useCallback(() => {
    setOverride(null);
    setSuccess('DZIĘKUJEMY, ZOSIU — ALARM WYŁĄCZONY');
    window.setTimeout(() => setSuccess(''), 2200);
    setSeconds(20);
  }, []);

  useEffect(() => {
    if (view !== 'warning' && view !== 'verify') return;
    setSeconds(view === 'warning' ? 20 : 12);
    const id = window.setInterval(() => {
      setSeconds((value) => Math.max(0, value - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [view]);

  useEffect(() => {
    if (seconds === 0 && view === 'warning') setOverride('alarm');
  }, [seconds, view]);

  useEffect(() => {
    if (view !== 'call') return;
    const id = window.setInterval(() => setElapsed((value) => value + 1), 1000);
    return () => window.clearInterval(id);
  }, [view]);

  const pickStage = useCallback((stage: DemoStage) => {
    setDemoOpen(false);
    setOverride(stage);
    setDoorOpened(false);
    if (stage === 'call') setTranscript((prev) => (prev.length ? prev : DEMO_TRANSCRIPT));
    if (stage === 'warning') setSeconds(20);
    if (stage === 'verify') setSeconds(12);
    if (stage === 'alarm') setSeconds(0);
  }, []);

  useHotkeys(
    useCallback(
      (key) => {
        if (key === '0' || key === 'Escape') {
          setOverride(null);
          setDemoOpen(false);
          setDialOpen(false);
        }
        const map: Record<string, DemoStage> = {
          '1': 'idle',
          '2': 'call',
          '3': 'warning',
          '4': 'alarm',
          '5': 'verify',
        };
        if (map[key]) pickStage(map[key]);
        if (key === 'd' || key === 'D') setDemoOpen((open) => !open);
      },
      [pickStage]
    )
  );

  const currentStage: DemoStage =
    view === 'warning' ? 'warning' : view === 'alarm' ? 'alarm' : view === 'verify' ? 'verify' : view === 'call' ? 'call' : 'idle';

  const timeLabel = now.toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' });
  const dateLabel = now.toLocaleDateString('pl-PL', { weekday: 'short', day: '2-digit', month: '2-digit' });

  return (
    <div className={`v02-guest v02-guest--${view}`}>
      <div className="v02-grain" aria-hidden="true" />

      <header className="v02-topbar">
        <div className="v02-brand">
          <span className="v02-brand-mark" aria-hidden="true">
            <BellIcon size={26} />
          </span>
          <div className="v02-brand-text">
            <span className="v02-unit">KLATKA B · MIESZKANIE 7</span>
            <span className="v02-brand-title">DOMOFON</span>
          </div>
        </div>

        <div className="v02-topbar-mid" aria-hidden="true">
          <span className="v02-serial">V02 · CONCRETE · PL</span>
          <span className={`v02-live${wsConnected || phase === 'ready' ? ' is-live' : ''}`}>
            <AlertDot tone={phase === 'ready' ? 'fresh' : 'neutral'} />
            {phase === 'ready' ? 'NA ŻYWO' : 'GOTOWY'}
          </span>
        </div>

        <div className="v02-topbar-right">
          <div className="v02-clock">
            <strong>{timeLabel}</strong>
            <span>{dateLabel.toUpperCase()}</span>
          </div>
          <ThemeToggle compact />
          <button type="button" className="v02-btn v02-btn--ghost v02-btn--sm" onClick={() => setDemoOpen((open) => !open)}>
            DEMO
          </button>
          {onBack && (
            <button type="button" className="v02-btn v02-btn--ghost v02-btn--sm" onClick={onBack}>
              <ArrowLeftIcon size={18} />
              WRÓĆ
            </button>
          )}
        </div>
      </header>

      <main className="v02-guest-main">
        {doorOpened && (
          <div className="v02-door-banner" role="status" aria-live="assertive">
            <CheckIcon size={26} />
            <div>
              <strong>DRZWI OTWARTE</strong>
              <span>Zamek odblokowany — zapraszamy.</span>
            </div>
          </div>
        )}

        {infoMsg && <div className="v02-info">{infoMsg}</div>}
        {errorMsg && <div className="v02-error" role="alert">{errorMsg}</div>}

        {(view === 'idle' || view === 'ended') && (
          <section className="v02-guest-grid">
            <div className="v02-monolith v02-monolith--idle">
              <span className="v02-corner v02-corner--tl" aria-hidden="true" />
              <span className="v02-corner v02-corner--tr" aria-hidden="true" />
              <span className="v02-corner v02-corner--bl" aria-hidden="true" />
              <span className="v02-corner v02-corner--br" aria-hidden="true" />
              <div className="v02-slab-head">
                <span className="v02-label">PANEL GOŚCIA</span>
                <span className="v02-mono">REJESTR V02-0042</span>
              </div>

              <div className="v02-bell-wrap">
                <span className="v02-sonar v02-sonar--1" aria-hidden="true" />
                <span className="v02-sonar v02-sonar--2" aria-hidden="true" />
                <button
                  type="button"
                  className="v02-bell"
                  onClick={() => {
                    if (view === 'ended') resetPanel();
                    else void startVisit();
                  }}
                  disabled={phase === 'connecting'}
                >
                  <BellIcon size={92} />
                  <strong>{view === 'ended' ? 'JESZCZE RAZ' : 'ZADZWOŃ'}</strong>
                  <small>{mode === 'live' ? 'POŁĄCZENIE GŁOSOWE' : 'TRYB TEKSTOWY'}</small>
                </button>
              </div>

              <div className="v02-idle-foot">
                <span><i className="v02-led v02-led--fresh" /> MIKROFON</span>
                <span><i className="v02-led v02-led--fresh" /> GŁOŚNIK</span>
                <span><i className="v02-led" /> KAMERA</span>
                <span className="v02-online"><i className="v02-led v02-led--fresh" /> ONLINE</span>
              </div>
            </div>

            <aside className="v02-side">
              <section className="v02-panel">
                <div className="v02-panel-head">
                  <h2>JAK TO DZIAŁA</h2>
                  <span className="v02-mono">01—03</span>
                </div>
                <ol className="v02-steps">
                  <li>
                    <span className="v02-step-no">01</span>
                    <div><strong>NACIŚNIJ DZWONEK</strong><p>Obudź dom. Nikt nie musi mieć aplikacji.</p></div>
                  </li>
                  <li>
                    <span className="v02-step-no">02</span>
                    <div><strong>POWIEDZ, KIM JESTEŚ</strong><p>Kurier, gość, rodzina — asystent zapyta.</p></div>
                  </li>
                  <li>
                    <span className="v02-step-no">03</span>
                    <div><strong>DOMOWNIK ODBIERZE</strong><p>Drzwi otworzą się same, gdy będzie taka wola.</p></div>
                  </li>
                </ol>
              </section>

              <section className="v02-panel">
                <div className="v02-mode-switch" role="group" aria-label="Tryb połączenia">
                  <button type="button" className={mode === 'live' ? 'is-active' : ''} onClick={() => setMode('live')}>
                    GŁOS
                  </button>
                  <button type="button" className={mode === 'text' ? 'is-active' : ''} onClick={() => setMode('text')}>
                    TEKST
                  </button>
                </div>
                <div className="v02-house-strip">
                  <span className="v02-label">W DOMU</span>
                  <strong>3/4</strong>
                  <span className="v02-mono">ZOSIA · BARTEK · OLA</span>
                </div>
              </section>

              <section className="v02-panel v02-panel--status">
                <div className="v02-panel-head">
                  <h2>STATUS DOMU</h2>
                  <span className="v02-mono">TERAZ</span>
                </div>
                <ul className="v02-house-rows">
                  <li><span>DOMOWNICY</span><strong>3/4</strong></li>
                  <li><span>DRZWI</span><strong>ZAMKNIĘTE</strong></li>
                  <li><span>STRAŻNIK</span><strong className="is-fresh">CZUWA</strong></li>
                  <li><span>KAMERA</span><strong>ONLINE</strong></li>
                </ul>
              </section>

              {view === 'ended' && (
                <section className="v02-panel v02-panel--stamp">
                  <span className="v02-label">OSTATNIA WIZYTA</span>
                  <strong>ZAKOŃCZONA</strong>
                  <p>Dziękujemy. Drzwi były otwarte 00:08.</p>
                </section>
              )}
            </aside>
          </section>
        )}

        {view === 'call' && (
          <section className="v02-guest-grid v02-guest-grid--call">
            <div className={`v02-monolith v02-monolith--call${phase === 'connecting' ? ' is-connecting' : ''}`}>
              <div className="v02-call-strip">
                <span className="v02-live v02-live--inverse">
                  <AlertDot tone="fresh" />
                  {phase === 'connecting' ? 'ŁĄCZĘ…' : 'NA ŻYWO'}
                </span>
                <span className="v02-call-timer v02-mono">{clock(callSeconds)}</span>
                <button type="button" className="v02-btn v02-btn--small-danger" onClick={() => void endVisit()}>
                  <PhoneOffIcon size={18} />
                  ZAKOŃCZ
                </button>
              </div>

              <div className="v02-speakers">
                <div className={`v02-speaker${lastLine?.role === 'visitor' ? ' is-speaking' : ''}`}>
                  <span className="v02-speaker-tag">GOŚĆ</span>
                  <strong>KURIER INPOST</strong>
                  <span className="v02-speaker-state">{lastLine?.role === 'visitor' ? 'MÓWI' : 'SŁUCHA'}</span>
                </div>
                <div className={`v02-speaker v02-speaker--ai${lastLine?.role === 'assistant' ? ' is-speaking' : ''}`}>
                  <span className="v02-speaker-tag">DOMOFON AI</span>
                  <strong>ASYSTENT DOMU</strong>
                  <span className="v02-speaker-state">{lastLine?.role === 'assistant' ? 'MÓWI' : 'SŁUCHA'}</span>
                </div>
              </div>

              <div className="v02-wave" aria-hidden="true">
                {Array.from({ length: 18 }).map((_, index) => (
                  <span
                    key={index}
                    style={{
                      animationDelay: `${index * 60}ms`,
                      transform: `scaleY(${0.25 + ((index * 7) % 10) / 12})`,
                    }}
                  />
                ))}
              </div>

              <div className="v02-subtitle">
                <span className="v02-subtitle-role">{lastLine ? roleLabel(lastLine.role) : 'DOMOFON AI'}</span>
                <p>{liveDraft || lastLine?.text || 'Dzień dobry! Kogo szukasz?'}</p>
              </div>

              <form
                className="v02-composer"
                onSubmit={(event) => {
                  event.preventDefault();
                  void sendTextMessage(inputText);
                }}
              >
                <input
                  type="text"
                  placeholder={mode === 'live' ? 'Mów do mikrofonu albo wpisz…' : 'Napisz wiadomość do domofonu…'}
                  value={inputText}
                  onChange={(event) => setInputText(event.target.value)}
                  disabled={sendingText}
                />
                <button type="submit" className="v02-btn v02-btn--yellow" disabled={sendingText || !inputText.trim()}>
                  WYŚLIJ
                </button>
              </form>
            </div>

            <aside className="v02-side">
              <section className="v02-panel v02-panel--transcript">
                <div className="v02-panel-head">
                  <h2>ZAPIS ROZMOWY</h2>
                  <span className="v02-mono">{visibleTranscript.length} WPISÓW</span>
                </div>
                <div className="v02-transcript">
                  {visibleTranscript.map((entry, index) => (
                    <div key={`${entry.at}-${index}`} className={`v02-line v02-line--${entry.role}`}>
                      <div className="v02-line-head">
                        <span>{roleLabel(entry.role)}</span>
                        <span className="v02-mono">
                          {entry.at ? new Date(entry.at * 1000).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' }) : timeLabel}
                        </span>
                      </div>
                      <p>{entry.text}</p>
                    </div>
                  ))}
                  {liveDraft && (
                    <div className="v02-line v02-line--assistant">
                      <div className="v02-line-head"><span>DOMOFON AI</span><span className="v02-mono">NA ŻYWO</span></div>
                      <p>{liveDraft}<i className="v02-caret" /></p>
                    </div>
                  )}
                  <div ref={scrollRef} />
                </div>
                <div className="v02-quick">
                  {QUICK_PHRASES.map((phrase) => (
                    <button key={phrase} type="button" className="v02-chip" onClick={() => void sendTextMessage(phrase)}>
                      {phrase}
                    </button>
                  ))}
                </div>
              </section>

              <section className="v02-panel">
                <div className="v02-controls">
                  <button
                    type="button"
                    className={`v02-square-btn${micMuted ? ' is-muted' : ''}`}
                    onClick={toggleMicMute}
                    aria-pressed={micMuted}
                  >
                    <MicIcon size={30} />
                    <span>{micMuted ? 'WYCISZONY' : 'MIKROFON'}</span>
                  </button>
                  <button
                    type="button"
                    className={`v02-square-btn${speakerMuted ? ' is-muted' : ''}`}
                    onClick={() => setSpeakerMuted((value) => !value)}
                    aria-pressed={speakerMuted}
                  >
                    <SpeakerIcon size={30} />
                    <span>{speakerMuted ? 'WYCISZONY' : 'GŁOŚNIK'}</span>
                  </button>
                </div>
                <div className="v02-level" aria-hidden="true">
                  <span style={{ transform: `scaleX(${Math.max(0.04, audioLevel)})` }} />
                </div>
                <p className="v02-mono v02-muted">
                  {phase === 'connecting' ? 'ŁĄCZENIE Z ASYSTENTEM…' : mode === 'live' ? '16 kHz PCM · WS' : 'TRYB TEKSTOWY · FALLBACK'}
                </p>
              </section>
            </aside>
          </section>
        )}

        {view === 'warning' && (
          <section className="v02-guest-grid v02-guest-grid--call">
            <div className="v02-monolith v02-monolith--warning" role="alert" aria-live="assertive">
              <HazardTape tone="warning" />
              <div className="v02-warning-body">
                <span className="v02-warning-icon"><AlertIcon size={70} /></span>
                <h2>WYKRYTO<br />OBECNOŚĆ</h2>
                <p className="v02-warning-copy">
                  Ktoś wszedł, ale w Wi-Fi nie ma żadnego domownika. Potwierdź tożsamość, żeby wyłączyć alarm.
                </p>
                <div className="v02-count" aria-label={`Pozostało ${seconds} sekund`}>
                  00:{String(seconds).padStart(2, '0')}
                </div>
                <div className="v02-warning-actions">
                  <button type="button" className="v02-btn v02-btn--yellow v02-btn--big" onClick={() => setOverride('verify')}>
                    <HandIcon size={28} />
                    POMACHAJ DO KAMERY
                  </button>
                  <button type="button" className="v02-btn v02-btn--paper v02-btn--big" onClick={confirmIdentity}>
                    <ShieldIcon size={26} />
                    TO JA
                  </button>
                </div>
              </div>
              <HazardTape tone="warning" />
            </div>

            <aside className="v02-side">
              <section className="v02-panel v02-panel--steps">
                <div className="v02-panel-head"><h2>CO TERAZ?</h2><span className="v02-mono">3 KROKI</span></div>
                <ol className="v02-steps">
                  <li><span className="v02-step-no">01</span><div><strong>POMACHAJ</strong><p>Zostań w kadrze kamery 2 sekundy.</p></div></li>
                  <li><span className="v02-step-no">02</span><div><strong>ALBO „TO JA”</strong><p>Jedno naciśnięcie wystarczy.</p></div></li>
                  <li><span className="v02-step-no">03</span><div><strong>ALARM PO {String(seconds).padStart(2, '0')} s</strong><p>Bez potwierdzenia wezwiemy pomoc.</p></div></li>
                </ol>
              </section>
              <section className="v02-panel v02-panel--quote">
                <span className="v02-label">KOMUNIKAT GŁOSOWY</span>
                <p>„Wykryto obecność. Pomachaj do kamery lub potwierdź tożsamość.”</p>
                <span className="v02-mono">PL · GŁOŚNIK · 0,8×</span>
              </section>
              <button type="button" className="v02-btn v02-btn--danger v02-btn--wide" onClick={() => setDialOpen(true)}>
                <SirenIcon size={22} />
                112 (DEMO)
              </button>
            </aside>
          </section>
        )}

        {view === 'verify' && (
          <section className="v02-monolith v02-monolith--verify">
            <div className="v02-verify-head">
              <span className="v02-live"><AlertDot tone="soon" /> WERYFIKACJA</span>
              <span className="v02-mono">POTWIERDŹ OBECNOŚĆ · 00:{String(seconds).padStart(2, '0')}</span>
            </div>
            <div className="v02-verify-body">
              <div className="v02-camera">
                <span className="v02-cam-tag">KAMERA 01 · ROI</span>
                <WaveHand progress={Math.min(5, Math.max(0, 5 - Math.ceil(seconds / 3)))} />
                <span className="v02-camera-foot v02-mono">WYKRYWAM RUCH… · 12 kl./s</span>
              </div>
              <div className="v02-verify-copy">
                <WaveIcon size={44} />
                <h2>POMACHAJ<br />DO KAMERY</h2>
                <p>Zostań w kadrze 2 sekundy. To wystarczy, żeby potwierdzić, że jesteś domownikiem.</p>
                <div className="v02-verify-actions">
                  <button type="button" className="v02-btn v02-btn--yellow v02-btn--big" onClick={confirmIdentity}>
                    <CheckIcon size={24} />
                    TO JA
                  </button>
                  <button type="button" className="v02-btn v02-btn--paper" onClick={() => setOverride(null)}>
                    ANULUJ
                  </button>
                </div>
                <p className="v02-mono v02-muted">DEMO: DETEKCJA RUCHU, NIE ROZPOZNAWANIE GESTÓW</p>
              </div>
            </div>
          </section>
        )}
      </main>

      {view === 'alarm' && (
        <AlarmTakeover
          reason="NIKT NIE POTWIERDZIŁ WEJŚCIA"
          detail="Drzwi otwarte · 0 domowników w Wi-Fi · 21:48"
          onConfirm={confirmIdentity}
          onCall={() => setDialOpen(true)}
          onSilence={() => {
            setSeconds(20);
            setOverride('warning');
          }}
        />
      )}

      {success && <Stamp>{success}</Stamp>}

      <DemoStatePanel
        open={demoOpen}
        current={currentStage}
        onPick={pickStage}
        onClose={() => setDemoOpen(false)}
      />

      {dialOpen && (
        <div className="v02-modal-backdrop" role="presentation" onClick={() => setDialOpen(false)}>
          <div
            className="v02-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="v02-dial-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="v02-modal-head">
              <h3 id="v02-dial-title">SYMULACJA 112</h3>
              <button type="button" className="v02-modal-close" onClick={() => setDialOpen(false)} aria-label="Zamknij">
                ×
              </button>
            </div>
            <div className="v02-dial-number">112</div>
            <p className="v02-dial-copy">
              To tylko demonstracja. Aplikacja nie wykonuje prawdziwych połączeń alarmowych.
            </p>
            <p className="v02-mono">{dialCalling ? 'SYMULOWANIE POŁĄCZENIA…' : 'GOTOWY DO SYMULACJI'}</p>
            <div className="v02-modal-actions">
              <button
                type="button"
                className={`v02-btn ${dialCalling ? 'v02-btn--paper' : 'v02-btn--danger'}`}
                onClick={() => setDialCalling((value) => !value)}
              >
                {dialCalling ? 'ZAKOŃCZ SYMULACJĘ' : 'SYMULUJ POŁĄCZENIE'}
              </button>
              <button type="button" className="v02-btn v02-btn--ghost" onClick={() => setDialOpen(false)}>
                ZAMKNIJ
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};

