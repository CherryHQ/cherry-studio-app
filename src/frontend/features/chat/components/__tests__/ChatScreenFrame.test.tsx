import { useFullScreenLayer } from '@cherrystudio/ui/layout';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ChatScreenFrame } from '../ChatScreenFrame';

const mockUseHideFloatingDock = jest.fn();
const mockUseHeaderHeight = jest.fn(() => mockHeaderHeight);
const mockExpansionProps: { topInset?: number }[] = [];
const mockHeaderCalls: { hidden?: boolean }[] = [];
let mockExpansionState = { isExpanded: false, isPresented: false };
let mockHeaderHeight = 100;

jest.mock('@/frontend/data/hooks', () => ({ usePreference: () => [false] }));
jest.mock('@cherrystudio/ui/components', () => ({
  NshTranscriptScope: ({ children }: { children: ReactNode }) => children,
  Composer: {
    Expansion: ({ children, topInset }: { children?: ReactNode; topInset?: number }) => {
      mockExpansionProps.push({ topInset });
      return children;
    },
  },
  useComposerExpansion: () => ({ state: mockExpansionState }),
}));

jest.mock('expo-router/react-navigation', () => ({
  useHeaderHeight: () => mockUseHeaderHeight(),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 34, left: 0, right: 0, top: 44 }),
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

jest.mock('@test/cherry-ui/reading-frame', () => ({
  ReadingFrame: ({ children }: { children?: ReactNode }) => children,
}));
jest.mock('@cherrystudio/ui/layout', () => ({
  useFullScreenLayer: jest.requireActual('@cherrystudio/ui/layout').useFullScreenLayer,
  FullScreenLayerProvider: jest.requireActual('@cherrystudio/ui/layout').FullScreenLayerProvider,
  useIsFullScreenLayerCoveringChrome:
    jest.requireActual('@cherrystudio/ui/layout').useIsFullScreenLayerCoveringChrome,
  ConversationFrame: jest.requireActual('@cherrystudio/ui/layout').ConversationFrame,
  toolbarMetrics: jest.requireActual('@cherrystudio/ui/layout').toolbarMetrics,
  useHeaderInset: (headerHeight: number) => headerHeight || 100,
}));

jest.mock('@/frontend/appShell/navigationShell/state', () => ({
  useHideFloatingDock: (hidden: boolean) => mockUseHideFloatingDock(hidden),
}));

jest.mock('@/frontend/hooks/useChatMirrorActivity', () => ({
  ChatMirrorActivityScope: ({ children }: { children?: ReactNode }) => children,
  useChatMirrorActivity: () => undefined,
}));

jest.mock('../../share/chatShareSelection', () => ({
  ChatShareSelectionScope: ({ children }: { children?: ReactNode }) => children,
  useChatShareHeaderSelection: () => undefined,
}));

function MockHeader(props: { hidden?: boolean }) {
  mockHeaderCalls.push({ hidden: props.hidden });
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
    mockExpansionProps.length = 0;
    mockHeaderCalls.length = 0;
    mockExpansionState = { isExpanded: false, isPresented: false };
    mockHeaderHeight = 100;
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

  test('keeps the top header visible during composer expansion while reserving header topInset', () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    mockExpansionState = { isExpanded: true, isPresented: true };

    act(() => {
      renderer = create(<ChatScreenFrame header={MockHeader} />);
    });
    // Clears the hanging mirror avatar + name pill below the 44pt top safe area (44 + 84 = 128).
    expect(mockExpansionProps.at(-1)).toEqual({ topInset: 128 });
    expect(mockHeaderCalls.at(-1)?.hidden).toBe(false);
    expect(mockUseHideFloatingDock).toHaveBeenLastCalledWith(false);

    // FullScreenLayer still hides the iOS header.
    act(() => {
      renderer!.update(
        <ChatScreenFrame header={MockHeader}>
          <LayerDriver active isCoveringChrome />
        </ChatScreenFrame>,
      );
    });
    expect(mockHeaderCalls.at(-1)?.hidden).toBe(true);

    // Android keeps the header visible during composer expansion as well.
    jest.replaceProperty(Platform, 'OS', 'android');
    act(() => {
      renderer!.update(<ChatScreenFrame header={MockHeader} />);
    });
    expect(mockHeaderCalls.at(-1)?.hidden).toBeUndefined();
  });

  test('passes inline toolbar topInset without calling useHeaderHeight when headerPlacement is inline', () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    mockExpansionState = { isExpanded: true, isPresented: true };

    act(() => {
      renderer = create(<ChatScreenFrame header={MockHeader} headerPlacement="inline" />);
    });

    expect(mockUseHeaderHeight).not.toHaveBeenCalled();
    expect(mockExpansionProps.at(-1)).toEqual({ topInset: 56 });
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
