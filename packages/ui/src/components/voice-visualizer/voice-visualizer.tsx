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
