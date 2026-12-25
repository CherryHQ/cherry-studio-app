import { Canvas, Rect, Shader } from '@shopify/react-native-skia';
import { useEffect, useState } from 'react';
import { type LayoutChangeEvent, StyleSheet, View } from 'react-native';
import {
  type SharedValue,
  useDerivedValue,
  useFrameCallback,
  useSharedValue,
} from 'react-native-reanimated';
import { useUniwind } from 'uniwind';

import { useAmbientMotion } from '../../../motion-preferences';
import { getRealtimeVoiceEdgeGlowEffect } from '../realtime-voice-edge-glow-effect';
import type { RealtimeVoiceCallPhase } from '../realtime-voice.types';

const STATIC_TIME_OFFSET = 8.4;
const CLOCK_WRAP_SECONDS = 3600;

function phaseTargets(phase: RealtimeVoiceCallPhase) {
  switch (phase) {
    case 'connecting':
    case 'reconnecting':
      return { connecting: 1, thinking: 0, speaking: 0 };
    case 'thinking':
    case 'ending':
      return { connecting: 0, thinking: 1, speaking: 0 };
    case 'speaking':
      return { connecting: 0, thinking: 0, speaking: 1 };
    case 'listening':
    case 'interrupted':
    case 'closed':
      return { connecting: 0, thinking: 0, speaking: 0 };
  }
}

/**
 * Full-screen cool glacier-blue & mint-aqua screen-edge breathing aura for Realtime Voice calls.
 * Purpose: express connection, listening, thinking, speaking, and muted states along the phone perimeter
 * while keeping the center serene for the Agent avatar and live captions.
 * Trigger & owner: `RealtimeVoiceCallOverlay` passes `phase`, `muted`, and UI-thread `rawLevel`.
 * Interruption: phase weights and audio envelope interpolate exponentially each frame without jumps.
 * Reduced-motion result: frame clock pauses and renders a calm static perimeter frost frame.
 */
export function RealtimeVoiceEdgeGlow({
  muted,
  phase,
  rawLevel,
  testID = 'realtime-voice-stage',
}: {
  muted: boolean;
  phase: RealtimeVoiceCallPhase;
  rawLevel: SharedValue<number>;
  testID?: string;
}) {
  const { theme } = useUniwind();
  const isDark = theme === 'dark' ? 1 : 0;
  const shouldAnimate = useAmbientMotion(phase !== 'closed');
  const effect = getRealtimeVoiceEdgeGlowEffect();
  const [bounds, setBounds] = useState({ width: 0, height: 0 });

  const handleLayout = (event: LayoutChangeEvent) => {
    const width = Math.round(event.nativeEvent.layout.width);
    const height = Math.round(event.nativeEvent.layout.height);
    setBounds((prev) =>
      prev.width === width && prev.height === height ? prev : { width, height },
    );
  };

  const targets = phaseTargets(phase);
  const targetConnecting = useSharedValue(targets.connecting);
  const targetThinking = useSharedValue(targets.thinking);
  const targetSpeaking = useSharedValue(targets.speaking);
  const targetMuted = useSharedValue(muted ? 1 : 0);

  const time = useSharedValue(STATIC_TIME_OFFSET);
  const smoothedLevel = useSharedValue(0);
  const connecting = useSharedValue(targets.connecting);
  const thinking = useSharedValue(targets.thinking);
  const speaking = useSharedValue(targets.speaking);
  const mutedWeight = useSharedValue(muted ? 1 : 0);

  useEffect(() => {
    const next = phaseTargets(phase);
    const nextMuted = muted ? 1 : 0;
    targetConnecting.set(next.connecting);
    targetThinking.set(next.thinking);
    targetSpeaking.set(next.speaking);
    targetMuted.set(nextMuted);

    if (!shouldAnimate) {
      connecting.set(next.connecting);
      thinking.set(next.thinking);
      speaking.set(next.speaking);
      mutedWeight.set(nextMuted);
      smoothedLevel.set(0);
    }
  }, [
    connecting,
    muted,
    mutedWeight,
    phase,
    shouldAnimate,
    smoothedLevel,
    speaking,
    targetConnecting,
    targetMuted,
    targetSpeaking,
    targetThinking,
    thinking,
  ]);

  const frame = useFrameCallback((info) => {
    'worklet';
    const dt = Math.min(Math.max((info.timeSincePreviousFrame ?? 16) / 1000, 0), 0.064);
    time.set((time.get() + dt) % CLOCK_WRAP_SECONDS);

    const raw = Math.min(Math.max(rawLevel.get(), 0), 1);
    const currentLevel = smoothedLevel.get();
    const levelRate = raw > currentLevel ? 14 : 5.2;
    const levelBlend = 1 - Math.exp(-dt * levelRate);
    smoothedLevel.set(currentLevel + (raw - currentLevel) * levelBlend);

    const phaseBlend = 1 - Math.exp(-dt * 7.5);
    connecting.set(connecting.get() + (targetConnecting.get() - connecting.get()) * phaseBlend);
    thinking.set(thinking.get() + (targetThinking.get() - thinking.get()) * phaseBlend);
    speaking.set(speaking.get() + (targetSpeaking.get() - speaking.get()) * phaseBlend);
    mutedWeight.set(mutedWeight.get() + (targetMuted.get() - mutedWeight.get()) * phaseBlend);
  }, false);

  useEffect(() => {
    frame.setActive(shouldAnimate && Boolean(effect) && bounds.width > 0 && bounds.height > 0);
    return () => {
      frame.setActive(false);
    };
  }, [bounds.height, bounds.width, effect, frame, shouldAnimate]);

  const uniforms = useDerivedValue(() => ({
    uResolution: [bounds.width, bounds.height],
    uTime: time.get(),
    uLevel: smoothedLevel.get(),
    uConnecting: connecting.get(),
    uThinking: thinking.get(),
    uSpeaking: speaking.get(),
    uMuted: mutedWeight.get(),
    uIsDark: isDark,
  }));

  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      onLayout={handleLayout}
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
      testID={testID}
    >
      {effect && bounds.width > 0 && bounds.height > 0 ? (
        <Canvas style={StyleSheet.absoluteFill}>
          <Rect height={bounds.height} width={bounds.width} x={0} y={0}>
            <Shader source={effect} uniforms={uniforms} />
          </Rect>
        </Canvas>
      ) : null}
    </View>
  );
}
