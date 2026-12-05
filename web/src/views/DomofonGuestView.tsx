import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, domofonWsUrl, USE_MOCK } from '../api';
import type { DomofonTranscriptEntry, DomofonVisit } from '../types';

interface DomofonGuestViewProps {
  onBack: () => void;
}

type GuestMode = 'live' | 'text';
type CallPhase = 'idle' | 'connecting' | 'ready' | 'ended';

const QUICK_PHRASES = [
  'Dzień dobry, kurier InPost z paczką',
  'Cześć, jesteśmy koleżankami Zosi',
  'Czy ktoś jest teraz w domu?',
  'Proszę otworzyć, mam przesyłkę poleconą',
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
  for (let i = 0; i < samples; i++) {
    out[i] = view.getInt16(i * 2, true) / 32768;
  }
  return out;
}

export const DomofonGuestView: React.FC<DomofonGuestViewProps> = ({ onBack }) => {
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

  // Token stays strictly in memory (never localStorage).
  const tokenRef = useRef<string>('');
  const visitIdRef = useRef<number | null>(null);
  const fallbackActiveRef = useRef(false);
  const wsRef = useRef<WebSocket | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const playQueueTimeRef = useRef<number>(0);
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
    scrollRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [transcript.length, liveDraft, doorOpened]);

  const playDoorChime = useCallback(() => {
    try {
      const ctx = audioCtxRef.current ?? new AudioContext();
      audioCtxRef.current = ctx;
      if (ctx.state === 'suspended') void ctx.resume();
      const now = ctx.currentTime;
      [660, 880].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.001, now + idx * 0.14);
        gain.gain.exponentialRampToValueAtTime(0.18, now + idx * 0.14 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.14 + 0.35);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.14);
        osc.stop(now + idx * 0.14 + 0.36);
      });
    } catch {
      // Ignore audio errors on headless/restricted browsers
    }
  }, []);

  const queuePcm24kPlayback = useCallback((b64: string) => {
    if (speakerMutedRef.current) return;
    try {
      const ctx = audioCtxRef.current ?? new AudioContext();
      audioCtxRef.current = ctx;
      if (ctx.state === 'suspended') void ctx.resume();
      const floatData = pcm16Base64ToFloat32(b64);
      if (floatData.length === 0) return;
      const buf = ctx.createBuffer(1, floatData.length, 24000);
      buf.getChannelData(0).set(floatData);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      const startAt = Math.max(ctx.currentTime, playQueueTimeRef.current);
      src.start(startAt);
      playQueueTimeRef.current = startAt + buf.duration;
    } catch {
      // Ignore audio decode errors
    }
  }, []);

  const cleanupMediaAndWs = useCallback(() => {
    if (processorRef.current) {
      processorRef.current.disconnect();
      processorRef.current.onaudioprocess = null;
      processorRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    if (wsRef.current) {
      const ws = wsRef.current;
      wsRef.current = null;
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close();
      }
    }
    setWsConnected(false);
    setAudioLevel(0);
  }, []);

  useEffect(() => {
    return () => {
      cleanupMediaAndWs();
      if (audioCtxRef.current) {
        void audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
    };
  }, [cleanupMediaAndWs]);

  const startMicrophone = useCallback(async (ws: WebSocket) => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setErrorMsg('Brak dostępu do mikrofonu — użyj pola tekstowego poniżej.');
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

      processor.onaudioprocess = (ev) => {
        const data = ev.inputBuffer.getChannelData(0);
        let peak = 0;
        for (let i = 0; i < data.length; i += 8) {
          const v = Math.abs(data[i]);
          if (v > peak) peak = v;
        }
        setAudioLevel(micMutedRef.current ? 0 : Math.min(1, peak * 3.2));

        if (!micMutedRef.current && ws.readyState === WebSocket.OPEN) {
          const b64 = float32ToPcm16Base64(data, ctx.sampleRate, 16000);
          ws.send(JSON.stringify({ type: 'input_audio_buffer.append', audio: b64 }));
        }
      };

      // Connect through a silent gain node to keep ScriptProcessor active without feedback.
      const silent = ctx.createGain();
      silent.gain.value = 0;
      source.connect(processor);
      processor.connect(silent);
      silent.connect(ctx.destination);
    } catch {
      setErrorMsg('Mikrofon niedostępny lub odrzucono uprawnienia — możesz pisać tekstem poniżej.');
    }
  }, []);

  const appendEntry = useCallback((entry: DomofonTranscriptEntry) => {
    setTranscript((prev) => [...prev, entry]);
  }, []);

  async function startVisit() {
    setErrorMsg('');
    setInfoMsg('');
    setDoorOpened(false);
    setLiveDraft('');
    setTranscript([]);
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

      // Live WebSocket mode
      const ws = new WebSocket(domofonWsUrl(res.id, res.token));
      wsRef.current = ws;

      ws.onopen = () => {
        setWsConnected(true);
      };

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
              if (clean) {
                appendEntry({ role: 'assistant', text: clean, at: Math.floor(Date.now() / 1000) });
              }
              return '';
            });
          } else if (
            type === 'conversation.item.input_audio_transcription.completed' &&
            typeof msg.transcript === 'string'
          ) {
            const text = msg.transcript.trim();
            if (text) {
              appendEntry({ role: 'visitor', text, at: Math.floor(Date.now() / 1000) });
            }
          } else if (type === 'domofon.door_opened') {
            setDoorOpened(true);
            playDoorChime();
            appendEntry({
              role: 'system',
              text: 'Przekaźnik zamka uruchomiony — drzwi otwarte!',
              at: Number(msg.opened ?? Math.floor(Date.now() / 1000)),
            });
          } else if (type === 'domofon.fallback') {
            const fallbackText =
              typeof msg.message === 'string' && msg.message.trim()
                ? msg.message
                : 'Limit lub koniec sesji głosowej — przełączono płynnie na tryb tekstowy.';
            fallbackActiveRef.current = true;
            setInfoMsg(fallbackText);
            setMode('text');
            setPhase('ready');
            appendEntry({
              role: 'system',
              text: fallbackText,
              at: Math.floor(Date.now() / 1000),
            });
            cleanupMediaAndWs();
          } else if (type === 'error') {
            const errObj = msg.error as { message?: string } | undefined;
            setErrorMsg(errObj?.message || 'Błąd połączenia z asystentem głosowym.');
          }
        } catch {
          // Ignore malformed WS frame
        }
      };

      ws.onerror = () => {
        if (!fallbackActiveRef.current) {
          setErrorMsg('Nie udało się połączyć z dźwiękiem na żywo. Przełącz na tryb tekstowy.');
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

  // Polling in text mode to pick up member replies and remote door opening
  useEffect(() => {
    if (phase !== 'ready' || !visitId || !tokenRef.current) return;
    if (mode !== 'text' && !USE_MOCK) return;

    let cancelled = false;
    const poll = async () => {
      try {
        const res = await api.getDomofonTextVisit(visitId, tokenRef.current);
        if (cancelled) return;
        const v: DomofonVisit = res.visit;
        setTranscript(v.transcript);
        if (v.opened > 0) {
          setDoorOpened((was) => {
            if (!was) playDoorChime();
            return true;
          });
        }
        if (v.ended > 0) {
          setPhase('ended');
        }
      } catch {
        // Ignore transient poll error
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
    if (!clean || !visitId || phase !== 'ready') return;
    setInputText('');
    setErrorMsg('');

    if (mode === 'live' && !USE_MOCK && wsRef.current?.readyState === WebSocket.OPEN) {
      appendEntry({ role: 'visitor', text: clean, at: Math.floor(Date.now() / 1000) });
      wsRef.current.send(
        JSON.stringify({
          type: 'conversation.item.create',
          item: {
            type: 'message',
            role: 'user',
            content: [{ type: 'input_text', text: clean }],
          },
        })
      );
      wsRef.current.send(JSON.stringify({ type: 'response.create' }));
      return;
    }

    setSendingText(true);
    try {
      const res = await api.sendDomofonText(visitId, tokenRef.current, clean);
      setTranscript(res.visit.transcript);
      if (res.visit.opened > 0) {
        setDoorOpened((was) => {
          if (!was) playDoorChime();
          return true;
        });
      }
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
        // ignore
      }
    }
    setPhase('ended');
  }

  function toggleMicMute() {
    if (!micMuted && wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'input_audio_buffer.commit' }));
    }
    setMicMuted((m) => !m);
  }

  function resetPanel() {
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
    setPhase('idle');
  }

  const formatAt = (sec: number) =>
    new Date(sec * 1000).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' });

  return (
    <div className="domofon-guest-shell">
      <header className="domofon-guest-topbar">
        <div className="domofon-guest-brand">
          <span className={`domofon-led domofon-led--${phase === 'ready' ? 'on' : phase === 'connecting' ? 'wait' : 'off'}`} />
          <div>
            <div className="domofon-guest-unit">KLATKA B · MIESZKANIE 7</div>
            <div className="domofon-guest-title">Domofon AI</div>
          </div>
        </div>

        <div className="domofon-guest-top-actions">
          {phase === 'idle' && (
            <div className="domofon-mode-switch" role="group" aria-label="Tryb połączenia">
              <button
                type="button"
                className={`domofon-mode-btn${mode === 'live' ? ' domofon-mode-btn--active' : ''}`}
                onClick={() => setMode('live')}
              >
                Głos na żywo (WS)
              </button>
              <button
                type="button"
                className={`domofon-mode-btn${mode === 'text' ? ' domofon-mode-btn--active' : ''}`}
                onClick={() => setMode('text')}
              >
                Tryb tekstowy
              </button>
            </div>
          )}
          <button type="button" className="domofon-back-btn" onClick={onBack}>
            Wróć do Domownika
          </button>
        </div>
      </header>

      <main className="domofon-guest-main">
        {doorOpened && (
          <div className="domofon-door-banner" role="status" aria-live="assertive">
            <span className="domofon-door-dot" />
            <div>
              <strong>DRZWI OTWARTE</strong>
              <span>Zamek odblokowany — zapraszamy na klatkę</span>
            </div>
          </div>
        )}

        {infoMsg && (
          <div className="domofon-guest-info" role="status">
            {infoMsg}
          </div>
        )}

        {errorMsg && (
          <div className="domofon-guest-error" role="alert">
            {errorMsg}
          </div>
        )}

        {phase === 'idle' ? (
          <section className="domofon-idle-stage">
            <div className="domofon-speaker-grille" aria-hidden="true">
              {Array.from({ length: 18 }).map((_, i) => (
                <span key={i} />
              ))}
            </div>

            <button type="button" className="domofon-ring-btn" onClick={startVisit}>
              <span className="domofon-ring-pulse" aria-hidden="true" />
              <span className="domofon-ring-label">ZADZWOŃ</span>
              <span className="domofon-ring-sub">
                {mode === 'live' ? 'Połączenie głosowe z asystentem AI' : 'Połączenie tekstowe z asystentem AI'}
              </span>
            </button>

            <p className="domofon-idle-hint">
              Naciśnij dzwonek, aby porozmawiać z asystentem mieszkania lub zostawić wiadomość domownikom.
            </p>
          </section>
        ) : (
          <section className="domofon-call-stage">
            <div className="domofon-call-status">
              <div className="domofon-call-badges">
                <span className="domofon-pill">
                  Wizyta #{visitId} · {mode === 'live' ? 'Live Audio' : 'Tekst'}
                </span>
                {mode === 'live' && !USE_MOCK && (
                  <span className={`domofon-pill ${wsConnected ? 'domofon-pill--ok' : 'domofon-pill--warn'}`}>
                    {wsConnected ? 'WebSocket aktywny' : 'Łączenie…'}
                  </span>
                )}
                {USE_MOCK && <span className="domofon-pill domofon-pill--warn">Tryb demo (mock)</span>}
              </div>

              <div className="domofon-call-controls">
                {mode === 'live' && phase === 'ready' && (
                  <>
                    <button
                      type="button"
                      className={`domofon-ctrl-btn${micMuted ? ' domofon-ctrl-btn--muted' : ''}`}
                      onClick={toggleMicMute}
                    >
                      {micMuted ? 'Mikrofon wyciszony' : 'Mikrofon włączony'}
                    </button>
                    <button
                      type="button"
                      className={`domofon-ctrl-btn${speakerMuted ? ' domofon-ctrl-btn--muted' : ''}`}
                      onClick={() => setSpeakerMuted((s) => !s)}
                    >
                      {speakerMuted ? 'Głośnik wyciszony' : 'Głośnik włączony'}
                    </button>
                  </>
                )}
                {phase === 'ready' || phase === 'connecting' ? (
                  <button type="button" className="domofon-end-btn" onClick={endVisit}>
                    Zakończ rozmowę
                  </button>
                ) : (
                  <button type="button" className="domofon-new-btn" onClick={resetPanel}>
                    Nowe połączenie
                  </button>
                )}
              </div>
            </div>

            {mode === 'live' && phase === 'ready' && (
              <div className="domofon-vu-wrap" aria-hidden="true">
                <div className="domofon-vu-label">Poziom mikrofonu (16 kHz PCM)</div>
                <div className="domofon-vu-track">
                  <div className="domofon-vu-fill" style={{ width: `${Math.round(audioLevel * 100)}%` }} />
                </div>
              </div>
            )}

            <div className="domofon-subtitles" aria-live="polite">
              {transcript.map((entry, idx) => (
                <div key={idx} className={`domofon-line domofon-line--${entry.role}`}>
                  <div className="domofon-line-head">
                    <span className="domofon-line-role">
                      {entry.role === 'visitor'
                        ? 'Gość'
                        : entry.role === 'assistant'
                          ? 'Domofon AI'
                          : entry.role === 'member'
                            ? 'Domownik'
                            : 'System'}
                    </span>
                    <span className="domofon-line-time">{formatAt(entry.at)}</span>
                  </div>
                  <p className="domofon-line-text">{entry.text}</p>
                </div>
              ))}

              {liveDraft && (
                <div className="domofon-line domofon-line--assistant domofon-line--draft">
                  <div className="domofon-line-head">
                    <span className="domofon-line-role">Domofon AI (na żywo…)</span>
                  </div>
                  <p className="domofon-line-text">{liveDraft}</p>
                </div>
              )}
              <div ref={scrollRef} />
            </div>

            {phase === 'ready' && (
              <div className="domofon-guest-composer-wrap">
                <div className="domofon-quick-row">
                  {QUICK_PHRASES.map((phrase) => (
                    <button
                      key={phrase}
                      type="button"
                      className="domofon-quick-chip"
                      disabled={sendingText}
                      onClick={() => sendTextMessage(phrase)}
                    >
                      {phrase}
                    </button>
                  ))}
                </div>
                <form
                  className="domofon-guest-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void sendTextMessage(inputText);
                  }}
                >
                  <input
                    type="text"
                    placeholder={
                      mode === 'live'
                        ? 'Mów do mikrofonu albo wpisz wiadomość…'
                        : 'Napisz wiadomość do domofonu…'
                    }
                    value={inputText}
                    onChange={(e) => setInputText(e.target.value)}
                    disabled={sendingText}
                  />
                  <button type="submit" disabled={sendingText || !inputText.trim()}>
                    {sendingText ? 'Wysyłam…' : 'Wyślij'}
                  </button>
                </form>
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
};
