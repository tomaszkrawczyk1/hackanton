import type React from 'react';
import type { GuardDemo } from '../guardDemo';
import type { AppState } from '../types';

export interface VariantGuestProps {
  onBack?: () => void;
}

export interface VariantGuardProps {
  state: AppState;
  demo: GuardDemo;
  onRefresh: () => Promise<void>;
  onToast: (msg: string, tone?: 'info' | 'error') => void;
  onDismiss: () => Promise<void>;
}

export interface VariantChatProps {
  active: boolean;
  onRefresh: () => Promise<void>;
  onToast: (msg: string, tone?: 'info' | 'error') => void;
}

export interface VariantHomeProps {
  state: AppState;
  onRefresh: () => Promise<void>;
  onToast: (msg: string, tone?: 'info' | 'error') => void;
}

export interface WebVariantDefinition {
  id: string;
  name: string;
  description: string;
  dark?: boolean;
  cssVars?: Record<string, string>;
  rootClassName?: string;
  DomofonGuestView?: React.ComponentType<VariantGuestProps>;
  GuardView?: React.ComponentType<VariantGuardProps>;
  ChatView?: React.ComponentType<VariantChatProps>;
  HomeView?: React.ComponentType<VariantHomeProps>;
}
