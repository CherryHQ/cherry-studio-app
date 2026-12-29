import { LegendList } from '@legendapp/list/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Keyboard, StyleSheet, Text } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { HistoryPosition, HistoryVersion } from '@/frontend/appShell/conversation/remote';

import { type ChatTurnNavigator, type ChatTurnPage, getReadingTurnId } from '../chatTurns';
import { ChatTurnDirectory } from '../components/ChatTurnDirectory';

jest.mock('uniwind', () => ({
  useResolveClassNames: (classes: string) => (classes === 'p-1.5' ? { padding: 6 } : {}),
}));

const mockToastShow = jest.fn();
const mockHaptic = jest.fn();
let mockReducedMotion = false;
let mockDeferExit = false;
let mockExit: ((finished: boolean) => void) | undefined;
const mockTiming = jest.fn(
  (target: number, _config: object, onFinish?: (finished: boolean) => void) => {
    if (target === 0 && mockDeferExit) mockExit = onFinish;
    else onFinish?.(true);
    return target;
  },
);
jest.mock('@test/cherry-ui/motion-tokens', () => ({
  duration: { base: 250, slow: 350 },
  easing: { overshoot: 'overshoot', settle: 'settle' },
}));
jest.mock('@cherrystudio/ui/haptics', () => ({ haptics: { light: () => mockHaptic() } }));
jest.mock('react-native-worklets', () => ({
  scheduleOnRN: (fn: (id: number) => void, id: number) => fn(id),
}));

jest.mock('@cherrystudio/app-icons/icons/x', () => {
  const React = jest.requireActual('react');
  return function MockXIcon(props: object) {
    return React.createElement('XIcon', props);
  };
});

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { resolvedLanguage: 'en-US' } }),
}));

jest.mock('@/frontend/appShell/navigation', () => ({
  useFocusedBackPress: () => undefined,
}));

jest.mock('@test/cherry-ui/use-layout-width', () => ({
  useLayoutWidth: () => ({ onLayout: jest.fn(), width: 390 }),
}));

jest.mock('react-native-keyboard-controller', () => ({
  useReanimatedKeyboardAnimation: () => ({
    height: { get: () => 0 },
    progress: { get: () => 0 },
  }),
}));

jest.mock('@cherrystudio/ui/motion-preferences', () => ({
  useLiveReducedMotion: () => mockReducedMotion,
}));
jest.mock('react-native-reanimated', () => {
  const { View } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: { View },
    useAnimatedReaction: <T,>(prepare: () => T, react: (next: T, previous: T | null) => void) => {
      const { useRef } = jest.requireActual<typeof import('react')>('react');
      const previous = useRef<T | null>(null);
      const next = prepare();
      react(next, previous.current);
      previous.current = next;
    },
    useAnimatedStyle: (read: () => object) => read(),
    useSharedValue: (initial: number) => {
      const { useRef } = jest.requireActual<typeof import('react')>('react');
      return useRef(mockCreateSharedValue(initial)).current;
    },
    ReduceMotion: { Never: 'never' },
    Extrapolation: { CLAMP: 'clamp' },
    interpolate: (value: number, input: number[], output: number[]) => {
      const index = Math.max(
        1,
        input.findIndex((bound) => value <= bound),
      );
      const fraction = (value - input[index - 1]) / (input[index] - input[index - 1]);
      return output[index - 1] + fraction * (output[index] - output[index - 1]);
    },
    withTiming: (target: number, config: object, onFinish?: (finished: boolean) => void) =>
      mockTiming(target, config, onFinish),
  };
});

jest.mock('@test/cherry-ui/background-press', () =>
  jest.requireActual('@test/cherry-ui').forward('BackgroundPressExclusion'),
);
jest.mock('@test/cherry-ui/button', () => jest.requireActual('@test/cherry-ui').forward('Button'));
jest.mock('@test/cherry-ui/spinner', () =>
  jest.requireActual('@test/cherry-ui').forward('Spinner'),
);
jest.mock('@test/cherry-ui/surface', () =>
  jest.requireActual('@test/cherry-ui').forward('Surface'),
);

jest.mock('@cherrystudio/ui/components', () => {
  const React = jest.requireActual('react');
  const { Pressable, View } = jest.requireActual('react-native');
  return {
    TurnDirectory: jest.requireActual('@cherrystudio/ui/components').TurnDirectory,
    useTurnDirectory: jest.requireActual('@cherrystudio/ui/components').useTurnDirectory,
    Glyph: jest.requireActual('@cherrystudio/ui/components').Glyph,

    Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
    BackgroundPressExclusion: ({ children }: { children?: React.ReactNode }) =>
      React.createElement(View, null, children),
    Button: ({ children, ...props }: { children?: React.ReactNode }) =>
      React.createElement(Pressable, props, children),
    Spinner: (props: object) => React.createElement('Spinner', props),
    Surface: ({ children, ...props }: { children?: React.ReactNode }) =>
      React.createElement(View, props, children),
    useToast: () => ({ toast: { show: mockToastShow } }),
  };
});

jest.mock('@legendapp/list/react-native', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual('react-native');
  return {
    LegendList: function MockLegendList({
      data,
      extraData,
      getItemType,
      keyExtractor,
      renderItem,
    }: {
      data: readonly unknown[];
      extraData: unknown;
      getItemType?: (item: unknown, index: number) => string;
      keyExtractor?: (item: unknown) => string;
      renderItem: (info: {
        data: readonly unknown[];
        extraData: unknown;
        index: number;
        item: unknown;
        type: string;
      }) => React.ReactNode;
    }) {
      return React.createElement(
        View,
        null,
        data.map((item, index) =>
          React.createElement(
            React.Fragment,
            { key: keyExtractor ? keyExtractor(item) : index },
            renderItem({
              data,
              extraData,
              index,
              item,
              type: getItemType ? getItemType(item, index) : '',
            }),
          ),
        ),
      );
    },
  };
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const zeroAccessoryHeight = { get: () => 0 } as unknown as SharedValue<number>;

function mockCreateSharedValue(initial: number): SharedValue<number> {
  let value = initial;
  return {
    get: () => value,
    set: (next: number) => {
      value = next;
    },
    get value() {
      return value;
    },
    set value(next: number) {
      value = next;
    },
  } as unknown as SharedValue<number>;
}

function createNavigator(
  scope: string,
  jump: ChatTurnNavigator['jump'] = jest.fn(async () => 'restored' as const),
): ChatTurnNavigator {
  return {
    scope,
    queryKey: ['turns', scope],
    read: jest.fn(async () => ({
      items: [
        { id: 'turn-1', preview: 'First question' },
        { id: 'turn-2', preview: 'Second question' },
      ],
    })),
    jump,
  };
}

function getTickWidths(renderer: ReactTestRenderer): number[] {
  return renderer.root
    .findAll(
      (node) => typeof node.type === 'string' && node.props.testID === 'chat-turn-directory-tick',
    )
    .map((node) => {
      const styleEntries = Array.isArray(node.props.style) ? node.props.style : [node.props.style];
      const animated = styleEntries[1] as
        | { transform?: { translateX?: number; scaleY?: number }[]; width?: number }
        | undefined;
      expect(animated?.width).toBeUndefined();
      const flattened = StyleSheet.flatten(node.props.style) as {
        width: number;
        transform?: { translateX?: number }[];
      };
      const translateX =
        flattened.transform?.find((entry) => typeof entry.translateX === 'number')?.translateX ?? 0;
      return flattened.width - translateX;
    });
}

function findTurnRows(
  renderer: ReactTestRenderer,
  accessibilityLabel: 'chat.turns.row' | 'chat.turns.rowFromLatest' = 'chat.turns.row',
) {
  return renderer.root.findAll(
    (node) =>
      typeof node.props.onPress === 'function' &&
      node.props.accessibilityLabel === accessibilityLabel &&
      node.props.accessibilityRole === 'button',
  );
}

test('maps a screen inside a long answer to its question even outside the rendered rows', () => {
  const messages = [
    { id: 'q', role: 'user' },
    { id: 'a', role: 'assistant' },
    { id: 'next', role: 'user' },
  ] as const;
  const snapshot = {
    viewportHeight: 800,
    scrollOffset: 5000,
    rows: [
      { id: 'a', top: 160, bottom: 5350 },
      { id: 'next', top: 5350, bottom: 5500 },
    ],
  };
  expect(getReadingTurnId(messages, snapshot, 100, 100)).toBe('q');
  expect(getReadingTurnId(messages, { ...snapshot, scrollOffset: 5100 }, 100, 100)).toBe('next');
  expect(getReadingTurnId(messages.slice(1), snapshot, 100, 100)).toBeUndefined();
  expect(getReadingTurnId(messages, { ...snapshot, rows: [] }, 100, 100)).toBeUndefined();
});

describe('ChatTurnDirectory', () => {
  let queryClient: QueryClient;
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
    mockReducedMotion = false;
    mockDeferExit = false;
    mockExit = undefined;
    queryClient = new QueryClient({
      defaultOptions: { queries: { gcTime: 0, retry: false } },
    });
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    queryClient.clear();
  });

  test.each([false, true])(
    'opens and retains only a noninteractive exit panel (reduced motion=%s)',
    (reduced) => {
      mockReducedMotion = reduced;
      mockDeferExit = true;
      act(() => {
        renderer = create(
          <QueryClientProvider client={queryClient}>
            <ChatTurnDirectory
              bottomAccessoryHeight={zeroAccessoryHeight}
              contentBottomInset={16}
              contentTopInset={96}
              keyboardOffset={0}
              navigator={createNavigator('local:motion')}
              scrollProgress={mockCreateSharedValue(1)}
              scrollToMessage={async () => true}
            />
          </QueryClientProvider>,
        );
      });
      const press = (name: string) =>
        act(() =>
          renderer!.root.findByProps({ testID: `chat-turn-directory-${name}` }).props.onPress(),
        );
      const layer = () => renderer!.root.findByProps({ testID: 'chat-turn-directory-layer' });
      press('trigger');
      expect(mockHaptic).toHaveBeenCalledTimes(1);
      if (!reduced)
        expect(mockTiming.mock.lastCall?.slice(0, 2)).toEqual([
          1,
          { duration: 350, easing: 'overshoot', reduceMotion: 'never' },
        ]);
      expect(
        layer().findAll(
          (node) => StyleSheet.flatten(node.props.style)?.transformOrigin === 'right center',
        )[0],
      ).toBeDefined();

      press('close');
      if (reduced) {
        expect(mockTiming).not.toHaveBeenCalled();
        expect(renderer!.root.findAllByProps({ testID: 'chat-turn-directory-layer' })).toHaveLength(
          0,
        );
        return;
      }
      expect(mockTiming).toHaveBeenLastCalledWith(
        0,
        {
          duration: 250,
          easing: 'settle',
          reduceMotion: 'never',
        },
        expect.any(Function),
      );
      expect(layer().props).toMatchObject({
        pointerEvents: 'none',
        accessibilityElementsHidden: true,
      });

      const oldExit = mockExit;
      press('trigger');
      act(() => oldExit?.(true));
      expect(layer().props.pointerEvents).toBe('box-none');

      press('close');
      act(() => mockExit?.(true));
      expect(renderer!.root.findAllByProps({ testID: 'chat-turn-directory-layer' })).toHaveLength(
        0,
      );
    },
  );

  test('tracks scroll progress across the tick count as the number of turns changes', () => {
    const navigator = createNavigator('local:s1');
    const scrollProgress = mockCreateSharedValue(1);
    const scrollToMessage = jest.fn(async () => true);
    const renderDirectory = (turnCount: number) => (
      <QueryClientProvider client={queryClient}>
        <ChatTurnDirectory
          bottomAccessoryHeight={zeroAccessoryHeight}
          contentBottomInset={16}
          contentTopInset={110}
          keyboardOffset={0}
          navigator={navigator}
          scrollProgress={scrollProgress}
          scrollToMessage={scrollToMessage}
          turnCount={turnCount}
        />
      </QueryClientProvider>
    );

    act(() => {
      renderer = create(renderDirectory(2));
    });
    const bottomWidths = getTickWidths(renderer!);
    expect(bottomWidths).toHaveLength(2);
    expect(bottomWidths[1]).toBeCloseTo(13);
    expect(bottomWidths[0]).toBeLessThan(bottomWidths[1]);

    act(() => {
      scrollProgress.set(0);
      renderer!.update(renderDirectory(2));
    });
    expect(getTickWidths(renderer!)).toEqual(bottomWidths.toReversed());

    act(() => {
      scrollProgress.set(1);
      renderer!.update(renderDirectory(4));
    });
    const intermediateWidths = getTickWidths(renderer!);
    expect(intermediateWidths).toHaveLength(4);
    expect(intermediateWidths[3]).toBeCloseTo(13);
    expect(intermediateWidths[1]).toBeCloseTo(5.5);

    act(() => renderer!.update(renderDirectory(10)));
    const cappedWidths = getTickWidths(renderer!);
    expect(cappedWidths).toHaveLength(7);
    expect(cappedWidths[6]).toBeCloseTo(13);
  });

  test('renders 7 fisheye ticks that track scrollProgress and opens panel with tight scrollbar insets', async () => {
    const dismissSpy = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => undefined);
    const jump = jest.fn(async () => 'restored' as const);
    const scrollToMessage = jest.fn(async () => true);
    const scrollProgress = mockCreateSharedValue(1);
    const navigator = createNavigator('local:s1', jump);

    const renderDirectory = () => (
      <QueryClientProvider client={queryClient}>
        <ChatTurnDirectory
          bottomAccessoryHeight={zeroAccessoryHeight}
          contentBottomInset={16}
          contentTopInset={110}
          keyboardOffset={0}
          navigator={navigator}
          scrollProgress={scrollProgress}
          scrollToMessage={scrollToMessage}
        />
      </QueryClientProvider>
    );

    act(() => {
      renderer = create(renderDirectory());
    });

    let widths = getTickWidths(renderer!);
    expect(widths).toHaveLength(7);
    expect(widths[6]).toBeCloseTo(13);
    expect(widths[0]).toBeCloseTo(5.5);

    act(() => {
      scrollProgress.set(0.5);
      renderer!.update(renderDirectory());
    });
    widths = getTickWidths(renderer!);
    expect(widths[3]).toBeCloseTo(13);

    act(() => {
      scrollProgress.set(0);
      renderer!.update(renderDirectory());
    });
    widths = getTickWidths(renderer!);
    expect(widths[0]).toBeCloseTo(13);
    expect(widths[6]).toBeCloseTo(5.5);

    act(() => {
      scrollProgress.set(1);
      renderer!.update(renderDirectory());
    });

    const trigger = renderer!.root.findByProps({ testID: 'chat-turn-directory-trigger' });
    expect(trigger.props.accessibilityState).toEqual({ expanded: false });
    expect(renderer!.root.findAllByProps({ testID: 'chat-turn-directory' })).toHaveLength(0);

    act(() => {
      trigger.props.onPress();
    });
    await act(settle);

    expect(dismissSpy).toHaveBeenCalledTimes(1);
    const hiddenLayer = renderer!.root
      .findAllByProps({ accessibilityElementsHidden: true })
      .find((node) =>
        node.findAllByProps({ testID: 'chat-turn-directory-trigger' }).includes(trigger),
      );
    expect(hiddenLayer?.props.pointerEvents).toBe('none');
    expect(renderer!.root.findByProps({ testID: 'chat-turn-directory' })).toBeDefined();
    expect(renderer!.root.findByProps({ testID: 'chat-turn-directory-close' })).toBeDefined();

    const list = renderer!.root.findByType(LegendList);
    expect(list.props.initialScrollAtEnd).toBe(true);
    expect(list.props.maintainVisibleContentPosition).toEqual({
      data: true,
      shouldRestorePosition: expect.any(Function),
    });
    expect(
      list.props.maintainVisibleContentPosition.shouldRestorePosition({ kind: 'load-more' }),
    ).toBe(false);
    expect(
      list.props.maintainVisibleContentPosition.shouldRestorePosition({
        kind: 'turn',
        turn: { id: 'turn-1', preview: 'First question' },
        turnIndex: 0,
      }),
    ).toBe(true);
    expect(list.props.recycleItems).toBe(true);
    expect(list.props.automaticallyAdjustsScrollIndicatorInsets).toBe(false);
    expect(list.props.contentContainerStyle).toEqual({
      padding: 6,
    });
    expect(list.props.scrollIndicatorInsets).toEqual({ top: 4, bottom: 12, right: 0 });

    const rows = findTurnRows(renderer!);
    expect(rows).toHaveLength(2);
    await act(async () => {
      rows[0]!.props.onPress();
      await settle();
    });

    expect(scrollProgress.get()).toBe(0);
    expect(renderer!.root.findAllByProps({ testID: 'chat-turn-directory' })).toHaveLength(0);
    expect(renderer!.root.findByProps({ testID: 'chat-turn-directory-trigger' })).toBeDefined();
    expect(jump).toHaveBeenCalledWith(
      { id: 'turn-2', preview: 'Second question' },
      scrollToMessage,
    );
    dismissSpy.mockRestore();
  });

  test('restores previous scrollProgress when jump fails and closes via close button or backdrop', async () => {
    const jump = jest.fn(async () => 'retryable' as const);
    const scrollProgress = mockCreateSharedValue(0.8);
    const navigator = createNavigator('local:s1', jump);

    act(() => {
      renderer = create(
        <QueryClientProvider client={queryClient}>
          <ChatTurnDirectory
            bottomAccessoryHeight={zeroAccessoryHeight}
            contentBottomInset={16}
            contentTopInset={96}
            keyboardOffset={0}
            navigator={navigator}
            scrollProgress={scrollProgress}
            scrollToMessage={jest.fn(async () => true)}
          />
        </QueryClientProvider>,
      );
    });

    act(() => {
      renderer!.root.findByProps({ testID: 'chat-turn-directory-trigger' }).props.onPress();
    });
    await act(settle);
    expect(renderer!.root.findByProps({ testID: 'chat-turn-directory' })).toBeDefined();

    const rows = findTurnRows(renderer!);
    expect(rows).toHaveLength(2);
    await act(async () => {
      rows[0]!.props.onPress();
      await settle();
    });
    expect(scrollProgress.get()).toBe(0.8);
    expect(mockToastShow).toHaveBeenCalledWith({
      label: 'chat.turns.jumpFailed',
      variant: 'danger',
    });

    act(() => {
      renderer!.root.findByProps({ testID: 'chat-turn-directory-trigger' }).props.onPress();
    });
    await act(settle);
    expect(renderer!.root.findByProps({ testID: 'chat-turn-directory' })).toBeDefined();

    act(() => {
      renderer!.root.findByProps({ testID: 'chat-turn-directory-close' }).props.onPress();
    });
    expect(renderer!.root.findAllByProps({ testID: 'chat-turn-directory' })).toHaveLength(0);
    expect(renderer!.root.findByProps({ testID: 'chat-turn-directory-trigger' })).toBeDefined();

    act(() => {
      renderer!.root.findByProps({ testID: 'chat-turn-directory-trigger' }).props.onPress();
    });
    await act(settle);
    expect(renderer!.root.findByProps({ testID: 'chat-turn-directory' })).toBeDefined();

    act(() => {
      renderer!.root.findByProps({ testID: 'chat-turn-directory-backdrop' }).props.onPress();
    });
    expect(renderer!.root.findAllByProps({ testID: 'chat-turn-directory' })).toHaveLength(0);
    expect(renderer!.root.findByProps({ testID: 'chat-turn-directory-trigger' })).toBeDefined();
  });

  test.each([
    { totalCount: undefined, expected: ['1', '2'], headerCount: '2' },
    { totalCount: 100, expected: ['99', '100'], headerCount: '100' },
  ])(
    'uses absolute remote turn numbers with a total of $totalCount',
    async ({ totalCount, expected, headerCount }) => {
      const revision = 'rev-1' as HistoryVersion;
      const scrollProgress = mockCreateSharedValue(1);
      const navigator: ChatTurnNavigator = {
        ...createNavigator('remote:numbering'),
        numbersFromLatest: true,
        read: async (position): Promise<ChatTurnPage> =>
          position
            ? { items: [{ id: 'older', preview: 'Older question' }] }
            : {
                items: [
                  { id: 'newest', preview: 'Newest question' },
                  { id: 'previous', preview: 'Previous question' },
                ],
                ...(totalCount === undefined
                  ? {}
                  : { totalCount, next: { revision, cursor: 'older' } }),
              },
      };
      act(() => {
        renderer = create(
          <QueryClientProvider client={queryClient}>
            <ChatTurnDirectory
              bottomAccessoryHeight={zeroAccessoryHeight}
              contentBottomInset={16}
              contentTopInset={96}
              keyboardOffset={0}
              navigator={navigator}
              scrollProgress={scrollProgress}
              scrollToMessage={jest.fn(async () => true)}
            />
          </QueryClientProvider>,
        );
      });
      act(() => {
        renderer!.root.findByProps({ testID: 'chat-turn-directory-trigger' }).props.onPress();
      });
      await act(settle);

      const numbers = () =>
        findTurnRows(renderer!).map((row) => row.findAllByType(Text)[0]!.props.children);
      const visibleTotals = () =>
        renderer!.root
          .findByProps({ testID: 'chat-turn-directory' })
          .findAllByType(Text)
          .filter((node) => node.props.children === headerCount);
      expect(numbers()).toEqual(expected);
      // The total also appears on the newest row, so require a separate occurrence in the header.
      expect(visibleTotals()).toHaveLength(2);

      if (totalCount !== undefined) {
        const list = renderer!.root.findByType(LegendList);
        await act(async () => {
          list.props.onLoad();
          list.props.onScrollBeginDrag();
          list.props.onScroll({
            nativeEvent: { contentOffset: { y: 0 }, layoutMeasurement: { height: 152 } },
          });
          await settle();
        });
        expect(numbers()).toEqual(['98', ...expected]);
        expect(visibleTotals()).toHaveLength(2);
        await act(async () => {
          findTurnRows(renderer!)[1]!.props.onPress();
          await settle();
        });
        expect(scrollProgress.get()).toBeCloseTo(98 / 99);
      }
    },
  );

  test.each([
    { id: 'turn-prev', index: 1 },
    { id: 'not-yet-loaded', index: undefined },
  ])(
    'reads the viewport only on open and anchors $id without fetching older turns',
    async ({ id, index }) => {
      const getCurrentTurnId = jest.fn(() => id);
      const navigator: ChatTurnNavigator = {
        ...createNavigator('reading'),
        read: jest.fn(async () => ({
          items: [
            { id: 'turn-newest', preview: 'Newest' },
            { id: 'turn-prev', preview: 'Previous' },
          ],
          next: { revision: 'rev' as HistoryVersion, cursor: 'older' },
        })),
      };
      act(() => {
        renderer = create(
          <QueryClientProvider client={queryClient}>
            <ChatTurnDirectory
              bottomAccessoryHeight={zeroAccessoryHeight}
              contentBottomInset={16}
              contentTopInset={96}
              getCurrentTurnId={getCurrentTurnId}
              keyboardOffset={0}
              navigator={navigator}
              scrollProgress={mockCreateSharedValue(1)}
              scrollToMessage={jest.fn(async () => true)}
            />
          </QueryClientProvider>,
        );
      });
      expect(getCurrentTurnId).not.toHaveBeenCalled();
      act(() =>
        renderer!.root.findByProps({ testID: 'chat-turn-directory-trigger' }).props.onPress(),
      );
      await act(settle);
      const list = renderer!.root.findByType(LegendList);
      expect(getCurrentTurnId).toHaveBeenCalledTimes(1);
      expect(navigator.read).toHaveBeenCalledTimes(1);
      expect(list.props.initialScrollAtEnd).toBe(index === undefined);
      expect(list.props.initialScrollIndex).toEqual(
        index === undefined ? undefined : { index, viewPosition: 0.5 },
      );
      expect(
        findTurnRows(renderer!).filter((row) => row.props.accessibilityState?.selected),
      ).toHaveLength(index === undefined ? 0 : 1);
    },
  );

  test('orders turns chronologically from top to bottom with dynamic height and remote prepend pagination', async () => {
    const localScrollProgress = mockCreateSharedValue(0.5);
    const localNavigator = createNavigator('local:ordered');

    act(() => {
      renderer = create(
        <QueryClientProvider client={queryClient}>
          <ChatTurnDirectory
            bottomAccessoryHeight={zeroAccessoryHeight}
            contentBottomInset={16}
            contentTopInset={96}
            keyboardOffset={0}
            navigator={localNavigator}
            scrollProgress={localScrollProgress}
            scrollToMessage={jest.fn(async () => true)}
          />
        </QueryClientProvider>,
      );
    });

    act(() => {
      renderer!.root.findByProps({ testID: 'chat-turn-directory-trigger' }).props.onPress();
    });
    await act(settle);

    const localList = () => renderer!.root.findByType(LegendList);
    expect(localList().props.initialScrollAtEnd).toBe(true);
    expect(localList().props.maintainVisibleContentPosition).toEqual({
      data: true,
      shouldRestorePosition: expect.any(Function),
    });
    expect(localList().props.style).toMatchObject({ height: 100, maxHeight: 300 });

    // Pre-onLoad measurements from LegendList before rows mount must not change list height.
    act(() => {
      localList().props.onContentSizeChange(300, 136);
    });
    expect(localList().props.style).toMatchObject({ height: 100 });

    // Once loaded, the buffered measurement is applied and taller content expands up to 300.
    act(() => {
      localList().props.onLoad();
    });
    expect(localList().props.style).toMatchObject({ height: 136 });

    act(() => {
      localList().props.onContentSizeChange(300, 900);
    });
    expect(localList().props.style).toMatchObject({ height: 300 });

    const localRows = findTurnRows(renderer!);
    expect(localRows).toHaveLength(2);
    expect(localRows[0]!.findAllByType(Text).map((node) => node.props.children)).toEqual([
      '1',
      'Second question',
    ]);
    expect(localRows[1]!.findAllByType(Text).map((node) => node.props.children)).toEqual([
      '2',
      'First question',
    ]);

    await act(async () => {
      localRows[0]!.props.onPress();
      await settle();
    });
    expect(localScrollProgress.get()).toBe(0);

    act(() => {
      renderer!.root.findByProps({ testID: 'chat-turn-directory-trigger' }).props.onPress();
    });
    await act(settle);

    await act(async () => {
      findTurnRows(renderer!)[1]!.props.onPress();
      await settle();
    });
    expect(localScrollProgress.get()).toBe(1);

    const revision = 'rev-1' as HistoryVersion;
    const remoteRead = jest.fn(async (position?: HistoryPosition): Promise<ChatTurnPage> =>
      position?.cursor === 'older-cursor'
        ? { items: [{ id: 'turn-older', preview: 'Older remote question' }] }
        : {
            items: [
              { id: 'turn-newest', preview: 'Newest remote question' },
              { id: 'turn-prev', preview: 'Previous remote question' },
            ],
            next: { revision, cursor: 'older-cursor' },
          },
    );
    const remoteNavigator: ChatTurnNavigator = {
      scope: 'remote:ordered',
      queryKey: ['turns', 'remote:ordered', 'v1'],
      numbersFromLatest: true,
      read: remoteRead,
      jump: jest.fn(async () => 'restored' as const),
    };

    act(() => {
      renderer!.update(
        <QueryClientProvider client={queryClient}>
          <ChatTurnDirectory
            bottomAccessoryHeight={zeroAccessoryHeight}
            contentBottomInset={16}
            contentTopInset={96}
            keyboardOffset={0}
            navigator={remoteNavigator}
            scrollProgress={mockCreateSharedValue(1)}
            scrollToMessage={jest.fn(async () => true)}
          />
        </QueryClientProvider>,
      );
    });

    act(() => {
      renderer!.root.findByProps({ testID: 'chat-turn-directory-trigger' }).props.onPress();
    });
    await act(settle);

    const remoteList = () => renderer!.root.findByType(LegendList);
    expect(remoteList().props.initialScrollAtEnd).toBe(true);
    expect(remoteList().props.maintainVisibleContentPosition).toEqual({
      data: true,
      shouldRestorePosition: expect.any(Function),
    });
    expect(remoteList().props.ListHeaderComponent).toBeUndefined();
    expect(remoteList().props.onStartReached).toBeUndefined();
    expect(remoteList().props.data[0]).toEqual({ kind: 'load-more' });
    expect(remoteList().props.style).toMatchObject({ height: 148, maxHeight: 300 });

    const initialRemoteRows = findTurnRows(renderer!, 'chat.turns.rowFromLatest');
    expect(initialRemoteRows).toHaveLength(2);
    expect(initialRemoteRows[0]!.findAllByType(Text).map((node) => node.props.children)).toEqual([
      '−2',
      'Previous remote question',
    ]);
    expect(initialRemoteRows[1]!.findAllByType(Text).map((node) => node.props.children)).toEqual([
      '−1',
      'Newest remote question',
    ]);

    // Opening a short remote list at y=0 without user drag must not auto-fetch the older page.
    act(() => {
      remoteList().props.onLoad();
      remoteList().props.onScroll({
        nativeEvent: {
          contentOffset: { y: 0 },
          layoutMeasurement: { height: 148 },
        },
      });
    });
    await act(settle);
    expect(remoteRead).toHaveBeenCalledTimes(1);

    // On a scrollable (>300px) remote list, a continuous bottom-to-top drag must wait until crossing the 20% threshold.
    const scrollableItems = Array.from({ length: 8 }, (_, idx) => ({
      id: `turn-s${8 - idx}`,
      preview: `Scrollable question ${8 - idx}`,
    }));
    const scrollableRead = jest.fn(async (position?: HistoryPosition): Promise<ChatTurnPage> =>
      position?.cursor === 'older-scrollable'
        ? { items: [{ id: 'turn-s0', preview: 'Older scrollable question' }] }
        : {
            items: scrollableItems,
            next: { revision, cursor: 'older-scrollable' },
          },
    );
    const scrollableNavigator: ChatTurnNavigator = {
      scope: 'remote:scrollable',
      queryKey: ['turns', 'remote:scrollable', 'v1'],
      numbersFromLatest: true,
      read: scrollableRead,
      jump: jest.fn(async () => 'restored' as const),
    };

    act(() => {
      renderer!.update(
        <QueryClientProvider client={queryClient}>
          <ChatTurnDirectory
            bottomAccessoryHeight={zeroAccessoryHeight}
            contentBottomInset={16}
            contentTopInset={96}
            keyboardOffset={0}
            navigator={scrollableNavigator}
            scrollProgress={mockCreateSharedValue(1)}
            scrollToMessage={jest.fn(async () => true)}
          />
        </QueryClientProvider>,
      );
    });
    await act(settle);

    expect(remoteList().props.style).toMatchObject({ height: 300, maxHeight: 300 });
    await act(async () => {
      remoteList().props.onLoad();
      remoteList().props.onScrollBeginDrag();
      remoteList().props.onScroll({
        nativeEvent: {
          contentOffset: { y: 120 },
          layoutMeasurement: { height: 300 },
        },
      });
      await settle();
    });
    expect(scrollableRead).toHaveBeenCalledTimes(1);

    await act(async () => {
      remoteList().props.onScroll({
        nativeEvent: {
          contentOffset: { y: 40 },
          layoutMeasurement: { height: 300 },
        },
      });
      await settle();
    });

    expect(scrollableRead).toHaveBeenCalledTimes(2);
    expect(scrollableRead).toHaveBeenNthCalledWith(
      2,
      { revision: 'rev-1', cursor: 'older-scrollable' },
      expect.any(AbortSignal),
    );
    expect(remoteList().props.data[0]).toMatchObject({ kind: 'turn' });
    const paginatedRemoteRows = findTurnRows(renderer!);
    expect(paginatedRemoteRows).toHaveLength(9);
    expect(paginatedRemoteRows[0]!.findAllByType(Text).map((node) => node.props.children)).toEqual([
      '1',
      'Older scrollable question',
    ]);
    expect(paginatedRemoteRows[1]!.findAllByType(Text).map((node) => node.props.children)).toEqual([
      '2',
      'Scrollable question 1',
    ]);
    expect(paginatedRemoteRows[8]!.findAllByType(Text).map((node) => node.props.children)).toEqual([
      '9',
      'Scrollable question 8',
    ]);

    // Populate measuredListHeight on v1, then pre-seed v2 cache with a next page so queryKey
    // changes without going through isPending; React key={listKey} on ChatTurnDirectoryList must
    // still reset measuredListHeight, hasLoadedRef, and userScrolledRef.
    act(() => {
      remoteList().props.onContentSizeChange(300, 440);
    });
    expect(remoteList().props.style).toMatchObject({ height: 300, maxHeight: 300 });
    const v2Revision = 'rev-2' as HistoryVersion;
    const v2QueryKey = ['turns', 'remote:scrollable', 'v2'] as const;
    queryClient.setQueryData(v2QueryKey, {
      pages: [
        {
          items: [
            { id: 'turn-b', preview: 'Refreshed newest' },
            { id: 'turn-a', preview: 'Refreshed older' },
          ],
          next: { revision: v2Revision, cursor: 'v2-older' },
        },
      ],
      pageParams: [undefined],
    });
    const v2Read = jest.fn(async () => ({ items: [] }));
    const refreshedRemoteNavigator: ChatTurnNavigator = {
      ...scrollableNavigator,
      queryKey: v2QueryKey,
      read: v2Read,
    };
    act(() => {
      renderer!.update(
        <QueryClientProvider client={queryClient}>
          <ChatTurnDirectory
            bottomAccessoryHeight={zeroAccessoryHeight}
            contentBottomInset={16}
            contentTopInset={96}
            keyboardOffset={0}
            navigator={refreshedRemoteNavigator}
            scrollProgress={mockCreateSharedValue(1)}
            scrollToMessage={jest.fn(async () => true)}
          />
        </QueryClientProvider>,
      );
    });
    await act(settle);

    expect(remoteList().props.style).toMatchObject({ height: 148, maxHeight: 300 });
    act(() => {
      remoteList().props.onContentSizeChange(300, 180);
    });
    expect(remoteList().props.style).toMatchObject({ height: 148 });

    await act(async () => {
      remoteList().props.onLoad();
      remoteList().props.onScroll({
        nativeEvent: {
          contentOffset: { y: 0 },
          layoutMeasurement: { height: 180 },
        },
      });
      await settle();
    });
    expect(remoteList().props.style).toMatchObject({ height: 180 });
    expect(v2Read).not.toHaveBeenCalled();
  });

  test('renders scheduled task delivery turns with localized marker labels instead of noText', async () => {
    const navigator: ChatTurnNavigator = {
      scope: 'remote:scheduled',
      queryKey: ['turns', 'remote:scheduled'],
      read: jest.fn(async () => ({
        items: [
          {
            id: 'turn-named',
            preview: '',
            scheduledTask: { name: 'Daily Digest' },
          },
          { id: 'turn-unnamed', preview: '', scheduledTask: {} },
          { id: 'turn-empty', preview: '' },
        ],
      })),
      jump: jest.fn(async () => 'restored' as const),
    };

    act(() => {
      renderer = create(
        <QueryClientProvider client={queryClient}>
          <ChatTurnDirectory
            bottomAccessoryHeight={zeroAccessoryHeight}
            contentBottomInset={16}
            contentTopInset={96}
            keyboardOffset={0}
            navigator={navigator}
            scrollProgress={mockCreateSharedValue(1)}
            scrollToMessage={jest.fn(async () => true)}
          />
        </QueryClientProvider>,
      );
    });

    act(() => {
      renderer!.root.findByProps({ testID: 'chat-turn-directory-trigger' }).props.onPress();
    });
    await act(settle);

    const previews = findTurnRows(renderer!).map(
      (row) => row.findAllByType(Text)[1]!.props.children,
    );
    expect(previews).toEqual([
      'chat.turns.noText',
      'chat.scheduledTaskMarker.unnamed',
      'chat.scheduledTaskMarker.named',
    ]);
  });
});
