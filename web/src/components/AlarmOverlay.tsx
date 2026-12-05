import React, { useState } from 'react';
import type { GuardLogEntry } from '../types';
import { AlertIcon, ShieldIcon } from './Icons';

interface AlarmOverlayProps {
  minimized: boolean;
  entry: GuardLogEntry | undefined; // the log entry that raised the alarm
  onDismiss: () => Promise<void>;
  onShow?: () => void; // only for the full dialog
}

/** Shown on every tab while the alarm lasts: a full dialog, or a strip after "Pokaż Strażnika". */
export const AlarmOverlay: React.FC<AlarmOverlayProps> = ({ minimized, entry, onDismiss, onShow }) => {
  const [busy, setBusy] = useState(false);

  async function dismiss() {
    setBusy(true);
    try {
      await onDismiss();
    } finally {
      setBusy(false);
    }
  }

  const time = entry
    ? new Date(entry.created * 1000).toLocaleTimeString('pl-PL', {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Europe/Warsaw',
      })
    : '';

  // The heading already says ALARM, so drop the same word from the start of the server text.
  const text = entry?.text.replace(/^alarm:\s*/i, '') ?? '';
  const description = text ? text[0].toUpperCase() + text.slice(1) : 'Ktoś wszedł do domu, a nikt z domowników nie wrócił.';

  if (minimized) {
    return (
      <div className="alarm-strip" role="alert">
        <AlertIcon size={18} />
        <span className="alarm-strip-text">ALARM w domu{time && ` od ${time}`}</span>
        <button type="button" className="btn btn--sm alarm-strip-btn" disabled={busy} onClick={dismiss}>
          Wyłącz alarm
        </button>
      </div>
    );
  }

  return (
    <div className="alarm-overlay" role="alertdialog" aria-modal="true" aria-labelledby="alarm-title" aria-describedby="alarm-desc">
      <div className="alarm-card">
        <span className="alarm-icon" aria-hidden="true">
          <AlertIcon size={40} />
        </span>
        <h2 id="alarm-title" className="alarm-title">ALARM</h2>
        <p id="alarm-desc" className="alarm-text">
          {description}
        </p>
        {time && <p className="alarm-time">Od {time}</p>}
        <div className="alarm-actions">
          <button type="button" className="btn btn--lg btn--full alarm-dismiss" disabled={busy} onClick={dismiss} autoFocus>
            <ShieldIcon size={20} />
            <span>Wyłącz alarm</span>
          </button>
          <button type="button" className="btn btn--lg btn--full alarm-show" onClick={onShow}>
            Pokaż Strażnika
          </button>
        </div>
      </div>
    </div>
  );
};
