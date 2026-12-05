import React from 'react';

interface IconProps {
  size?: number;
  className?: string;
}

export const FridgeIcon: React.FC<IconProps> = ({ size = 22, className }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
    <rect x="5" y="2.5" width="14" height="19" rx="2.5" />
    <line x1="5" y1="10" x2="19" y2="10" />
    <line x1="15.5" y1="5.5" x2="15.5" y2="7.5" />
    <line x1="15.5" y1="13" x2="15.5" y2="16.5" />
  </svg>
);

export const ChefIcon: React.FC<IconProps> = ({ size = 22, className }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
    <path d="M6 14v4.5A1.5 1.5 0 0 0 7.5 20h9a1.5 1.5 0 0 0 1.5-1.5V14" />
    <path d="M6 14a4 4 0 0 1-.8-7.92A4.5 4.5 0 0 1 12 4a4.5 4.5 0 0 1 6.8 2.08A4 4 0 0 1 18 14H6Z" />
    <line x1="9.5" y1="17" x2="14.5" y2="17" />
  </svg>
);

export const HomeIcon: React.FC<IconProps> = ({ size = 22, className }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
    <path d="M3.5 10.5 12 3.5l8.5 7" />
    <path d="M5.5 9.5V19a1.5 1.5 0 0 0 1.5 1.5h10A1.5 1.5 0 0 0 18.5 19V9.5" />
    <path d="M9.5 20.5v-5.5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v5.5" />
  </svg>
);

export const CalendarIcon: React.FC<IconProps> = ({ size = 22, className }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
    <rect x="3.5" y="5" width="17" height="15.5" rx="2" />
    <path d="M3.5 9.5h17M8 3v4M16 3v4" />
    <path d="M8 13.5h2M14 13.5h2M8 17h2" />
  </svg>
);

export const ChevronLeftIcon: React.FC<IconProps> = ({ size = 18, className }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
    <path d="m14.5 6-6 6 6 6" />
  </svg>
);

export const ChevronRightIcon: React.FC<IconProps> = ({ size = 18, className }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
    <path d="m9.5 6 6 6-6 6" />
  </svg>
);

export const ShoppingIcon: React.FC<IconProps> = ({ size = 22, className }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
    <path d="M6 7.5h12l-1 12a1.5 1.5 0 0 1-1.5 1.5h-7A1.5 1.5 0 0 1 7 19.5l-1-12Z" />
    <path d="M9 7.5V6a3 3 0 0 1 6 0v1.5" />
  </svg>
);

export const ChatIcon: React.FC<IconProps> = ({ size = 22, className }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
    <path d="M5 18.5 3.5 21l4.5-1.2A8.5 8.5 0 1 0 5 18.5Z" />
    <line x1="8.5" y1="10.5" x2="15.5" y2="10.5" />
    <line x1="8.5" y1="14" x2="13" y2="14" />
  </svg>
);

export const BellIcon: React.FC<IconProps> = ({ size = 20, className }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
    <path d="M6 9a6 6 0 1 1 12 0c0 5 2 6.5 2 6.5H4s2-1.5 2-6.5" />
    <path d="M10 19a2 2 0 0 0 4 0" />
  </svg>
);

export const CameraIcon: React.FC<IconProps> = ({ size = 18, className }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
    <path d="M4 8.5A2 2 0 0 1 6 6.5h2.2l1.4-2h4.8l1.4 2H18a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-9Z" />
    <circle cx="12" cy="13" r="3.2" />
  </svg>
);

export const PlusIcon: React.FC<IconProps> = ({ size = 18, className }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" className={className} aria-hidden="true">
    <line x1="12" y1="5" x2="12" y2="19" />
    <line x1="5" y1="12" x2="19" y2="12" />
  </svg>
);

export const LockIcon: React.FC<IconProps> = ({ size = 14, className }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
    <rect x="5" y="11" width="14" height="10" rx="2" />
    <path d="M8 11V7.5a4 4 0 0 1 8 0V11" />
  </svg>
);

export const CloseIcon: React.FC<IconProps> = ({ size = 20, className }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className={className} aria-hidden="true">
    <line x1="6" y1="6" x2="18" y2="18" />
    <line x1="18" y1="6" x2="6" y2="18" />
  </svg>
);

export const CheckIcon: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
    <polyline points="4.5 12.5 9.5 17.5 19.5 6.5" />
  </svg>
);

export const TrashIcon: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
    <path d="M4 7h16" />
    <path d="M10 4h4" />
    <path d="M6.5 7 7.5 19.5A1.5 1.5 0 0 0 9 21h6a1.5 1.5 0 0 0 1.5-1.5L17.5 7" />
  </svg>
);

export const SparkIcon: React.FC<IconProps> = ({ size = 17, className }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
    <path d="M12 3l1.9 5.6L19.5 10.5l-5.6 1.9L12 18l-1.9-5.6-5.6-1.9 5.6-1.9L12 3Z" />
  </svg>
);

export const ShieldIcon: React.FC<IconProps> = ({ size = 22, className }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
    <path d="M12 2.8 19.5 5.6v5.6c0 4.6-3.1 8.4-7.5 10-4.4-1.6-7.5-5.4-7.5-10V5.6L12 2.8Z" />
    <path d="M9 9.8 12 7.5l3 2.3V15H9V9.8Z" />
  </svg>
);

export const DoorIcon: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
    <path d="M3.5 21h17" />
    <path d="M6 21V4.5A1.5 1.5 0 0 1 7.5 3h9A1.5 1.5 0 0 1 18 4.5V21" />
    <line x1="14.5" y1="12" x2="14.5" y2="13.5" />
  </svg>
);

export const WifiIcon: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
    <path d="M2.5 9a14 14 0 0 1 19 0" />
    <path d="M5.8 12.6a9 9 0 0 1 12.4 0" />
    <path d="M9.2 16.1a4 4 0 0 1 5.6 0" />
    <circle cx="12" cy="19.5" r="0.9" fill="currentColor" />
  </svg>
);

export const TimerIcon: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
    <circle cx="12" cy="13.5" r="7.5" />
    <path d="M12 9.5v4l2.5 2" />
    <path d="M9.5 2.5h5" />
  </svg>
);

export const AlertIcon: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
    <path d="M10.3 4.2 2.8 17.5A2 2 0 0 0 4.5 20.5h15a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0Z" />
    <line x1="12" y1="9.5" x2="12" y2="13.5" />
    <circle cx="12" cy="16.8" r="0.9" fill="currentColor" />
  </svg>
);

export const GuestIcon: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
    <circle cx="12" cy="8" r="3.8" />
    <path d="M4.5 20.5a7.5 7.5 0 0 1 15 0" />
  </svg>
);

export const PhoneIcon: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
    <rect x="6.5" y="2.5" width="11" height="19" rx="2.2" />
    <line x1="10.5" y1="18.2" x2="13.5" y2="18.2" />
  </svg>
);

export const ResetIcon: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
    <path d="M4 12a8 8 0 1 0 2.4-5.7" />
    <polyline points="4 4 4 8.5 8.5 8.5" />
  </svg>
);

export const EquipmentSvg: React.FC<{ id: string; size?: number }> = ({ id, size = 24 }) => {
  switch (id) {
    case 'kuchenka':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="4" width="18" height="16" rx="2.5" />
          <circle cx="8.5" cy="9.5" r="2.2" />
          <circle cx="15.5" cy="9.5" r="2.2" />
          <circle cx="8.5" cy="15.5" r="1.6" />
          <circle cx="15.5" cy="15.5" r="1.6" />
        </svg>
      );
    case 'piekarnik':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3.5" y="3.5" width="17" height="17" rx="2.5" />
          <line x1="3.5" y1="8" x2="20.5" y2="8" />
          <circle cx="8" cy="5.8" r="0.8" fill="currentColor" />
          <circle cx="12" cy="5.8" r="0.8" fill="currentColor" />
          <circle cx="16" cy="5.8" r="0.8" fill="currentColor" />
          <rect x="6.5" y="10.5" width="11" height="7" rx="1.2" />
        </svg>
      );
    case 'mikrofala':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="2.5" y="5.5" width="19" height="13" rx="2" />
          <rect x="5" y="8" width="10.5" height="8" rx="1" />
          <line x1="18" y1="9" x2="18" y2="11" />
          <circle cx="18" cy="14.5" r="1" />
        </svg>
      );
    case 'airfryer':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6.5 4h11a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z" />
          <line x1="4.5" y1="12" x2="19.5" y2="12" />
          <path d="M9.5 15.5h5" />
          <circle cx="12" cy="8" r="1.5" />
        </svg>
      );
    case 'blender':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M7.5 4h9l-1.5 10h-6L7.5 4Z" />
          <path d="M16.5 6.5h2a1.5 1.5 0 0 1 0 3h-2" />
          <rect x="7" y="14" width="10" height="6" rx="1.5" />
          <circle cx="12" cy="17" r="1" fill="currentColor" />
        </svg>
      );
    case 'toster':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M5 10a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v7.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 17.5V10Z" />
          <line x1="9" y1="6" x2="9" y2="3.5" />
          <line x1="15" y1="6" x2="15" y2="3.5" />
          <line x1="19" y1="13" x2="21" y2="13" />
        </svg>
      );
    case 'ryzowar':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4.5 10h15v6.5A3.5 3.5 0 0 1 16 20H8a3.5 3.5 0 0 1-3.5-3.5V10Z" />
          <path d="M6 10a6 6 0 0 1 12 0" />
          <line x1="10" y1="4" x2="14" y2="4" />
          <circle cx="12" cy="15" r="1.3" />
        </svg>
      );
    case 'parowar':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="5" y="13" width="14" height="6.5" rx="1.5" />
          <rect x="6" y="7.5" width="12" height="5.5" rx="1.2" />
          <path d="M9.5 4.5c0-1 1-1 1-2" />
          <path d="M14.5 4.5c0-1 1-1 1-2" />
        </svg>
      );
    case 'grill':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3.5" y="6" width="17" height="11" rx="2" />
          <line x1="7" y1="9" x2="7" y2="14" />
          <line x1="10.3" y1="9" x2="10.3" y2="14" />
          <line x1="13.7" y1="9" x2="13.7" y2="14" />
          <line x1="17" y1="9" x2="17" y2="14" />
          <line x1="7" y1="19.5" x2="17" y2="19.5" />
        </svg>
      );
    default:
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="4" y="8" width="16" height="11" rx="2.5" />
          <path d="M7 8V6.5A2.5 2.5 0 0 1 9.5 4h5A2.5 2.5 0 0 1 17 6.5V8" />
          <line x1="8.5" y1="13.5" x2="15.5" y2="13.5" />
        </svg>
      );
  }
};
