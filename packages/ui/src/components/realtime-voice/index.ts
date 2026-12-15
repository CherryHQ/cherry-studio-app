import { RealtimeVoiceCallOverlay } from './realtime-voice-call-overlay';
import { RealtimeVoiceFloatingPill } from './realtime-voice-floating-pill';
import { RealtimeVoiceTranscriptCard } from './realtime-voice-transcript-card';

export const RealtimeVoice = {
  CallOverlay: RealtimeVoiceCallOverlay,
  FloatingPill: RealtimeVoiceFloatingPill,
  TranscriptCard: RealtimeVoiceTranscriptCard,
};

export type {
  RealtimeVoiceAudioRoute,
  RealtimeVoiceCallOverlayLabels,
  RealtimeVoiceCallOverlayProps,
  RealtimeVoiceCallPhase,
  RealtimeVoiceFloatingPillProps,
  RealtimeVoiceTranscriptCardProps,
  RealtimeVoiceTranscriptTurn,
  RealtimeVoiceWorkBanner,
} from './realtime-voice.types';
