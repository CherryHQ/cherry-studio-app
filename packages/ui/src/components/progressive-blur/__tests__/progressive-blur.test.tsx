import { createRef } from 'react';
import type { ViewInstance } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ProgressiveBlur } from '../progressive-blur';

let mockTheme: 'light' | 'dark' = 'light';

jest.mock('../progressive-blur-frame/progressive-blur-frame', () => {
  const React = jest.requireActual('react');

  return {
    ProgressiveBlurFrame: (props: object) => React.createElement('ProgressiveBlurFrame', props),
  };
});

jest.mock('uniwind', () => ({
  useUniwind: () => ({ theme: mockTheme }),
}));

describe('ProgressiveBlur', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    mockTheme = 'light';
  });

  it.each([
    ['light', 'systemUltraThinMaterialLight'],
    ['dark', 'systemUltraThinMaterialDark'],
  ] as const)(
    'resolves top defaults, Android gradient mask, and %s tint',
    (theme, expectedTint) => {
      mockTheme = theme;
      const blurTarget = createRef<ViewInstance>();

      act(() => {
        renderer = create(<ProgressiveBlur blurTarget={blurTarget} edge="top" testID="blur" />);
      });

      expect(renderer!.root.findByType('ProgressiveBlurFrame' as never).props).toMatchObject({
        androidBlurReductionFactor: 2,
        androidIntensity: 24,
        blurTarget,
        edge: 'top',
        iosBands: [
          { ratio: 1, intensity: 9 },
          { ratio: 0.72, intensity: 9 },
          { ratio: 0.46, intensity: 9 },
          { ratio: 0.22, intensity: 9 },
        ],
        maskGradient: 'linear-gradient(to bottom, black 0%, black 62%, transparent 100%)',
        testID: 'blur',
        tint: expectedTint,
      });
    },
  );

  it('mirrors the Android mask gradient when anchored to the bottom edge', () => {
    act(() => {
      renderer = create(<ProgressiveBlur edge="bottom" />);
    });

    expect(renderer!.root.findByType('ProgressiveBlurFrame' as never).props).toMatchObject({
      edge: 'bottom',
      maskGradient: 'linear-gradient(to bottom, transparent 0%, black 38%, black 100%)',
    });
  });

  it('clamps solidFraction and forwards custom iOS bands and Android blur settings', () => {
    const blurTarget = createRef<ViewInstance>();
    const customBands = [
      { ratio: 1, intensity: 1 },
      { ratio: 0.5, intensity: 8 },
    ] as const;

    act(() => {
      renderer = create(
        <ProgressiveBlur
          androidBlurReductionFactor={4}
          androidIntensity={18}
          blurTarget={blurTarget}
          edge="bottom"
          iosBands={customBands}
          solidFraction={1.5}
        />,
      );
    });

    expect(renderer!.root.findByType('ProgressiveBlurFrame' as never).props).toMatchObject({
      androidBlurReductionFactor: 4,
      androidIntensity: 18,
      blurTarget,
      iosBands: customBands,
      maskGradient: 'linear-gradient(to bottom, transparent 0%, black 0%, black 100%)',
    });

    act(() => {
      renderer!.update(<ProgressiveBlur edge="top" solidFraction={-0.25} />);
    });

    expect(renderer!.root.findByType('ProgressiveBlurFrame' as never).props.maskGradient).toBe(
      'linear-gradient(to bottom, black 0%, black 0%, transparent 100%)',
    );
  });
});
