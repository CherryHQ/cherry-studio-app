import type { ReactNode } from 'react';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { MediaWorkspace } from '..';

jest.mock('@cherrystudio/app-icons/icons/image-off', () => () => null);
jest.mock('uniwind', () => ({
  ScopedTheme: ({ children }: { children?: ReactNode }) => children,
  useUniwind: () => ({ theme: 'light' }),
}));
jest.mock('react-native-reanimated', () => {
  const { View } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: { View },
  };
});
jest.mock('@ui/materials/edge-guard', () => ({
  EdgeGuard: { Media: () => null },
}));
jest.mock('@ui/components/loading/image-generation-loader', () => ({
  ImageGenerationLoader: () => null,
}));
jest.mock('@ui/components/progressive-blur', () => {
  const React = jest.requireActual('react');
  return {
    ProgressiveBlur: {
      Scope: ({ children }: { children?: ReactNode }) =>
        React.createElement('ProgressiveBlurScope', null, children),
      Target: ({ children, ...props }: Record<string, unknown> & { children?: ReactNode }) =>
        React.createElement('ProgressiveBlurTarget', props, children),
    },
  };
});
jest.mock('@ui/components/surface-status-bar', () => ({
  SurfaceStatusBar: 'SurfaceStatusBar',
}));
jest.mock('../use-workspace-viewport', () => ({
  useWorkspaceViewport: () => ({
    insets: { bottom: 0, left: 0, right: 0, top: 0 },
    canvasInset: { get: () => 0 },
    canvasStyle: {},
    overlayStyle: {},
    generationStateStyle: {},
    onDockHeightChange: jest.fn(),
  }),
}));
jest.mock('../versions', () => ({ Versions: () => null }));

describe('MediaWorkspace', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  test('wraps canvas in ProgressiveBlur.Target inside a shared Scope and keeps floating overlays outside Target', () => {
    const renderWorkspace = (immersive: boolean) => (
      <MediaWorkspace immersive={immersive}>
        <MediaWorkspace.Canvas blocked={false}>
          <Text>Canvas</Text>
        </MediaWorkspace.Canvas>
        <MediaWorkspace.Dock hidden={false} renderDock={() => <Text>Composer</Text>} />
      </MediaWorkspace>
    );

    act(() => {
      renderer = create(renderWorkspace(false));
    });

    const scope = renderer!.root.findByType('ProgressiveBlurScope' as never);
    const target = scope.findByType('ProgressiveBlurTarget' as never);
    expect(target.props.className).toBe('bg-background');
    expect(target.findAllByType(Text).map((node) => node.props.children)).toEqual(['Canvas']);
    expect(scope.findAllByType(Text).map((node) => node.props.children)).toEqual([
      'Canvas',
      'Composer',
    ]);

    act(() => renderer!.update(renderWorkspace(true)));
    expect(renderer!.root.findByType('ProgressiveBlurTarget' as never).props.className).toBe(
      'bg-constant-black',
    );
  });
});
