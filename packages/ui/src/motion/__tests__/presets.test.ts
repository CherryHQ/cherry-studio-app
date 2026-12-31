import { ReduceMotion } from 'react-native-reanimated';

import { fadeEnter, fadeExit, fadeFastEnter, rowLayoutTransition } from '../presets';
import { duration, easing } from '../tokens';

jest.mock('react-native-reanimated', () => {
  const builder = (kind: string) => ({
    duration: (ms: number) => ({
      easing: (curve: unknown) => ({
        reduceMotion: (policy: string) => ({ kind, ms, curve, policy }),
      }),
    }),
  });
  return {
    Easing: jest.requireActual('react-native').Easing,
    FadeIn: builder('enter'),
    FadeOut: builder('exit'),
    LinearTransition: builder('layout'),
    ReduceMotion: { System: 'system' },
  };
});

it.each([
  { preset: fadeEnter, kind: 'enter', ms: duration.base },
  { preset: fadeFastEnter, kind: 'enter', ms: duration.fast },
  { preset: fadeExit, kind: 'exit', ms: duration.fast },
  { preset: rowLayoutTransition, kind: 'layout', ms: duration.base },
])('configures $kind for $ms ms and respects Reduce Motion', ({ preset, kind, ms }) => {
  expect(preset).toEqual({ kind, ms, curve: easing.settle, policy: ReduceMotion.System });
});
