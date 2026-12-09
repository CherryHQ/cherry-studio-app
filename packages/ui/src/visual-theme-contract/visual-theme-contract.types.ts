import type { ComponentType } from 'react';
import type { SharedValue } from 'react-native-reanimated';

export type VisualThemeId = 'default' | (string & {});

export type VisualColorScheme = 'light' | 'dark';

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

export type VisualSurfaceBaseProps = Readonly<{
  colorScheme: VisualColorScheme;
  paused: boolean;
  reducedMotion: boolean;
}>;

export type VoiceVisualRendererProps = VisualSurfaceBaseProps &
  Readonly<{
    audioLevel: SharedValue<number>;
    audioPeak: SharedValue<number>;
    height: number;
    phase: VoiceVisualPhase;
    phaseCode: SharedValue<number>;
    placement: VoiceVisualPlacement;
    presence: SharedValue<number>;
    rawLevel: SharedValue<number>;
    time: SharedValue<number>;
    tokens: VoiceVisualTokens;
    width: number;
  }>;

export type ComposerVisualDecorationProps = VisualSurfaceBaseProps &
  Readonly<{
    activeProgress: SharedValue<number>;
    cornerRadius: number;
    expansionProgress?: SharedValue<number>;
    streaming: boolean;
  }>;

export type ApprovalVisualDecorationProps = VisualSurfaceBaseProps &
  Readonly<{
    attentionVariant: 'approval' | 'question' | 'collapsed';
    isSubmitting: boolean;
    topCornerRadius: number;
  }>;

export type ThinkingVisualDecorationProps = VisualSurfaceBaseProps &
  Readonly<{
    mode: 'pending' | 'reasoning';
  }>;

/** Pluggable visual pack contract. Default `'default'` omits all overrides (zero-overhead passthrough). */
export type VisualThemePack = Readonly<{
  id: VisualThemeId;
  surfaces: Readonly<{
    approval?: ComponentType<ApprovalVisualDecorationProps>;
    composer?: ComponentType<ComposerVisualDecorationProps>;
    thinking?: ComponentType<ThinkingVisualDecorationProps>;
    voice?: ComponentType<VoiceVisualRendererProps>;
  }>;
}>;
