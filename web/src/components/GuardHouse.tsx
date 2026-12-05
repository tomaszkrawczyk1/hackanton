import React from 'react';
import { userInitial } from '../format';
import type { Guard, HouseholdUser } from '../types';

interface GuardHouseProps {
  guard: Guard;
  users: HouseholdUser[];
  doorOpen: boolean;
  remaining: number; // seconds left while counting
}

const SLOT_X = [118, 164, 210, 256];
const SLOT_Y = [150, 188];
const SLOTS = SLOT_X.length * SLOT_Y.length;

function shortLabel(text: string, max = 9): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export function formatCountdown(sec: number): string {
  const s = Math.max(0, sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export const GuardHouse: React.FC<GuardHouseProps> = ({ guard, users, doorOpen, remaining }) => {
  const usersById = new Map(users.map((u) => [u.id, u]));
  const connected = guard.devices.filter((d) => d.connected);
  const shown = connected.length > SLOTS ? connected.slice(0, SLOTS - 1) : connected;
  const extra = connected.length - shown.length;

  const roofText =
    guard.status === 'counting' ? formatCountdown(remaining) : guard.status === 'alarm' ? 'ALARM' : 'Czuwa';

  return (
    <svg
      className={`guard-house guard-house--${guard.status}`}
      viewBox="0 0 320 240"
      role="img"
      aria-label={`Dom: drzwi ${doorOpen ? 'otwarte' : 'zamknięte'}, w Wi-Fi ${connected.length} z ${guard.devices.length} urządzeń`}
    >
      <line className="gh-ground" x1="6" y1="226" x2="314" y2="226" />

      <polygon className="gh-roof" points="14,100 160,22 306,100" />
      <text
        className={`gh-roof-text${guard.status === 'counting' ? ' gh-roof-text--big' : ''}`}
        x="160"
        y={guard.status === 'counting' ? 86 : 82}
        textAnchor="middle"
      >
        {roofText}
      </text>

      <rect className="gh-walls" x="32" y="96" width="256" height="130" />
      <rect className="gh-glow" x="32" y="96" width="256" height="130" />

      {/* Window */}
      <rect className="gh-window" x="100" y="110" width="44" height="30" rx="3" />
      <line className="gh-window-bar" x1="122" y1="110" x2="122" y2="140" />

      {/* Door: an open door swings out to the left and shows the dark hall */}
      {doorOpen ? (
        <g className="gh-door gh-door--open">
          <rect className="gh-door-hole" x="46" y="150" width="38" height="76" />
          <polygon className="gh-door-panel" points="46,150 26,158 26,220 46,226" />
        </g>
      ) : (
        <g className="gh-door">
          <rect className="gh-door-panel" x="46" y="150" width="38" height="76" rx="2" />
          <circle className="gh-door-knob" cx="76" cy="190" r="2.6" />
        </g>
      )}

      {/* Router with signal waves */}
      <g className="gh-router">
        <path className={`gh-wave${connected.length ? ' gh-wave--live' : ''}`} d="M250.2 115.5 A9 9 0 0 1 265.8 115.5" />
        <path className={`gh-wave gh-wave--2${connected.length ? ' gh-wave--live' : ''}`} d="M245 112.5 A15 15 0 0 1 271 112.5" />
        <path className={`gh-wave gh-wave--3${connected.length ? ' gh-wave--live' : ''}`} d="M239.8 109.5 A21 21 0 0 1 276.2 109.5" />
        <rect className="gh-router-box" x="240" y="124" width="36" height="12" rx="3" />
        <circle className="gh-router-led" cx="248" cy="130" r="1.8" />
        <circle className="gh-router-led" cx="254" cy="130" r="1.8" />
      </g>

      {/* Devices connected to the home Wi-Fi */}
      {shown.map((d, i) => {
        const x = SLOT_X[i % SLOT_X.length];
        const y = SLOT_Y[Math.floor(i / SLOT_X.length)];
        const owner = d.user_id != null ? usersById.get(d.user_id) : undefined;
        const guest = !d.trusted;
        const label = owner ? owner.name : d.name.replace(/^Telefon: /, '');
        return (
          <g key={d.id} className={`gh-device${guest ? ' gh-device--guest' : ''}`}>
            <rect
              x={x - 8}
              y={y}
              width="16"
              height="24"
              rx="3.5"
              style={guest ? undefined : { fill: owner?.color ?? 'var(--accent)' }}
            />
            <text className="gh-device-initial" x={x} y={y + 16} textAnchor="middle">
              {guest ? 'G' : userInitial(label)}
            </text>
            <text className="gh-device-label" x={x} y={y + 34} textAnchor="middle">
              {shortLabel(label)}
            </text>
          </g>
        );
      })}
      {extra > 0 && (
        <text
          className="gh-device-label gh-device-more"
          x={SLOT_X[SLOT_X.length - 1]}
          y={SLOT_Y[SLOT_Y.length - 1] + 16}
          textAnchor="middle"
        >
          +{extra}
        </text>
      )}
      {connected.length === 0 && (
        <text className="gh-empty" x="194" y="182" textAnchor="middle">
          Nikt nie jest w Wi-Fi
        </text>
      )}
    </svg>
  );
};
