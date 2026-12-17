import { RealtimeVoiceCallOverlay } from './realtime-voice-call-overlay';
import { RealtimeVoiceFloatingPill } from './realtime-voice-floating-pill';

export const RealtimeVoice = {
  CallOverlay: RealtimeVoiceCallOverlay,
  FloatingPill: RealtimeVoiceFloatingPill,
};

export type {
  RealtimeVoiceAudioRoute,
  RealtimeVoiceCallOverlayLabels,
  RealtimeVoiceCallOverlayProps,
  RealtimeVoiceCallPhase,
  RealtimeVoiceFloatingPillProps,
  RealtimeVoiceWorkBanner,
} from './realtime-voice.types';
