import { useFullScreenLayer } from '@cherrystudio/ui/layout';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ChatScreenFrame } from '../ChatScreenFrame';

const mockUseHideFloatingDock = jest.fn();

jest.mock('@cherrystudio/ui/components', () => ({
  Composer: { Expansion: ({ children }: { children?: ReactNode }) => children },
  useComposerExpansion: () => null,
}));

jest.mock('react-native-reanimated', () => {
  const { View } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: { View },
    Extrapolation: { CLAMP: 'clamp' },
    interpolate: () => 1,
    useAnimatedStyle: () => ({}),
    useSharedValue: (initial: unknown) => ({ get: () => initial, set: () => undefined }),
  };
});

jest.mock('../../../../../../packages/ui/src/layout/reading-frame', () => ({
  ReadingFrame: ({ children }: { children?: ReactNode }) => children,
}));
jest.mock('@cherrystudio/ui/layout', () => ({
  useFullScreenLayer: jest.requireActual('@cherrystudio/ui/layout').useFullScreenLayer,
  FullScreenLayerProvider: jest.requireActual('@cherrystudio/ui/layout').FullScreenLayerProvider,
  useIsFullScreenLayerCoveringChrome:
    jest.requireActual('@cherrystudio/ui/layout').useIsFullScreenLayerCoveringChrome,
  ConversationFrame: jest.requireActual('@cherrystudio/ui/layout').ConversationFrame,
}));

jest.mock('@/frontend/appShell/navigationShell/state', () => ({
  useHideFloatingDock: (hidden: boolean) => mockUseHideFloatingDock(hidden),
}));

jest.mock('../../share/chatShareSelection', () => ({
  ChatShareSelectionScope: ({ children }: { children?: ReactNode }) => children,
  useChatShareHeaderSelection: () => undefined,
}));

function MockHeader() {
  return null;
}

function LayerDriver({ active, isCoveringChrome }: { active: boolean; isCoveringChrome: boolean }) {
  useFullScreenLayer(active, isCoveringChrome);
  return null;
}

describe('ChatScreenFrame', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    jest.restoreAllMocks();
  });

  test('Android releases floating dock hiding via isCoveringChrome while keeping header touches disabled until isPresented clears', () => {
    jest.replaceProperty(Platform, 'OS', 'android');

    act(() => {
      renderer = create(
        <ChatScreenFrame header={MockHeader}>
          <LayerDriver active isCoveringChrome />
        </ChatScreenFrame>,
      );
    });
    expect(mockUseHideFloatingDock).toHaveBeenLastCalledWith(true);
    expect(androidHeaderWrapper().props.pointerEvents).toBe('none');

    act(() =>
      renderer!.update(
        <ChatScreenFrame header={MockHeader}>
          <LayerDriver active isCoveringChrome={false} />
        </ChatScreenFrame>,
      ),
    );
    expect(mockUseHideFloatingDock).toHaveBeenLastCalledWith(false);
    expect(androidHeaderWrapper().props.pointerEvents).toBe('none');

    act(() =>
      renderer!.update(
        <ChatScreenFrame header={MockHeader}>
          <LayerDriver active={false} isCoveringChrome={false} />
        </ChatScreenFrame>,
      ),
    );
    expect(mockUseHideFloatingDock).toHaveBeenLastCalledWith(false);
    expect(androidHeaderWrapper().props.pointerEvents).toBe('box-none');
  });

  function androidHeaderWrapper() {
    return renderer!.root.find(
      (node) =>
        typeof node.type === 'string' &&
        node.props.className === 'absolute inset-0' &&
        typeof node.props.pointerEvents === 'string',
    );
  }
});
