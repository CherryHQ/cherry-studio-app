import type { ReactNode } from 'react';
import type { SharedValue } from 'react-native-reanimated';

import type { VoiceVisualPhase } from '../voice-visualizer';

export type RealtimeVoiceCallPhase =
  | 'connecting'
  | 'reconnecting'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'interrupted'
  | 'ending'
  | 'closed';

export type RealtimeVoiceAudioRoute = 'earpiece' | 'speaker';

export type RealtimeVoiceWorkBanner = {
  label: string;
  running: boolean;
  onInspect: () => void;
  onStop?: () => void;
  stopLabel?: string;
};

export type RealtimeVoiceCallOverlayLabels = {
  minimize: string;
  settings: string;
  mute: string;
  unmute: string;
  speaker: string;
  earpiece: string;
  end: string;
  interrupt: string;
  close: string;
  retry: string;
};

export type RealtimeVoiceCallOverlayProps = {
  agentName: string;
  modelName?: string;
  phase: RealtimeVoiceCallPhase;
  phaseLabel: string;
  visualPhase: VoiceVisualPhase;
  rawLevel: SharedValue<number>;
  muted: boolean;
  route: RealtimeVoiceAudioRoute;
  ready: boolean;
  /** Connected duration label (`MM:SS`), omitted before the call connects. */
  durationLabel?: string;
  /** Isolated leaf node for live streaming captions so updates never re-render the visualizer. */
  subtitle?: ReactNode;
  /** Optional status banner when the background Agent has delegated work. */
  work?: RealtimeVoiceWorkBanner;
  /** Shown in place of active controls when the call closed with an error. */
  errorMessage?: string;
  labels: RealtimeVoiceCallOverlayLabels;
  onMinimize: () => void;
  onOpenSettings?: () => void;
  onToggleMute: () => void;
  onToggleRoute: () => void;
  onInterrupt?: () => void;
  onEnd: () => void;
  onDismiss?: () => void;
  onRetry?: () => void;
};

export type RealtimeVoiceFloatingPillProps = {
  title: string;
  statusLine: string;
  phase: Exclude<RealtimeVoiceCallPhase, 'closed'>;
  muted: boolean;
  ready: boolean;
  labels: {
    expand: string;
    mute: string;
    unmute: string;
    end: string;
  };
  onExpand: () => void;
  onToggleMute: () => void;
  onEnd: () => void;
};

export type RealtimeVoiceTranscriptTurn = {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  interrupted?: boolean;
};

export type RealtimeVoiceTranscriptCardProps = {
  title: string;
  metadata?: string;
  preview: string;
  turns: readonly RealtimeVoiceTranscriptTurn[];
  labels: {
    open: string;
    sheetTitle: string;
    userSpeaker: string;
    assistantSpeaker: string;
    interrupted: string;
    copy: string;
    copied: string;
  };
  onCopy?: (text: string) => void;
};
