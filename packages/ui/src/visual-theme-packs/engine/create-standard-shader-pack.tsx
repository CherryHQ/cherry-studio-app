import { useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { useAnimatedReaction, useDerivedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import type {
  ApprovalVisualDecorationProps,
  ComposerVisualDecorationProps,
  ThinkingVisualDecorationProps,
  VisualColorScheme,
  VisualThemeId,
  VisualThemePack,
  VoiceVisualRendererProps,
} from '../../visual-theme-contract';
import {
  areVisualThemeShadersCached,
  getCompiledShader,
  prewarmVisualThemeShaders,
} from './shader-cache';
import { useShaderClock } from './use-shader-clock';
import {
  type ShaderRenderSize,
  useShaderSurfaceSize,
  VisualShaderSurface,
  type VisualShaderUniformRecord,
} from './visual-shader-surface';

const COMPOSER_BLEED = 18;
const APPROVAL_BLEED = 16;
const THINKING_ORB_SIZE: ShaderRenderSize = { height: 22, width: 22 };

export type ShaderSlotKind = 'approval' | 'composer' | 'thinking' | 'voice';

type StandardShaderPackConfig = Readonly<{
  getExtraUniforms?: (
    slot: ShaderSlotKind,
    colorScheme: VisualColorScheme,
  ) => VisualShaderUniformRecord;
  id: VisualThemeId;
  shaderIds: Readonly<{
    approval: string;
    composer: string;
    thinking: string;
    voice: string;
  }>;
  shaders: Readonly<{
    approval: string;
    composer: string;
    thinking: string;
    voice: string;
  }>;
  testIdPrefix: string;
}>;

/**
 * Builds a complete 4-slot GPU VisualThemePack with shared idle-sleep, resize-freeze, half-res
 * Android backdrop scaling, and cache/prewarm lifecycle guarantees.
 */
export function createStandardShaderPack({
  getExtraUniforms,
  id,
  shaderIds,
  shaders,
  testIdPrefix,
}: StandardShaderPackConfig) {
  const shaderEntries: readonly (readonly [string, string])[] = [
    [shaderIds.composer, shaders.composer],
    [shaderIds.voice, shaders.voice],
    [shaderIds.approval, shaders.approval],
    [shaderIds.thinking, shaders.thinking],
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
    const surface = useShaderSurfaceSize({ freezeSize: paused });
    const { height: canvasHeight, width: canvasWidth } = surface.canvasSize;
    const cornerCurve = Platform.OS === 'ios' ? 1 : 0;
    const extraUniforms = getExtraUniforms?.('composer', colorScheme);
    const streamingProgress = useDerivedValue<number>(() =>
      withTiming(streaming ? 1 : 0, { duration: 320 }),
    );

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
      return {
        ...extraUniforms,
        uActive: activeProgress.get(),
        uBleed: COMPOSER_BLEED,
        uColorScheme: colorScheme === 'dark' ? 1 : 0,
        uCornerCurve: cornerCurve,
        uCornerRadius: cornerRadius,
        uOpacity: 1,
        uResolution: [canvasWidth, canvasHeight],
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
    const resolutionScale = placement === 'backdrop' && Platform.OS === 'android' ? 0.5 : 1;
    const placementCode = placement === 'backdrop' ? 1 : 0;
    const surface = useShaderSurfaceSize({ resolutionScale });
    const { height: canvasHeight, width: canvasWidth } = surface.canvasSize;
    const extraUniforms = getExtraUniforms?.('voice', colorScheme);

    const uniforms = useDerivedValue<VisualShaderUniformRecord>(() => {
      'worklet';
      return {
        ...extraUniforms,
        uAudioLevel: audioLevel.get(),
        uAudioPeak: audioPeak.get(),
        uColorScheme: colorScheme === 'dark' ? 1 : 0,
        uPhaseCode: phaseCode.get(),
        uPlacement: placementCode,
        uPresence: presence.get(),
        uResolution: [canvasWidth, canvasHeight],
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
    const surface = useShaderSurfaceSize();
    const { height: canvasHeight, width: canvasWidth } = surface.canvasSize;
    const extraUniforms = getExtraUniforms?.('approval', colorScheme);

    const uniforms = useDerivedValue<VisualShaderUniformRecord>(() => {
      'worklet';
      return {
        ...extraUniforms,
        uBleed: bleed,
        uColorScheme: colorScheme === 'dark' ? 1 : 0,
        uCornerCurve: cornerCurve,
        uResolution: [canvasWidth, canvasHeight],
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
    const effect = getCompiledShader(shaderIds.thinking, shaders.thinking);
    const time = useShaderClock({ paused, reducedMotion, tier: 'ambient' });
    const modeCode = mode === 'reasoning' ? 1 : 0;
    const surface = useShaderSurfaceSize({ fixedSize: THINKING_ORB_SIZE });
    const { height: canvasHeight, width: canvasWidth } = surface.canvasSize;
    const extraUniforms = getExtraUniforms?.('thinking', colorScheme);

    const uniforms = useDerivedValue<VisualShaderUniformRecord>(() => {
      'worklet';
      return {
        ...extraUniforms,
        uColorScheme: colorScheme === 'dark' ? 1 : 0,
        uMode: modeCode,
        uResolution: [canvasWidth, canvasHeight],
        uTime: time.get(),
      };
    });

    return (
      <View style={styles.thinkingBox}>
        <VisualShaderSurface
          effect={effect}
          surface={surface}
          testID={`${testIdPrefix}-thinking-shader`}
          uniforms={uniforms}
        />
      </View>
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

const styles = StyleSheet.create({
  thinkingBox: {
    height: THINKING_ORB_SIZE.height,
    width: THINKING_ORB_SIZE.width,
  },
});
