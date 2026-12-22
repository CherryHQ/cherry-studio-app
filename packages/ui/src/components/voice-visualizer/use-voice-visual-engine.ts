import { useEffect, useMemo } from 'react';
import { type SharedValue, useFrameCallback, useSharedValue } from 'react-native-reanimated';
import { useResolveClassNames, useUniwind } from 'uniwind';

import { useAmbientMotion, useLiveReducedMotion } from '../../motion-preferences';
import { advanceVoiceEnvelope, voicePhaseToCode } from './voice-audio-envelope';
import type {
  VoiceVisualColorScheme,
  VoiceVisualPhase,
  VoiceVisualTokens,
} from './voice-visualizer.types';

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
  const colorScheme: VoiceVisualColorScheme = theme === 'dark' ? 'dark' : 'light';
  const reducedMotion = useLiveReducedMotion();
  const shouldAnimate = useAmbientMotion(phase !== 'idle' && !paused);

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
