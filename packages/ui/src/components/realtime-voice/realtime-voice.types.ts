import type { ReactNode } from 'react';
import type { SharedValue } from 'react-native-reanimated';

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
  captions: string;
  captionsOn: string;
  captionsOff: string;
  mute: string;
  muted: string;
  unmute: string;
  speaker: string;
  earpiece: string;
  end: string;
  endShort: string;
  interrupt: string;
  close: string;
  retry: string;
};

export type RealtimeVoiceCallOverlayProps = {
  agentName: string;
  /** Centered Agent avatar rendered inside the serene central stage. */
  avatar?: ReactNode;
  phase: RealtimeVoiceCallPhase;
  phaseLabel: string;
  rawLevel: SharedValue<number>;
  muted: boolean;
  route: RealtimeVoiceAudioRoute;
  ready: boolean;
  captionsEnabled: boolean;
  /** Connected duration label (`MM:SS`), omitted before the call connects. */
  durationLabel?: string;
  /** Isolated leaf node for live streaming captions so updates never re-render the edge shader. */
  subtitle?: ReactNode;
  /** Optional status banner when the background Agent has delegated work. */
  work?: RealtimeVoiceWorkBanner;
  /** Shown in place of active controls when the call closed with an error. */
  errorMessage?: string;
  labels: RealtimeVoiceCallOverlayLabels;
  onMinimize: () => void;
  onToggleCaptions: () => void;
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
