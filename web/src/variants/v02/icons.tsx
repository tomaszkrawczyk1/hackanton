import React from 'react';

interface IconProps {
  size?: number;
  className?: string;
}

const base = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2.8,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
};

export const BellIcon: React.FC<IconProps> = ({ size = 24, className }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" {...base} className={className}>
    <path d="M6 9a6 6 0 1 1 12 0c0 5 2 6.5 2 6.5H4S6 14 6 9" />
    <path d="M10 19a2 2 0 0 0 4 0" />
  </svg>
);

export const MicIcon: React.FC<IconProps> = ({ size = 24, className }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" {...base} className={className}>
    <rect x="9" y="2.5" width="6" height="11" />
    <path d="M5.5 11a6.5 6.5 0 0 0 13 0" />
    <path d="M12 17.5V21" />
    <path d="M8.5 21h7" />
  </svg>
);

export const SpeakerIcon: React.FC<IconProps> = ({ size = 24, className }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" {...base} className={className}>
    <path d="M4 9h4l5-4v14l-5-4H4Z" />
    <path d="M16.5 8.5a5 5 0 0 1 0 7" />
    <path d="M19.5 5.5a9 9 0 0 1 0 13" />
  </svg>
);

export const PhoneOffIcon: React.FC<IconProps> = ({ size = 24, className }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" {...base} className={className}>
    <path d="M4 14.5 8 12l2.5 3a12 12 0 0 0 4.5-1.5A12 12 0 0 0 18.5 9l3 1.5" />
    <path d="M3 3 21 21" />
  </svg>
);

export const HandIcon: React.FC<IconProps> = ({ size = 96, className }) => (
  <svg width={size} height={size} viewBox="0 0 64 72" {...base} className={className}>
    <path d="M22 38V14a4 4 0 0 1 8 0v18" />
    <path d="M30 30V10a4 4 0 0 1 8 0v22" />
    <path d="M38 32V14a4 4 0 0 1 8 0v22" />
    <path d="M46 35V22a4 4 0 0 1 8 0v22c0 13-9 22-21 22-9 0-15-4-20-12L4 40a4.5 4.5 0 0 1 7.5-5L22 47" />
    <path d="M14 6 9 1M50 6l5-5M32 3V-3" />
  </svg>
);

export const SirenIcon: React.FC<IconProps> = ({ size = 24, className }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" {...base} className={className}>
    <path d="M7 18v-5a5 5 0 0 1 10 0v5" />
    <path d="M4 18h16v3H4Z" />
    <path d="M12 5V2M5.5 7 3.5 5M18.5 7l2-2" />
  </svg>
);

export const KeyIcon: React.FC<IconProps> = ({ size = 24, className }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" {...base} className={className}>
    <circle cx="8" cy="8" r="4.5" />
    <path d="m11.5 11.5 9 9" />
    <path d="m17 17 2-2M14.5 14.5l2-2" />
  </svg>
);

export const ArrowLeftIcon: React.FC<IconProps> = ({ size = 24, className }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" {...base} className={className}>
    <path d="M20 12H4" />
    <path d="m10 6-6 6 6 6" />
  </svg>
);

export const SunIcon: React.FC<IconProps> = ({ size = 20, className }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" {...base} className={className}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4" />
  </svg>
);

export const MoonIcon: React.FC<IconProps> = ({ size = 20, className }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" {...base} className={className}>
    <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z" />
  </svg>
);

export const AlertIcon: React.FC<IconProps> = ({ size = 24, className }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" {...base} className={className}>
    <path d="M12 3 22 21H2L12 3Z" />
    <path d="M12 9v5" />
    <path d="M12 18h.01" />
  </svg>
);

export const CheckIcon: React.FC<IconProps> = ({ size = 24, className }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" {...base} className={className}>
    <path d="m3 12 6 6L21 5" />
  </svg>
);

export const WaveIcon: React.FC<IconProps> = ({ size = 24, className }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" {...base} className={className}>
    <path d="M3 12h2l2-6 3 12 3-9 2 5 2-2h4" />
  </svg>
);

export const SparkIcon: React.FC<IconProps> = ({ size = 20, className }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" {...base} className={className}>
    <path d="M12 2v5M12 17v5M2 12h5M17 12h5M5 5l3.5 3.5M15.5 15.5 19 19M19 5l-3.5 3.5M8.5 15.5 5 19" />
  </svg>
);

export const ShieldIcon: React.FC<IconProps> = ({ size = 24, className }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" {...base} className={className}>
    <path d="M12 2 20 5v6c0 5-3.5 9-8 11-4.5-2-8-6-8-11V5l8-3Z" />
    <path d="m8.5 11.5 2.5 2.5 4.5-5" />
  </svg>
);

export const WifiIcon: React.FC<IconProps> = ({ size = 24, className }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" {...base} className={className}>
    <path d="M3 8.5a14 14 0 0 1 18 0" />
    <path d="M6.5 12.5a9 9 0 0 1 11 0" />
    <path d="M10 16.5a4 4 0 0 1 4 0" />
    <path d="M12 20h.01" />
  </svg>
);
