import { ScrollView } from 'react-native';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import type { NavigationShellLayoutState } from '@/frontend/appShell/navigationShell/state';

import { MoreScreen, resolveMoreGridColumns } from '../MoreScreen';

const mockPush = jest.fn();
const mockUsePinDragGesture = jest.fn();
let mockPlatformOS: 'ios' | 'android' = 'ios';
let mockShellMode: NavigationShellLayoutState['shellMode'];
let mockPinnedTabs: NavigationShellLayoutState['pinnedTabs'];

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
jest.mock('@/frontend/appShell/header', () => ({ RouteHeader: () => null }));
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
    expect(card.props.className).toContain('min-h-[116px]');
    expect(card.props.className).toContain('flex-col');
    expect(mockUsePinDragGesture).toHaveBeenCalledWith('plugins', 'more', expect.any(Object));
    expect(screen.findAllByType('GestureDetector' as never).length).toBeGreaterThan(0);

    const cardIds = screen
      .findAll(
        (node) =>
          (node.type as { name?: string })?.name === 'Pressable' &&
          typeof node.props.testID === 'string' &&
          node.props.testID.startsWith('more-module-card-'),
      )
      .map((node) => node.props.testID);
    expect(cardIds).toEqual([
      'more-module-card-skills',
      'more-module-card-drawings',
      'more-module-card-files',
      'more-module-card-mcp',
      'more-module-card-plugins',
      'more-module-card-builtinTools',
      'more-module-card-devices',
      'more-module-card-ssh',
      'more-module-card-agentMarket',
    ]);

    act(() => {
      card.props.onPress();
    });
    expect(mockPush).toHaveBeenCalledWith('/plugins');
    expect(screen.findAllByType('ScrollInteractionBoundary' as never)).toHaveLength(1);
    expect(screen.findByType(ScrollView).props).toMatchObject({
      contentInsetAdjustmentBehavior: 'automatic',
      contentContainerStyle: { paddingBottom: 126 },
      onScrollBeginDrag: expect.any(Function),
      scrollEnabled: true,
    });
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
    ['ios', 'compact-dock', ['agents'], 'navigation.moreHint', 126],
    ['android', 'compact-dock', ['agents'], 'navigation.moreHint', 126],
    ['ios', 'vertical-rail', ['agents', 'plugins', 'files'], 'navigation.moreHintFull', 58],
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
      expect(screen.findByType(ScrollView).props.contentContainerStyle).toMatchObject({
        paddingBottom,
        paddingRight: mode === 'vertical-rail' ? 80 : 16,
      });
    },
  );

  test('resolves 2 or 3 columns from measured host width, fold posture, and font scale', () => {
    expect(
      resolveMoreGridColumns({
        containerWidth: 430,
        fontScale: 1,
        hasVerticalFold: false,
        horizontalPadding: 32,
        isWideWindow: false,
      }),
    ).toBe(2);

    expect(
      resolveMoreGridColumns({
        containerWidth: 844,
        fontScale: 1,
        hasVerticalFold: false,
        horizontalPadding: 120,
        isWideWindow: false,
      }),
    ).toBe(3);

    expect(
      resolveMoreGridColumns({
        containerWidth: 700,
        fontScale: 1,
        hasVerticalFold: true,
        horizontalPadding: 32,
        isWideWindow: true,
      }),
    ).toBe(2);

    // Tablet Split View or iPad with docked sidebar narrows the measured host width below 3-col threshold.
    expect(
      resolveMoreGridColumns({
        containerWidth: 520,
        fontScale: 1,
        hasVerticalFold: false,
        horizontalPadding: 32,
        isWideWindow: true,
      }),
    ).toBe(2);

    // Large Dynamic Type falls back to 2 columns so module labels stay readable.
    expect(
      resolveMoreGridColumns({
        containerWidth: 760,
        fontScale: 1.5,
        hasVerticalFold: false,
        horizontalPadding: 32,
        isWideWindow: true,
      }),
    ).toBe(2);
  });
});
