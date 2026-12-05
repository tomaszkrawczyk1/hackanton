export interface Me {
  id: number;
  name: string;
  color: string;
  ics_url: string;
  ics_error: string;
  ics_at: number;
  feed: string;
}

export interface HouseholdUser {
  id: number;
  name: string;
  color: string;
  demo: number;
  status: 'home' | 'away';
  until: number;
  manual: boolean;
  wifi: boolean; // trusted phone connected to the guard's Wi-Fi
}

export interface CalendarEvent {
  id: number;
  user_id: number;
  title: string;
  start: number; // unix seconds
  end: number; // unix seconds
  source: 'manual' | 'chat' | 'ics';
}

export interface Notif {
  id: number;
  title: string;
  body: string;
  created: number; // unix seconds
  read: number; // 0 | 1
}

export interface AppState {
  me: Me;
  invite: string;
  vapid: string;
  today: string; // YYYY-MM-DD
  users: HouseholdUser[];
  events: CalendarEvent[];
  notifs: Notif[];
  guard: Guard;
}

export interface GuardDevice {
  id: number;
  name: string; // telefon domownika: "Telefon: <imię>"
  trusted: number; // 0 | 1
  connected: number; // 0 | 1
  user_id: number | null; // właściciel telefonu; null = urządzenie gościa
}

export type GuardLogKind =
  | 'door'
  | 'countdown'
  | 'wifi'
  | 'ok'
  | 'guest'
  | 'alarm'
  | 'dismiss'
  | 'device'
  | 'reset';

export interface GuardLogEntry {
  id: number;
  kind: GuardLogKind;
  text: string;
  created: number; // unix seconds
  device_id: number | null;
  user_id: number | null;
}

export interface Guard {
  status: 'idle' | 'counting' | 'alarm';
  deadline: number; // unix seconds, 0 = brak odliczania
  delay: number; // seconds, 10-60
  devices: GuardDevice[];
  log: GuardLogEntry[]; // newest first, max 30
}

export type ChatAction =
  | { type: 'event'; title: string; start: string; end: string }
  | { type: 'cancel'; id: number; title: string };

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  actions?: ChatAction[];
  appliedActions?: Record<number, 'done' | 'error'>;
}

export type DomofonTranscriptRole = 'visitor' | 'assistant' | 'member' | 'system';

export interface DomofonTranscriptEntry {
  role: DomofonTranscriptRole;
  text: string;
  at: number; // unix seconds
}

export interface DomofonVisit {
  id: number;
  mode: 'live' | 'text';
  name: string;
  purpose: string;
  created: number; // unix seconds
  ended: number; // unix seconds, 0 if active
  transcript: DomofonTranscriptEntry[];
  outcome: string;
  opened: number; // unix seconds, 0 if not opened
}

export interface ChatHistoryMessage {
  id: number;
  event_id?: number;
  role: 'user' | 'assistant';
  content: string;
  created: number;
  actions?: ChatAction[];
}

export interface GuardIncident {
  id: number;
  status: 'warning' | 'alarm' | 'cleared' | 'verify' | string;
  opened_at: number;
  deadline: number;
  reason: string;
  has_clip: boolean;
}

export interface GuardCameraRoi {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface GuardCameraConfig {
  roi: GuardCameraRoi;
  enabled: boolean;
}

export type TabId = 'home' | 'calendar' | 'guard' | 'chat';
