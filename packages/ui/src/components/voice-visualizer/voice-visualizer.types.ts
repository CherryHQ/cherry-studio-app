import type { ComponentType, PropsWithChildren, ReactNode } from 'react';
import type { SharedValue } from 'react-native-reanimated';

export type VoiceVisualColorScheme = 'light' | 'dark';

export type VoiceVisualPhase = 'idle' | 'starting' | 'listening' | 'finishing';

export type VoiceVisualPlacement = 'stage' | 'backdrop';

export type VoiceVisualTokens = Readonly<{
  background?: string;
  border?: string;
  destructive?: string;
  foreground?: string;
  mutedForeground?: string;
  surface?: string;
}>;

export type VoiceVisualRendererProps = Readonly<{
  audioLevel: SharedValue<number>;
  audioPeak: SharedValue<number>;
  colorScheme: VoiceVisualColorScheme;
  height: number;
  paused: boolean;
  phase: VoiceVisualPhase;
  phaseCode: SharedValue<number>;
  placement: VoiceVisualPlacement;
  presence: SharedValue<number>;
  rawLevel: SharedValue<number>;
  reducedMotion: boolean;
  time: SharedValue<number>;
  tokens: VoiceVisualTokens;
  width: number;
}>;

export type VoiceVisualizerProps = PropsWithChildren<{
  /** Pauses shader/envelope frame updates (e.g. offscreen or sheet covered). */
  paused?: boolean;
  phase: VoiceVisualPhase;
  rawLevel: SharedValue<number>;
  /** Optional explicit renderer override; defaults to the monochrome base renderer. */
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

export type VoiceVisualizerOverlayProps = {
  cancelLabel: string;
  finishLabel: string;
  onCancel: () => void;
  onFinish: () => void;
  onShow?: () => void;
  phase: Exclude<VoiceVisualPhase, 'idle'>;
  rawLevel: SharedValue<number>;
  status?: ReactNode;
  transcript?: ReactNode;
};
