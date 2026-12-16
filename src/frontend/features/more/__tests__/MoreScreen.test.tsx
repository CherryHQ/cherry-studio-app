import { ScrollView } from 'react-native';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import type { NavigationShellLayoutState } from '@/frontend/appShell/navigationShell/state';

import { MoreScreen } from '../MoreScreen';

const mockPush = jest.fn();
const mockUsePinDragGesture = jest.fn();
let mockPlatformOS: 'ios' | 'android' = 'ios';
let mockShellMode: NavigationShellLayoutState['shellMode'];
let mockPinnedTabs: NavigationShellLayoutState['pinnedTabs'];
let capturedHeaderProps: { rightActions?: { nativeIcon?: unknown }[] } | undefined;

jest.mock('react-native', () => {
  const actual = jest.requireActual('react-native');
  return Object.defineProperty(Object.create(actual), 'Platform', {
    value: Object.defineProperties(Object.create(actual.Platform), {
      OS: { get: () => mockPlatformOS },
      select: {
        value: <T,>(spec: Partial<Record<'ios' | 'android' | 'default', T>>) =>
          spec[mockPlatformOS] ?? spec.default,
      },
    }),
  });
});

jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  return {
    ScrollInteractionBoundary: ({
      children,
    }: {
      children: (handlers: Record<string, jest.Mock>) => unknown;
    }) =>
      createElement(
        'ScrollInteractionBoundary',
        null,
        children({
          onMomentumScrollBegin: jest.fn(),
          onMomentumScrollEnd: jest.fn(),
          onScrollBeginDrag: jest.fn(),
          onScrollEndDrag: jest.fn(),
          onTouchStart: jest.fn(),
        }),
      ),
  };
});

jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 34, left: 0, right: 0, top: 59 }),
}));
jest.mock('react-native-gesture-handler', () => ({ GestureDetector: 'GestureDetector' }));
jest.mock('@/frontend/appShell/header', () => ({
  RouteHeader: (props: { rightActions?: { nativeIcon?: unknown }[] }) => {
    capturedHeaderProps = props;
    return null;
  },
}));
jest.mock('@/frontend/appShell/layout', () => ({
  useFoldRegion: () => null,
  useWindowClass: () => 'compact',
}));
jest.mock('@/frontend/appShell/navigationShell', () => ({
  ...jest.requireActual('@/frontend/appShell/navigationShell/state'),
  useNavigationShellLayout: () => ({ pinnedTabs: mockPinnedTabs, shellMode: mockShellMode }),
  useNavigationShellInteraction: () => ({ dragState: null }),
  usePinDragGesture: (...args: unknown[]) => mockUsePinDragGesture(...args),
  useRootNavigationDockClearance: () => (mockShellMode === 'compact-dock' ? 68 : 0),
  NavCardBadge: () => null,
}));

describe('MoreScreen tab customization', () => {
  let renderer: ReactTestRenderer | undefined;

  function render() {
    act(() => {
      renderer = create(<MoreScreen />);
    });
    return renderer!.root;
  }

  beforeEach(() => {
    jest.clearAllMocks();
    capturedHeaderProps = undefined;
    mockPlatformOS = 'ios';
    mockShellMode = 'compact-dock';
    mockPinnedTabs = ['agents'];
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  test('renders draggable unpinned cards on iOS compact mode with dock clearance padding', () => {
    const screen = render();
    const [card] = screen.findAllByProps({ testID: 'more-module-card-plugins' });
    expect(mockUsePinDragGesture).toHaveBeenCalledWith('plugins', 'more', expect.any(Object));
    expect(screen.findAllByType('GestureDetector' as never).length).toBeGreaterThan(0);

    act(() => {
      card.props.onPress();
    });
    expect(mockPush).toHaveBeenCalledWith('/plugins');
    expect(capturedHeaderProps?.rightActions?.[0]?.nativeIcon).toBeDefined();
    expect(screen.findAllByType('ScrollInteractionBoundary' as never)).toHaveLength(1);
    const scrollProps = screen.findByType(ScrollView).props;
    expect(scrollProps).toMatchObject({
      alwaysBounceVertical: false,
      contentInsetAdjustmentBehavior: 'automatic',
      contentContainerStyle: { paddingBottom: 92 },
      onScrollBeginDrag: expect.any(Function),
      scrollEnabled: true,
      showsVerticalScrollIndicator: false,
    });
    expect(scrollProps.contentContainerStyle.flexGrow).toBeUndefined();
    expect(screen.findAllByProps({ testID: 'more-pin-hint' })[0].props.children).toBe(
      'navigation.moreHint',
    );
  });

  test('shows the full hint when the bottom bar is full', () => {
    mockPinnedTabs = ['agents', 'plugins', 'files'];
    const screen = render();
    expect(screen.findAllByProps({ testID: 'more-pin-hint' })[0].props.children).toBe(
      'navigation.moreHintFull',
    );
  });

  test.each([
    ['ios', 'compact-dock', ['agents'], 'navigation.moreHint', 92],
    ['android', 'compact-dock', ['agents'], 'navigation.moreHint', 126],
    ['ios', 'vertical-rail', ['agents', 'plugins', 'files'], 'navigation.moreHintFull', 24],
  ] as const)(
    'keeps drag-to-pin on %s in %s posture',
    (platform, mode, pinnedTabs, hint, paddingBottom) => {
      mockPlatformOS = platform;
      mockShellMode = mode;
      mockPinnedTabs = [...pinnedTabs];
      const screen = render();
      expect(mockUsePinDragGesture).toHaveBeenCalledWith('drawings', 'more', expect.any(Object));
      const detectors = screen.findAllByType('GestureDetector' as never);
      expect(detectors).not.toHaveLength(0);
      // GestureDetector clones collapsable/ref directly onto its child; keep Pressable direct.
      for (const detector of detectors) {
        const directChild = detector.children[0] as ReactTestInstance;
        expect((directChild.type as { name?: string }).name).toBe('Pressable');
        expect(directChild.props.testID).toMatch(/^more-module-card-/);
      }
      expect(screen.findAllByProps({ testID: 'more-pin-hint' })[0].props.children).toBe(hint);
      expect(screen.findByType(ScrollView).props.contentContainerStyle.paddingBottom).toBe(
        paddingBottom,
      );
    },
  );
});
