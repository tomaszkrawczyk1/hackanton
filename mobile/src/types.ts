export interface Me {
  id: number;
  name: string;
  color: string;
  diet: string;
  allergens: string[];
}

export interface HouseholdUser {
  id: number;
  name: string;
  color: string;
  status: 'home' | 'away';
  until: number; // unix seconds, 0 if unknown
  manual: boolean;
}

export interface CalendarEvent {
  id: number;
  user_id: number;
  title: string;
  start: number; // unix seconds
  end: number; // unix seconds
  source: 'manual' | 'chat' | 'ics';
  status?: 'home' | 'away';
}

export interface Notif {
  id: number;
  title: string;
  body: string;
  created: number;
  read: number;
}

export interface AppState {
  me: Me;
  today: string; // YYYY-MM-DD
  users: HouseholdUser[];
  events: CalendarEvent[];
  notifs: Notif[];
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
  created: number;
  ended: number;
  transcript: DomofonTranscriptEntry[];
  outcome: string;
  opened: number;
}

export interface DomofonRequest {
  id: number;
  visit_id: number;
  kind: 'question' | 'call' | 'open';
  member_id: number | null;
  text: string;
  decision: string;
  answer: string;
  created: number;
}

export type DomofonExpectedAction = 'open' | 'leave_package' | 'message';

export interface DomofonExpected {
  id: number;
  user_id: number;
  name: string;
  purpose: string;
  start: number;
  end: number;
  action: DomofonExpectedAction;
  instructions: string;
}

export interface DomofonSchedule {
  id: number;
  user_id: number;
  weekday: number; // 1..7 (1 = Poniedziałek)
  start: string; // HH:MM
  end: string; // HH:MM
  title: string;
  status: 'home' | 'away';
}

export interface DomofonState {
  visits: DomofonVisit[];
  requests: DomofonRequest[];
  expected_visitors: DomofonExpected[];
  fixed_schedules: DomofonSchedule[];
}

export type ChatAction =
  | { type: 'event'; title: string; start: string; end: string; status?: 'home' | 'away' }
  | { type: 'cancel'; id: number; title: string }
  | { type: 'shopping'; name: string }
  | {
      type: 'expected';
      name: string;
      purpose: string;
      start: string;
      end: string;
      action: DomofonExpectedAction;
      instructions: string;
    }
  | {
      type: 'schedule';
      weekday: number;
      start: string;
      end: string;
      title: string;
      status: 'home' | 'away';
    }
  | { type: 'domofon_reply'; id: number; text: string };

export interface ChatMessage {
  id: string;
  serverId?: number;
  eventId?: number;
  role: 'user' | 'assistant';
  content: string;
  actions?: ChatAction[];
  appliedActions?: Record<number, 'done' | 'error'>;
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
  opened_at: number; // unix seconds
  deadline: number; // unix seconds
  reason: string;
  has_clip: boolean;
}

export interface GuardCameraRoi {
  x: number; // 0..1
  y: number; // 0..1
  width: number; // 0..1
  height: number; // 0..1
}

export interface GuardCameraConfig {
  roi: GuardCameraRoi;
  enabled: boolean;
}
