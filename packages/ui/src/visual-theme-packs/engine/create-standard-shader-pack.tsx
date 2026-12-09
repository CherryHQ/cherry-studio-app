import { useState } from 'react';
import { Platform, View } from 'react-native';
import {
  ReduceMotion,
  useAnimatedReaction,
  useDerivedValue,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { duration, easing } from '../../motion';
import type {
  ApprovalVisualDecorationProps,
  ComposerVisualDecorationProps,
  ThinkingVisualDecorationProps,
  VisualColorScheme,
  VisualThemeId,
  VisualThemePack,
  VoiceVisualRendererProps,
} from '../../visual-theme-contract';
import { ReanimatedThinkingOrb, type ThinkingOrbPalette } from './reanimated-thinking-orb';
import {
  areVisualThemeShadersCached,
  getCompiledShader,
  prewarmVisualThemeShaders,
} from './shader-cache';
import { useShaderClock } from './use-shader-clock';
import {
  type ShaderResolutionScale,
  useShaderSurfaceSize,
  VisualShaderSurface,
  type VisualShaderUniformRecord,
} from './visual-shader-surface';

const COMPOSER_BLEED = 18;
const APPROVAL_BLEED = 16;

export type ShaderSlotKind = 'approval' | 'composer' | 'voice';

type StandardShaderPackConfig = Readonly<{
  getExtraUniforms?: (
    slot: ShaderSlotKind,
    colorScheme: VisualColorScheme,
  ) => VisualShaderUniformRecord;
  id: VisualThemeId;
  resolutionScale?: ShaderResolutionScale;
  shaderIds: Readonly<{
    approval: string;
    composer: string;
    voice: string;
  }>;
  shaders: Readonly<{
    approval: string;
    composer: string;
    voice: string;
  }>;
  testIdPrefix: string;
  thinkingPalette: Record<VisualColorScheme, ThinkingOrbPalette>;
}>;

/**
 * Builds a complete 4-slot GPU VisualThemePack (3 half-res GPU SkSL slots + pure-Reanimated
 * thinking orb) with shared idle-sleep, UI-thread onSize tracking, and cache/prewarm guarantees.
 */
export function createStandardShaderPack({
  getExtraUniforms,
  id,
  resolutionScale = 0.5,
  shaderIds,
  shaders,
  testIdPrefix,
  thinkingPalette,
}: StandardShaderPackConfig) {
  const shaderEntries: readonly (readonly [string, string])[] = [
    [shaderIds.composer, shaders.composer],
    [shaderIds.voice, shaders.voice],
    [shaderIds.approval, shaders.approval],
  ];
  const shaderIdList = shaderEntries.map(([shaderId]) => shaderId);

  function areShadersCached(): boolean {
    return areVisualThemeShadersCached(shaderIdList);
  }

  function prewarm(onComplete?: () => void): () => void {
    return prewarmVisualThemeShaders(shaderEntries, onComplete);
  }

  function ComposerDecoration({
    activeProgress,
    colorScheme,
    cornerRadius,
    paused,
    reducedMotion,
    streaming,
  }: ComposerVisualDecorationProps) {
    const effect = getCompiledShader(shaderIds.composer, shaders.composer);
    const [isGlowing, setIsGlowing] = useState(streaming);
    const time = useShaderClock({ active: isGlowing, paused, reducedMotion, tier: 'ambient' });
    const surface = useShaderSurfaceSize({ resolutionScale });
    const cornerCurve = Platform.OS === 'ios' ? 1 : 0;
    const extraUniforms = getExtraUniforms?.('composer', colorScheme);
    // Motion: transition composer shader between focused idle glow and active streaming cadence;
    // retargets continuously on the UI thread and snaps immediately under Reduce Motion.
    const streamingProgress = useDerivedValue<number>(() => {
      const next = streaming ? 1 : 0;
      if (reducedMotion) return next;
      return withTiming(next, {
        duration: duration.slow,
        easing: easing.settle,
        reduceMotion: ReduceMotion.Never,
      });
    });

    useAnimatedReaction(
      () => activeProgress.get() > 0.002 || streamingProgress.get() > 0.002,
      (visible, previous) => {
        if (visible !== previous) {
          scheduleOnRN(setIsGlowing, visible);
        }
      },
    );

    const uniforms = useDerivedValue<VisualShaderUniformRecord>(() => {
      'worklet';
      const currentSize = surface.size.get();
      const width = currentSize.width * surface.logicalScale;
      const height = currentSize.height * surface.logicalScale;
      return {
        ...extraUniforms,
        uActive: activeProgress.get(),
        uBleed: COMPOSER_BLEED,
        uColorScheme: colorScheme === 'dark' ? 1 : 0,
        uCornerCurve: cornerCurve,
        uCornerRadius: cornerRadius,
        uOpacity: width > 0 && height > 0 ? 1 : 0,
        uResolution: [width, height],
        uStreaming: streamingProgress.get(),
        uTime: time.get(),
      };
    });

    return (
      <VisualShaderSurface
        effect={effect}
        surface={surface}
        testID={`${testIdPrefix}-composer-shader`}
        uniforms={uniforms}
      />
    );
  }

  function VoiceRenderer({
    audioLevel,
    audioPeak,
    colorScheme,
    height,
    phaseCode,
    placement,
    presence,
    time,
  }: VoiceVisualRendererProps) {
    const effect = getCompiledShader(shaderIds.voice, shaders.voice);
    const voiceScale: ShaderResolutionScale = placement === 'backdrop' ? 0.5 : resolutionScale;
    const placementCode = placement === 'backdrop' ? 1 : 0;
    const surface = useShaderSurfaceSize({ resolutionScale: voiceScale });
    const extraUniforms = getExtraUniforms?.('voice', colorScheme);

    const uniforms = useDerivedValue<VisualShaderUniformRecord>(() => {
      'worklet';
      const currentSize = surface.size.get();
      const width = currentSize.width * surface.logicalScale;
      const measuredHeight = currentSize.height * surface.logicalScale;
      return {
        ...extraUniforms,
        uAudioLevel: audioLevel.get(),
        uAudioPeak: audioPeak.get(),
        uColorScheme: colorScheme === 'dark' ? 1 : 0,
        uPhaseCode: phaseCode.get(),
        uPlacement: placementCode,
        uPresence: presence.get(),
        uResolution: [width, measuredHeight],
        uTime: time.get(),
      };
    });

    if (placement === 'backdrop') {
      return (
        <VisualShaderSurface
          effect={effect}
          surface={surface}
          testID={`${testIdPrefix}-voice-backdrop-shader`}
          uniforms={uniforms}
        />
      );
    }

    return (
      <View className="w-full" pointerEvents="none" style={{ height }}>
        <VisualShaderSurface
          effect={effect}
          surface={surface}
          testID={`${testIdPrefix}-voice-stage-shader`}
          uniforms={uniforms}
        />
      </View>
    );
  }

  function ApprovalDecoration({
    attentionVariant,
    colorScheme,
    isSubmitting,
    paused,
    reducedMotion,
    topCornerRadius,
  }: ApprovalVisualDecorationProps) {
    const effect = getCompiledShader(shaderIds.approval, shaders.approval);
    const time = useShaderClock({ active: isSubmitting, paused, reducedMotion, tier: 'ambient' });
    const variantCode =
      attentionVariant === 'collapsed' ? 2 : attentionVariant === 'question' ? 1 : 0;
    const bleed = attentionVariant === 'collapsed' ? 10 : APPROVAL_BLEED;
    const cornerCurve = Platform.OS === 'ios' ? 1 : 0;
    const surface = useShaderSurfaceSize({ resolutionScale });
    const extraUniforms = getExtraUniforms?.('approval', colorScheme);

    const uniforms = useDerivedValue<VisualShaderUniformRecord>(() => {
      'worklet';
      const currentSize = surface.size.get();
      const width = currentSize.width * surface.logicalScale;
      const height = currentSize.height * surface.logicalScale;
      return {
        ...extraUniforms,
        uBleed: bleed,
        uColorScheme: colorScheme === 'dark' ? 1 : 0,
        uCornerCurve: cornerCurve,
        uResolution: [width, height],
        uSubmitting: isSubmitting ? 1 : 0,
        uTime: time.get(),
        uTopRadius: topCornerRadius,
        uVariant: variantCode,
      };
    });

    return (
      <VisualShaderSurface
        effect={effect}
        surface={surface}
        testID={`${testIdPrefix}-approval-shader`}
        uniforms={uniforms}
      />
    );
  }

  function ThinkingDecoration({
    colorScheme,
    mode,
    paused,
    reducedMotion,
  }: ThinkingVisualDecorationProps) {
    return (
      <ReanimatedThinkingOrb
        mode={mode}
        palette={thinkingPalette[colorScheme]}
        paused={paused}
        reducedMotion={reducedMotion}
        testID={`${testIdPrefix}-thinking-orb`}
      />
    );
  }

  const pack: VisualThemePack = {
    id,
    surfaces: {
      approval: ApprovalDecoration,
      composer: ComposerDecoration,
      thinking: ThinkingDecoration,
      voice: VoiceRenderer,
    },
  };

  return { areShadersCached, pack, prewarm };
}
