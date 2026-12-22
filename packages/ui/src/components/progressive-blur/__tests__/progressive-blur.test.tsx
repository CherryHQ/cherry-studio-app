import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ProgressiveBlur } from '../progressive-blur';

let mockTheme: 'light' | 'dark' = 'light';

jest.mock('../progressive-blur-frame/progressive-blur-frame', () => {
  const React = jest.requireActual('react');

  return {
    ProgressiveBlurFrame: (props: object) => React.createElement('ProgressiveBlurFrame', props),
  };
});

jest.mock('../progressive-blur-target-frame/progressive-blur-target-frame', () => {
  const React = jest.requireActual('react');

  return {
    ProgressiveBlurTargetFrame: (props: object) =>
      React.createElement('ProgressiveBlurTargetFrame', props),
  };
});

jest.mock('../progressive-blur-edge-container-frame/progressive-blur-edge-container-frame', () => {
  const React = jest.requireActual('react');

  return {
    ProgressiveBlurEdgeContainerFrame: (props: object) =>
      React.createElement('ProgressiveBlurEdgeContainerFrame', props),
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

  it('connects Scope, Target, EdgeContainer, and overlay with a shared backdropId', () => {
    act(() => {
      renderer = create(
        <ProgressiveBlur.Scope backdropId="chat-scope">
          <ProgressiveBlur.Target navigationBarTopEdge="soft" testID="target">
            <Text>Messages</Text>
          </ProgressiveBlur.Target>
          <ProgressiveBlur edge="top" surface="chat-background" testID="blur" />
          <ProgressiveBlur.EdgeContainer edge="top" effectStyle="soft" testID="edge-container">
            <Text>Header</Text>
          </ProgressiveBlur.EdgeContainer>
        </ProgressiveBlur.Scope>,
      );
    });

    expect(renderer!.root.findByType('ProgressiveBlurTargetFrame' as never).props).toMatchObject({
      backdropId: 'chat-scope',
      navigationBarTopEdge: 'soft',
      testID: 'target',
    });

    expect(renderer!.root.findByType('ProgressiveBlurFrame' as never).props).toMatchObject({
      backdropId: 'chat-scope',
      blurRadius: 26,
      edge: 'top',
      maskGradient: 'linear-gradient(to bottom, black 0%, black 48%, transparent 100%)',
      solidFraction: 0.48,
      surfaceClassName: 'bg-chat-background',
      testID: 'blur',
      tintOpacity: 0.42,
    });

    expect(
      renderer!.root.findByType('ProgressiveBlurEdgeContainerFrame' as never).props,
    ).toMatchObject({
      backdropId: 'chat-scope',
      edge: 'top',
      effectStyle: 'soft',
      testID: 'edge-container',
    });
  });

  it('resolves light/dark sidebar surface mapping and tint strengths', () => {
    mockTheme = 'light';
    act(() => {
      renderer = create(<ProgressiveBlur edge="top" surface="sidebar" tintStrength="strong" />);
    });

    expect(renderer!.root.findByType('ProgressiveBlurFrame' as never).props).toMatchObject({
      surfaceClassName: 'bg-background',
      tintOpacity: 0.56,
      fallbackSurfaceStops: [
        'bg-background',
        'bg-background/95',
        'bg-background/75',
        'bg-background/45',
        'bg-background/15',
        'bg-background/0',
      ],
    });

    mockTheme = 'dark';
    act(() => {
      renderer!.update(<ProgressiveBlur edge="top" surface="sidebar" tintStrength="subtle" />);
    });

    expect(renderer!.root.findByType('ProgressiveBlurFrame' as never).props).toMatchObject({
      surfaceClassName: 'bg-sidebar',
      tintOpacity: 0.24,
      fallbackSurfaceStops: [
        'bg-sidebar',
        'bg-sidebar/95',
        'bg-sidebar/75',
        'bg-sidebar/45',
        'bg-sidebar/15',
        'bg-sidebar/0',
      ],
    });
  });

  it('clamps solidFraction and mirrors bottom mask gradient', () => {
    act(() => {
      renderer = create(
        <ProgressiveBlur
          androidBlurRadius={20}
          edge="bottom"
          solidFraction={1.5}
          tintStrength="none"
        />,
      );
    });

    expect(renderer!.root.findByType('ProgressiveBlurFrame' as never).props).toMatchObject({
      blurRadius: 20,
      edge: 'bottom',
      maskGradient: 'linear-gradient(to bottom, transparent 0%, black 0%, black 100%)',
      solidFraction: 1,
      tintOpacity: 0,
    });

    act(() => {
      renderer!.update(<ProgressiveBlur edge="top" solidFraction={-0.25} />);
    });

    expect(renderer!.root.findByType('ProgressiveBlurFrame' as never).props.maskGradient).toBe(
      'linear-gradient(to bottom, black 0%, black 0%, transparent 100%)',
    );
  });

  it('clears overlay sampling backdropId inside ProgressiveBlur.Target to prevent self-sampling', () => {
    act(() => {
      renderer = create(
        <ProgressiveBlur.Scope backdropId="chat-scope">
          <ProgressiveBlur.Target>
            <ProgressiveBlur edge="bottom" testID="nested-blur" />
          </ProgressiveBlur.Target>
        </ProgressiveBlur.Scope>,
      );
    });

    expect(
      renderer!.root.findByType('ProgressiveBlurFrame' as never).props.backdropId,
    ).toBeUndefined();
  });

  it('propagates enabled=false from ProgressiveBlur.Scope to descendants', () => {
    const { useLiquidBackdropEnabled } = jest.requireActual(
      '../../../utils/liquid-backdrop-context',
    ) as typeof import('../../../utils/liquid-backdrop-context');
    let seenEnabled: boolean | undefined;
    function Probe() {
      seenEnabled = useLiquidBackdropEnabled();
      return null;
    }

    act(() => {
      renderer = create(
        <ProgressiveBlur.Scope backdropId="chat-scope" enabled={false}>
          <Probe />
        </ProgressiveBlur.Scope>,
      );
    });
    expect(seenEnabled).toBe(false);
  });
});
