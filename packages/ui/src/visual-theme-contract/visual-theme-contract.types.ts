import type { ComponentType } from 'react';
import type { SharedValue } from 'react-native-reanimated';

import type {
  VoiceVisualColorScheme,
  VoiceVisualPhase,
  VoiceVisualPlacement,
  VoiceVisualRendererProps,
  VoiceVisualTokens,
} from '../components/voice-visualizer/voice-visualizer.types';

export type {
  VoiceVisualColorScheme,
  VoiceVisualPhase,
  VoiceVisualPlacement,
  VoiceVisualRendererProps,
  VoiceVisualTokens,
};

export type VisualThemeId = 'default' | (string & {});

export type VisualColorScheme = VoiceVisualColorScheme;

export type VisualSurfaceBaseProps = Readonly<{
  colorScheme: VisualColorScheme;
  paused: boolean;
  reducedMotion: boolean;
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
