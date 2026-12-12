import { useEffect, useMemo, useState } from 'react';
import { AccessibilityInfo, AppState } from 'react-native';
import {
  type SharedValue,
  useFrameCallback,
  useReducedMotion,
  useSharedValue,
} from 'react-native-reanimated';
import { useResolveClassNames, useUniwind } from 'uniwind';

import type {
  VisualColorScheme,
  VoiceVisualPhase,
  VoiceVisualTokens,
} from '../../visual-theme-contract';
import { advanceVoiceEnvelope, voicePhaseToCode } from './voice-audio-envelope';

function asColorString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

export function useVoiceVisualEngine({
  paused,
  phase,
  rawLevel,
}: {
  paused: boolean;
  phase: VoiceVisualPhase;
  rawLevel: SharedValue<number>;
}) {
  const { theme } = useUniwind();
  const colorScheme: VisualColorScheme = theme === 'dark' ? 'dark' : 'light';
  const initialReducedMotion = useReducedMotion();
  const hasNativeRead = typeof AccessibilityInfo?.isReduceMotionEnabled === 'function';
  const [reducedMotion, setReducedMotion] = useState(() =>
    hasNativeRead ? true : Boolean(initialReducedMotion),
  );
  const [isForeground, setIsForeground] = useState(() => AppState.currentState === 'active');

  useEffect(() => {
    let isCurrent = true;
    let hasReceivedChange = false;
    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (isCurrent) setIsForeground(nextState === 'active');
    });
    const reduceMotionSub = AccessibilityInfo?.addEventListener?.(
      'reduceMotionChanged',
      (enabled) => {
        if (!isCurrent) return;
        hasReceivedChange = true;
        setReducedMotion(enabled);
      },
    );
    if (hasNativeRead) {
      void AccessibilityInfo.isReduceMotionEnabled().then(
        (enabled) => {
          if (isCurrent && !hasReceivedChange) setReducedMotion(enabled);
        },
        () => {
          if (isCurrent && !hasReceivedChange) setReducedMotion(Boolean(initialReducedMotion));
        },
      );
    }
    return () => {
      isCurrent = false;
      appStateSub.remove();
      reduceMotionSub?.remove();
    };
  }, [hasNativeRead, initialReducedMotion]);

  const bgResolved = useResolveClassNames('bg-background');
  const bgClearResolved = useResolveClassNames('bg-background/0');
  const surfaceResolved = useResolveClassNames('bg-card');
  const fgResolved = useResolveClassNames('bg-foreground');
  const mutedResolved = useResolveClassNames('bg-muted-foreground');
  const borderResolved = useResolveClassNames('border-border');
  const destructiveResolved = useResolveClassNames('bg-destructive');

  const tokens = useMemo<VoiceVisualTokens>(
    () => ({
      background: asColorString(bgResolved.backgroundColor),
      border: asColorString(borderResolved.borderColor),
      destructive: asColorString(destructiveResolved.backgroundColor),
      foreground: asColorString(fgResolved.backgroundColor),
      mutedForeground: asColorString(mutedResolved.backgroundColor),
      surface: asColorString(surfaceResolved.backgroundColor),
    }),
    [
      bgResolved.backgroundColor,
      borderResolved.borderColor,
      destructiveResolved.backgroundColor,
      fgResolved.backgroundColor,
      mutedResolved.backgroundColor,
      surfaceResolved.backgroundColor,
    ],
  );

  const clearBackground = asColorString(bgClearResolved.backgroundColor);

  const phaseCode = useSharedValue(voicePhaseToCode(phase));
  const presence = useSharedValue(phase !== 'idle' && reducedMotion ? 1 : 0);
  const audioLevel = useSharedValue(phase === 'listening' && reducedMotion ? 0.45 : 0);
  const audioPeak = useSharedValue(phase === 'listening' && reducedMotion ? 0.45 : 0);
  const time = useSharedValue(0);

  const nextCode = voicePhaseToCode(phase);
  const shouldAnimate = phase !== 'idle' && isForeground && !paused && !reducedMotion;

  useEffect(() => {
    phaseCode.set(nextCode);
    if (reducedMotion || nextCode === 0) {
      const settled = advanceVoiceEnvelope(
        {
          level: audioLevel.get(),
          peak: audioPeak.get(),
          presence: presence.get(),
          time: time.get(),
        },
        {
          dtSeconds: 0,
          phaseCode: nextCode,
          rawLevel: rawLevel.get(),
          reducedMotion: true,
        },
      );
      audioLevel.set(settled.level);
      audioPeak.set(settled.peak);
      presence.set(settled.presence);
      time.set(settled.time);
    }
  }, [audioLevel, audioPeak, nextCode, phaseCode, presence, rawLevel, reducedMotion, time]);

  const frame = useFrameCallback((info) => {
    'worklet';
    const next = advanceVoiceEnvelope(
      {
        level: audioLevel.get(),
        peak: audioPeak.get(),
        presence: presence.get(),
        time: time.get(),
      },
      {
        dtSeconds: (info.timeSincePreviousFrame ?? 0) / 1000,
        phaseCode: phaseCode.get(),
        rawLevel: rawLevel.get(),
        reducedMotion: false,
      },
    );
    audioLevel.set(next.level);
    audioPeak.set(next.peak);
    presence.set(next.presence);
    time.set(next.time);
  }, false);

  useEffect(() => {
    frame.setActive(shouldAnimate);
    return () => {
      frame.setActive(false);
    };
  }, [frame, shouldAnimate]);

  return {
    audioLevel,
    audioPeak,
    clearBackground,
    colorScheme,
    phaseCode,
    presence,
    reducedMotion,
    time,
    tokens,
  };
}
