import { VoiceDictationOverlay } from './voice-dictation-overlay';
import {
  VoiceVisualizerBackdrop,
  VoiceVisualizerRoot,
  VoiceVisualizerStage,
} from './voice-visualizer-slots';

export const VoiceVisualizer = Object.assign(VoiceVisualizerRoot, {
  Backdrop: VoiceVisualizerBackdrop,
  Overlay: VoiceDictationOverlay,
  Stage: VoiceVisualizerStage,
});

export type {
  VoiceVisualColorScheme,
  VoiceVisualizerBackdropProps,
  VoiceVisualizerOverlayProps,
  VoiceVisualizerProps,
  VoiceVisualizerStageProps,
  VoiceVisualPhase,
  VoiceVisualPlacement,
  VoiceVisualRendererProps,
  VoiceVisualTokens,
} from './voice-visualizer.types';
