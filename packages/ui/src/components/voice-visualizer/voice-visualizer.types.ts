import type { ComponentType, PropsWithChildren } from 'react';
import type { SharedValue } from 'react-native-reanimated';

import type { VoiceVisualPhase, VoiceVisualRendererProps } from '../../visual-theme-contract';

export type VoiceVisualizerProps = PropsWithChildren<{
  /** Pauses shader/envelope frame updates (e.g. offscreen or sheet covered). */
  paused?: boolean;
  phase: VoiceVisualPhase;
  rawLevel: SharedValue<number>;
  /** Optional explicit renderer override; defaults to active VisualThemePack voice renderer or monochrome base. */
  renderer?: ComponentType<VoiceVisualRendererProps>;
}>;

export type VoiceVisualizerStageProps = {
  className?: string;
  height?: number;
  testID?: string;
};

export type VoiceVisualizerBackdropProps = {
  className?: string;
  height?: number;
  /** Optional portal/backdrop host (such as `Composer.Backdrop`) while retaining visualizer context. */
  host?: ComponentType<PropsWithChildren>;
  testID?: string;
};
