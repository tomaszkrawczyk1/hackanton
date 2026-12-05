import React, { useEffect, useState } from 'react';
import { AlertIcon, CheckIcon, HandIcon, MoonIcon, ShieldIcon, SirenIcon, SunIcon } from './icons';
import { toggleV02Dark, useV02Dark } from './theme';

export type DemoStage = 'idle' | 'call' | 'warning' | 'alarm' | 'verify';

const DEMO_LABELS: { id: DemoStage; label: string; key: string }[] = [
  { id: 'idle', label: 'IDLE', key: '1' },
  { id: 'call', label: 'ROZMOWA', key: '2' },
  { id: 'warning', label: 'WARNING', key: '3' },
  { id: 'alarm', label: 'ALARM', key: '4' },
  { id: 'verify', label: 'POMACHAJ', key: '5' },
];

export const ThemeToggle: React.FC<{ compact?: boolean }> = ({ compact }) => {
  const dark = useV02Dark();
  return (
    <button
      type="button"
      className={`v02-theme-toggle${compact ? ' v02-theme-toggle--compact' : ''}`}
      onClick={toggleV02Dark}
      aria-pressed={dark}
      title={dark ? 'Włącz motyw jasny' : 'Włącz motyw ciemny'}
    >
      {dark ? <SunIcon size={18} /> : <MoonIcon size={18} />}
      <span>{dark ? 'JASNY' : 'CIEMNY'}</span>
    </button>
  );
};

export const HazardTape: React.FC<{ tone?: 'warning' | 'alarm'; label?: string }> = ({
  tone = 'warning',
  label,
}) => (
  <div className={`v02-hazard v02-hazard--${tone}`} aria-hidden="true">
    {label && <span className="v02-hazard-label">{label}</span>}
  </div>
);

export const DemoStatePanel: React.FC<{
  open: boolean;
  current: DemoStage;
  onPick: (stage: DemoStage) => void;
  onClose: () => void;
}> = ({ open, current, onPick, onClose }) => {
  if (!open) return null;
  return (
    <div className="v02-demo-panel" role="dialog" aria-label="Reżyserka demo — wybierz stan panelu">
      <div className="v02-demo-head">
        <strong>REŻYSERKA / STAN</strong>
        <button type="button" onClick={onClose} aria-label="Zamknij reżyserkę">
          ×
        </button>
      </div>
      <div className="v02-demo-grid">
        {DEMO_LABELS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`v02-demo-btn${current === item.id ? ' is-active' : ''}`}
            onClick={() => onPick(item.id)}
          >
            <span className="v02-demo-key">{item.key}</span>
            <span>{item.label}</span>
          </button>
        ))}
      </div>
      <p className="v02-demo-hint">Skróty 1–5 · 0 = automat</p>
    </div>
  );
};

export const WaveHand: React.FC<{ progress: number }> = ({ progress }) => (
  <div className="v02-wave-visual" aria-hidden="true">
    <div className="v02-wave-roi" />
    <HandIcon size={150} className="v02-hand" />
    <div className="v02-wave-progress">
      {[0, 1, 2, 3, 4].map((i) => (
        <span key={i} className={progress > i ? 'is-on' : ''} />
      ))}
    </div>
  </div>
);

export const AlarmTakeover: React.FC<{
  reason: string;
  detail: string;
  countdown?: number;
  onConfirm: () => void;
  onCall: () => void;
  onSilence: () => void;
}> = ({ reason, detail, countdown, onConfirm, onCall, onSilence }) => (
  <div className="v02-alarm" role="alertdialog" aria-modal="true" aria-labelledby="v02-alarm-title">
    <div className="v02-alarm-frame">
      <HazardTape tone="alarm" />
      <div className="v02-alarm-body">
        <div className="v02-alarm-main">
          <div className="v02-alarm-kicker">
            <SirenIcon size={30} />
            <span>DOMOWNIK · STRAŻNIK</span>
            {countdown !== undefined && <span className="v02-alarm-count">00:{String(countdown).padStart(2, '0')}</span>}
          </div>
          <h2 id="v02-alarm-title">ALARM</h2>
          <p className="v02-alarm-reason">{reason}</p>
          <p className="v02-alarm-detail">{detail}</p>
          <div className="v02-alarm-actions">
            <button type="button" className="v02-btn v02-btn--yellow v02-btn--huge" onClick={onConfirm} autoFocus>
              <ShieldIcon size={28} />
              <span>TO JA — WYŁĄCZ ALARM</span>
            </button>
            <button type="button" className="v02-btn v02-btn--alarm v02-btn--huge" onClick={onCall}>
              <SirenIcon size={26} />
              <span>112 (DEMO)</span>
            </button>
          </div>
          <button type="button" className="v02-alarm-silence" onClick={onSilence}>
            Wycisz na 60 s
          </button>
        </div>
        <aside className="v02-alarm-side" aria-label="Podgląd kamery">
          <div className="v02-cam-frame">
            <span className="v02-cam-tag">KAMERA 01</span>
            <div className="v02-cam-noise" />
            <div className="v02-cam-roi">
              <span>ROI</span>
            </div>
            <span className="v02-cam-foot">21:48:06 · 12 kl./s</span>
          </div>
          <p className="v02-mono">DRZWI OTWARTE · 0/4 W WI-FI</p>
        </aside>
      </div>
      <HazardTape tone="alarm" />
    </div>
  </div>
);

export const Stamp: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="v02-stamp" role="status">
    <CheckIcon size={34} />
    <span>{children}</span>
  </div>
);

export const Toast: React.FC<{ text: string; tone?: 'info' | 'error' }> = ({ text, tone = 'info' }) => {
  const [visible, setVisible] = useState(Boolean(text));
  useEffect(() => {
    setVisible(Boolean(text));
    if (!text) return;
    const id = window.setTimeout(() => setVisible(false), 3600);
    return () => window.clearTimeout(id);
  }, [text]);
  if (!visible) return null;
  return (
    <div className={`v02-toast v02-toast--${tone}`} role="status" aria-live="polite">
      {text}
    </div>
  );
};

export const useHotkeys = (handler: (key: string) => void) => {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      handler(event.key);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handler]);
};

export const AlertDot: React.FC<{ tone?: 'fresh' | 'soon' | 'urgent' | 'neutral'; label?: string }> = ({
  tone = 'fresh',
  label,
}) => (
  <span className={`v02-dot v02-dot--${tone}`} role={label ? 'img' : undefined} aria-label={label} />
);

export const SirenBadge: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <span className="v02-siren-badge">
    <AlertIcon size={18} />
    {children}
  </span>
);
