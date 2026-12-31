import {
  useMessageListDisclosureToggle,
  useMessageListLiveTailVisible,
} from '@cherrystudio/ui/layout';
import type { LegendListRef } from '@legendapp/list/react-native';
import { createRef, type ReactNode, type Ref } from 'react';
import { Platform, Pressable, Text, type LayoutChangeEvent } from 'react-native';
import {
  KeyboardController,
  useGenericKeyboardHandler,
  useReanimatedKeyboardAnimation,
} from 'react-native-keyboard-controller';
import type { SharedValue } from 'react-native-reanimated';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { MarkdownTextConfigProvider } from '@/frontend/components/MarkdownText';
import { cacheService } from '@/frontend/data/CacheService';

import { MessageList } from '../../MessageList';
import type { MessageListHandle, MessageListItem, MessageListProps } from '../../types';

type MockLegendListProps = {
  ListFooterComponent?: ReactNode;
  anchoredEndSpace?: unknown;
  applyWorkaroundForContentInsetHitTestBug?: boolean;
  contentContainerStyle?: { paddingBottom?: number; paddingTop?: number };
  contentInsetEndAdjustment?: SharedValue<number>;
  data?: readonly MessageListItem[];
  dataKey?: string;
  drawDistance?: number;
  extraData?: unknown;
  freeze?: unknown;
  getItemType?: (item: MessageListItem) => string;
  initialScrollAtEnd?: boolean;
  itemsAreEqual?: (previous: MessageListItem, next: MessageListItem) => boolean;
  keyboardDismissMode?: string;
  style?: unknown;
  keyboardShouldPersistTaps?: string;
  keyboardLiftBehavior?: string;
  keyboardOffset?: number;
  keyExtractor?: (item: MessageListItem) => string;
  maintainScrollAtEnd?: unknown;
  maintainVisibleContentPosition?: unknown;
  onContentSizeChange?: (width: number, height: number) => void;
  onLayout?: (event: LayoutChangeEvent) => void;
  onLoad?: () => void;
  onMomentumScrollBegin?: () => void;
  onMomentumScrollEnd?: () => void;
  onScroll?: (event: never) => void;
  onScrollBeginDrag?: () => void;
  onScrollEndDrag?: () => void;
  onStartReached?: () => void;
  onTouchStart?: () => void;
  recycleItems?: boolean;
  ref?: Ref<LegendListRef>;
  renderItem?: (info: { extraData?: unknown; index: number; item: MessageListItem }) => ReactNode;
  sharedValues?: { scrollOffset: SharedValue<number> };
  showsVerticalScrollIndicator?: boolean;
};

let mockLatestListProps: MockLegendListProps | undefined;
let mockListMounts = 0;
let mockScrollBoundaryMounts = 0;
const mockKeyboardDismiss = KeyboardController.dismiss as jest.MockedFunction<
  typeof KeyboardController.dismiss
>;
const mockUseKeyboardHandler = jest.mocked(useGenericKeyboardHandler);
const mockUseKeyboardAnimation = jest.mocked(useReanimatedKeyboardAnimation);
let mockKeyboardHandlers: Parameters<typeof useGenericKeyboardHandler>[0];
let mockKeyboardHeight: SharedValue<number>;
let mockKeyboardProgress: SharedValue<number>;
const mockListScrollToEnd = jest.fn(
  async (_options?: { animated?: boolean }): Promise<void> => undefined,
);
const mockListScrollToIndex = jest.fn(async () => undefined);
const mockListScrollToOffset = jest.fn(async () => undefined);
const mockScrollTo = jest.fn();
let mockPendingUI: (() => void)[] | undefined;
let mockPendingRN: (() => void)[] | undefined;
const mockFollowSpring = jest.fn((target: number) => target);
const mockScroller = {};
let mockReducedMotion = false;
let mockListState = {
  contentLength: 900,
  endBuffered: 2,
  isAtEnd: true,
  positionAtIndex: (index: number) => index * 200,
  scroll: 500,
  scrollLength: 400,
  sizeAtIndex: (_index: number): number | undefined => 200,
  start: 2,
  startBuffered: 0,
};

function scrollEvent() {
  return { nativeEvent: { contentOffset: { x: 0, y: mockListState.scroll } } } as never;
}

const mockListen = jest.fn((_event: string, _notify: (keys: string[]) => void) => jest.fn());
const mockLegendListRef = {
  getNativeScrollRef: () => mockScroller,
  getState: () => {
    const data = mockLatestListProps?.data ?? [];
    return { ...mockListState, data, listen: mockListen };
  },
  scrollToEnd: mockListScrollToEnd,
  scrollToIndex: mockListScrollToIndex,
  scrollToOffset: mockListScrollToOffset,
} as unknown as LegendListRef;

function mockCreateSharedValue<T>(initial: T): SharedValue<T> {
  const shared = {
    get: () => shared.value,
    set: (next: T) => {
      shared.value = next;
    },
    value: initial,
  };
  return shared as unknown as SharedValue<T>;
}

let mockScrollButtonProps:
  | {
      bottomAccessoryHeight?: SharedValue<number>;
      isAtBottom: boolean;
      onPress: () => void;
    }
  | undefined;
type MockAnimatedReaction = {
  prepare: () => unknown;
  previous?: unknown;
  react: (current: unknown, previous: unknown) => void;
};
let mockAnimatedReactions: MockAnimatedReaction[] = [];

function flushAnimatedReactions() {
  for (const reaction of mockAnimatedReactions) {
    const current = reaction.prepare();
    reaction.react(current, reaction.previous ?? null);
    reaction.previous = current;
  }
}

jest.mock('@legendapp/list/keyboard', () => {
  const { Fragment } = jest.requireActual('react');
  const { useLayoutEffect } = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');

  return {
    KeyboardAwareLegendList: (props: MockLegendListProps) => {
      mockLatestListProps = props;
      useLayoutEffect(() => {
        mockListMounts += 1;
      }, []);
      const listRef = props.ref;
      useLayoutEffect(() => {
        if (typeof listRef === 'function') {
          listRef(mockLegendListRef);
        } else if (listRef) {
          listRef.current = mockLegendListRef;
        }
        return () => {
          if (typeof listRef === 'function') {
            listRef(null);
          } else if (listRef) {
            listRef.current = null;
          }
        };
      }, [listRef]);

      return (
        <View testID="message-list">
          {props.data?.map((item, index) => (
            <Fragment key={props.keyExtractor?.(item) ?? item.id}>
              {props.renderItem?.({ extraData: props.extraData, index, item })}
            </Fragment>
          ))}
          {props.ListFooterComponent}
        </View>
      );
    },
  };
});

const mockLocateText = jest.fn();
jest.mock('@test/cherry-ui/message-selection', () => ({
  locateMessageText: (...args: unknown[]) => mockLocateText(...args),
}));

jest.mock('@test/cherry-ui/scroll-interaction', () =>
  jest.requireActual('@test/cherry-ui').forward('ScrollInteractionBoundary'),
);
jest.mock('@test/cherry-ui/scroll-to-bottom-button', () =>
  jest.requireActual('@test/cherry-ui').forward('ScrollToBottomButton'),
);

jest.mock('@cherrystudio/ui/components', () => ({
  TranscriptList: jest.requireActual('@cherrystudio/ui/components').TranscriptList,
  Glyph: jest.requireActual('@cherrystudio/ui/components').Glyph,

  BackgroundPressExclusion: ({ children }: { children?: React.ReactNode }) => children,
  MarkdownStyleProvider: ({ children }: { children?: React.ReactNode }) => children,
  ScrollInteractionBoundary: ({
    children,
    ...handlers
  }: {
    children: (handlers: Record<string, unknown>) => ReactNode;
  }) => {
    const React = jest.requireActual<typeof import('react')>('react');
    React.useEffect(() => {
      mockScrollBoundaryMounts += 1;
    }, []);
    return children(handlers);
  },
  ScrollToBottomButton: (props: {
    bottomAccessoryHeight?: SharedValue<number>;
    isAtBottom: boolean;
    onPress: () => void;
  }) => {
    mockScrollButtonProps = props;
    return null;
  },
  scrollToBottomButtonSize: 40,
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => `translated:${key}` }),
}));
jest.mock('@/frontend/data/hooks', () => ({ usePreference: () => [0] }));
jest.mock('@/frontend/appShell/filePreview', () => ({ useInlineImagePreview: () => jest.fn() }));

jest.mock('@/shared/core/logger/LoggerService', () => ({
  loggerService: {
    withContext: () => ({ debug: jest.fn() }),
  },
}));

jest.mock('react-native-worklets', () => ({
  createSynchronizable: jest.requireActual('react-native-worklets/src/mock').createSynchronizable,
  scheduleOnRN: (callback: (...args: unknown[]) => void, ...args: unknown[]) => {
    if (mockPendingRN) mockPendingRN.push(() => callback(...args));
    else callback(...args);
  },
  scheduleOnUI: (callback: (...args: unknown[]) => void, ...args: unknown[]) => {
    if (mockPendingUI) mockPendingUI.push(() => callback(...args));
    else callback(...args);
  },
}));

jest.mock('@cherrystudio/ui/motion', () => ({ spring: { settle: {} } }));
jest.mock('@cherrystudio/ui/motion-preferences', () => ({
  useLiveReducedMotion: () => mockReducedMotion,
}));

jest.mock('react-native-reanimated', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  return {
    __esModule: true,
    default: { View: jest.requireActual('react-native').View },
    useAnimatedRef: () =>
      React.useMemo(() => {
        const ref = (view: object) => {
          ref.current = view;
        };
        ref.current = null as object | null;
        return ref;
      }, []),
    scrollTo: (...args: unknown[]) => mockScrollTo(...args),
    withSpring: (target: number) => mockFollowSpring(target),
    useAnimatedReaction: (
      prepare: MockAnimatedReaction['prepare'],
      react: MockAnimatedReaction['react'],
    ) => {
      const reactionRef = React.useRef<MockAnimatedReaction | null>(null);
      if (reactionRef.current) {
        reactionRef.current.prepare = prepare;
        reactionRef.current.react = react;
      } else {
        reactionRef.current = { prepare, react };
        mockAnimatedReactions.push(reactionRef.current);
      }
    },
    useDerivedValue: <T,>(factory: () => T) => {
      const factoryRef = React.useRef(factory);
      factoryRef.current = factory;
      const derivedRef = React.useRef({
        get: () => factoryRef.current(),
        get value() {
          return factoryRef.current();
        },
      });
      return derivedRef.current;
    },
    useSharedValue: <T,>(initial: T) => {
      const ref = React.useRef<SharedValue<T> | null>(null);
      ref.current ??= mockCreateSharedValue(initial);
      return ref.current;
    },
  };
});

const mockRenderMessage = jest.fn((_message: MessageListItem) => null);

function DisclosureToggleProbe() {
  const onPress = useMessageListDisclosureToggle();
  return <Pressable onPress={onPress} testID="disclosure-toggle-probe" />;
}

function createMessage(id: string, role: MessageListItem['role']): MessageListItem {
  return {
    data: { parts: [{ text: id, type: 'text' }] },
    id,
    role,
    status: role === 'assistant' ? 'pending' : 'success',
  };
}

function listProps(
  messages: readonly MessageListItem[],
  overrides: Partial<MessageListProps> = {},
): MessageListProps {
  return {
    contentBottomInset: 80,
    contentTopInset: 44,
    dataKey: 'session-1',
    keyboardOffset: 26,
    messages,
    onLoadOlder: jest.fn(async () => undefined),
    renderMessage: mockRenderMessage,
    ...overrides,
  };
}

function layoutEvent(height: number, width = 390): LayoutChangeEvent {
  return {
    nativeEvent: { layout: { height, width, x: 0, y: 0 } },
  } as LayoutChangeEvent;
}

function LiveTailProbe() {
  return <Text testID="live-tail-probe">{String(useMessageListLiveTailVisible(true))}</Text>;
}

describe('MessageList scroll-controller ownership', () => {
  let renderer: ReactTestRenderer | undefined;
  let frameCallbacks: Map<number, FrameRequestCallback>;
  let nextFrameId: number;
  let requestAnimationFrameSpy: jest.SpyInstance;
  let cancelAnimationFrameSpy: jest.SpyInstance;
  let dateNowSpy: jest.SpyInstance | undefined;

  const flushAnimationFrames = () => {
    const callbacks = [...frameCallbacks.values()];
    frameCallbacks.clear();
    callbacks.forEach((callback) => callback(0));
  };

  const loadList = async () => {
    await act(async () => {
      mockLatestListProps?.onLoad?.();
      await Promise.resolve();
    });
    act(flushAnimationFrames);
  };

  beforeAll(() => {
    // The Worklets mock replaces requestAnimationFrame on its first import.
    // Load it before each test takes control of the frame queue.
    jest.requireMock('react-native-worklets');
  });

  beforeEach(() => {
    jest.clearAllMocks();
    cacheService.set('chat.scroll_anchor.session-1', null);
    mockAnimatedReactions = [];
    mockReducedMotion = false;
    mockLatestListProps = undefined;
    mockListMounts = 0;
    mockScrollBoundaryMounts = 0;
    mockScrollButtonProps = undefined;
    mockKeyboardHeight = mockCreateSharedValue(0);
    mockKeyboardProgress = mockCreateSharedValue(0);
    mockUseKeyboardAnimation.mockReturnValue({
      height: mockKeyboardHeight,
      progress: mockKeyboardProgress,
    });
    mockUseKeyboardHandler.mockImplementation((handlers) => {
      mockKeyboardHandlers = handlers;
    });
    mockListState = {
      ...mockListState,
      contentLength: 900,
      endBuffered: 2,
      isAtEnd: true,
      positionAtIndex: (index: number) => index * 200,
      scroll: 500,
      scrollLength: 400,
      sizeAtIndex: () => 200,
      start: 2,
      startBuffered: 0,
    };
    frameCallbacks = new Map();
    nextFrameId = 1;
    requestAnimationFrameSpy = jest
      .spyOn(global, 'requestAnimationFrame')
      .mockImplementation((callback) => {
        const id = nextFrameId++;
        frameCallbacks.set(id, callback);
        return id;
      });
    cancelAnimationFrameSpy = jest
      .spyOn(global, 'cancelAnimationFrame')
      .mockImplementation((id) => {
        if (id != null) {
          frameCallbacks.delete(id);
        }
      });
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    dateNowSpy?.mockRestore();
    dateNowSpy = undefined;
    cancelAnimationFrameSpy.mockRestore();
    requestAnimationFrameSpy.mockRestore();
  });

  test('keeps equivalent rows while accepting citation and display updates at the same id', () => {
    const row: MessageListItem = {
      ...createMessage('assistant-1', 'assistant'),
      revision: 'same-revision',
      data: { parts: [{ type: 'text', text: 'Answer' }] },
    };
    act(() => {
      renderer = create(<MessageList {...listProps([row])} />);
    });
    const compare = mockLatestListProps?.itemsAreEqual;
    if (!compare) throw new Error('MessageList did not supply its row equality function');
    expect(compare(row, { ...row, data: { parts: [{ type: 'text', text: 'Answer' }] } })).toBe(
      true,
    );
    expect(compare(row, { ...row, status: 'paused' })).toBe(false);
    expect(
      compare(row, {
        ...row,
        data: { ...row.data, citationSources: [{ id: '1', title: 'Late source' }] },
      }),
    ).toBe(false);
    expect(compare(row, { ...row, data: { parts: [{ type: 'text', text: 'Edited' }] } })).toBe(
      false,
    );
  });

  test('uses one runtime without competing initial, anchor, or maintain-end writers', async () => {
    const messages = [createMessage('user-1', 'user'), createMessage('assistant-1', 'assistant')];
    const onReady = jest.fn();
    act(() => {
      renderer = create(<MessageList {...listProps(messages, { onReady })} />);
    });

    expect(mockLatestListProps).toMatchObject({
      dataKey: 'session-1',
      drawDistance: 80,
      keyboardLiftBehavior: 'never',
      maintainVisibleContentPosition: { data: true },
      recycleItems: false,
    });
    expect(mockLatestListProps?.anchoredEndSpace).toBeUndefined();
    expect(mockLatestListProps?.initialScrollAtEnd).toBeUndefined();
    expect(mockLatestListProps?.maintainScrollAtEnd).toBeUndefined();

    await loadList();

    expect(mockListScrollToEnd).toHaveBeenCalledTimes(1);
    expect(mockListScrollToEnd).toHaveBeenCalledWith({ animated: false });
    expect(mockLatestListProps?.keyboardLiftBehavior).toBe('persistent');
    expect(onReady).toHaveBeenCalledTimes(1);
  });

  test('clears an existing anchor once and skips following scroll events without reading the clock or list', async () => {
    const key = 'chat.scroll_anchor.session-1';
    cacheService.set(key, { key: 'assistant-1', offset: 24 });
    const set = jest.spyOn(cacheService, 'set');
    const getState = jest.spyOn(mockLegendListRef, 'getState');
    try {
      act(() => {
        renderer = create(
          <MessageList
            {...listProps([createMessage('assistant-1', 'assistant')], {
              initialScrollTarget: 'end',
            })}
          />,
        );
      });
      await loadList();
      expect(set).toHaveBeenCalledTimes(1);
      expect(set).toHaveBeenCalledWith(key, null);
      expect(cacheService.get(key)).toBeNull();

      getState.mockClear();
      dateNowSpy = jest.spyOn(Date, 'now');
      for (let i = 0; i < 3; i++) mockLatestListProps?.onScroll?.(scrollEvent());
      expect(dateNowSpy).not.toHaveBeenCalled();
      expect(getState).not.toHaveBeenCalled();
      expect(set).toHaveBeenCalledTimes(1);
    } finally {
      getState.mockRestore();
      set.mockRestore();
    }
  });

  test('does not reread duplicate offsets or rewrite an unchanged reading anchor', async () => {
    const key = 'chat.scroll_anchor.session-1';
    act(() => {
      renderer = create(<MessageList {...listProps([createMessage('user-1', 'user')])} />);
    });
    await loadList();
    mockListState = { ...mockListState, scroll: 36, start: 0 };
    dateNowSpy = jest.spyOn(Date, 'now').mockReturnValue(1_000);
    const set = jest.spyOn(cacheService, 'set');
    const getState = jest.spyOn(mockLegendListRef, 'getState');
    try {
      const scroll = () => mockLatestListProps?.onScroll?.(scrollEvent());
      act(() => {
        mockLatestListProps?.onScrollBeginDrag?.();
        scroll();
      });
      expect(set).toHaveBeenCalledWith(key, { key: 'user-1', offset: 36 });
      dateNowSpy.mockReturnValue(2_000);
      scroll();
      expect(getState).toHaveBeenCalledTimes(1);
      // The item and viewport both move one point, leaving the same reading anchor.
      const { positionAtIndex } = mockListState;
      mockListState = {
        ...mockListState,
        scroll: 37,
        positionAtIndex: (i) => positionAtIndex(i) + 1,
      };
      scroll();
      expect(getState).toHaveBeenCalledTimes(2);
      act(() => mockLatestListProps?.onScrollEndDrag?.());
      expect(set).toHaveBeenCalledTimes(1);
    } finally {
      getState.mockRestore();
      set.mockRestore();
    }
  });

  test('samples moving offsets about every 40 ms and captures drag and momentum ends immediately', async () => {
    const key = 'chat.scroll_anchor.session-1';
    act(() => {
      renderer = create(<MessageList {...listProps([createMessage('user-1', 'user')])} />);
    });
    await loadList();
    dateNowSpy = jest.spyOn(Date, 'now');
    const getState = jest.spyOn(mockLegendListRef, 'getState');
    const scrollAt = (elapsed: number, offset: number) => {
      dateNowSpy!.mockReturnValue(1_000 + elapsed);
      mockListState = { ...mockListState, scroll: offset, start: 0 };
      act(() => mockLatestListProps?.onScroll?.(scrollEvent()));
    };
    try {
      act(() => mockLatestListProps?.onScrollBeginDrag?.());
      scrollAt(0, 20);
      scrollAt(16, 40);
      scrollAt(32, 60);
      expect(getState).toHaveBeenCalledTimes(1);
      scrollAt(48, 80);
      expect(getState).toHaveBeenCalledTimes(2);
      expect(cacheService.get(key)).toEqual({ key: 'user-1', offset: 20 });

      scrollAt(64, 100);
      expect(getState).toHaveBeenCalledTimes(2);
      act(() => mockLatestListProps?.onScrollEndDrag?.());
      expect(cacheService.get(key)).toEqual({ key: 'user-1', offset: 100 });

      act(() => mockLatestListProps?.onMomentumScrollBegin?.());
      getState.mockClear();
      scrollAt(80, 120);
      expect(getState).not.toHaveBeenCalled();
      act(() => mockLatestListProps?.onMomentumScrollEnd?.());
      expect(cacheService.get(key)).toEqual({ key: 'user-1', offset: 120 });
    } finally {
      getState.mockRestore();
    }
  });

  test('snapshots only measured buffered rows in scroll content coordinates', () => {
    const ref = createRef<MessageListHandle>();
    const messages = Array.from({ length: 7 }, (_, index) => createMessage(`row-${index}`, 'user'));
    const positionAtIndex = jest.fn((index: number) => (index === 3 ? NaN : index * 200));
    mockListState = {
      ...mockListState,
      startBuffered: 1,
      endBuffered: 5,
      scroll: 245,
      positionAtIndex,
      sizeAtIndex: (index) => [200, 180, undefined, 200, 0, 250][index],
    };
    act(() => {
      renderer = create(<MessageList {...listProps(messages, { ref })} />);
    });
    expect(ref.current?.getVisibleRowSnapshot?.()).toEqual({
      dataKey: 'session-1',
      scrollOffset: 245,
      viewportHeight: 400,
      rows: [
        { id: 'row-1', top: 256, bottom: 436 },
        { id: 'row-5', top: 1056, bottom: 1306 },
      ],
    });
    expect(positionAtIndex.mock.calls.flat()).toEqual([1, 2, 3, 4, 5]);
  });

  test('captures an unsampled scroll offset when the list unmounts mid-drag', async () => {
    const key = 'chat.scroll_anchor.session-1';
    act(() => {
      renderer = create(<MessageList {...listProps([createMessage('user-1', 'user')])} />);
    });
    await loadList();
    dateNowSpy = jest.spyOn(Date, 'now').mockReturnValue(1_000);
    mockListState = { ...mockListState, scroll: 25, start: 0 };
    act(() => {
      mockLatestListProps?.onScrollBeginDrag?.();
      mockLatestListProps?.onScroll?.(scrollEvent());
    });
    dateNowSpy.mockReturnValue(1_016);
    mockListState = { ...mockListState, scroll: 60 };
    act(() => mockLatestListProps?.onScroll?.(scrollEvent()));
    expect(cacheService.get(key)).toEqual({ key: 'user-1', offset: 25 });

    act(() => renderer?.unmount());
    renderer = undefined;
    expect(cacheService.get(key)).toEqual({ key: 'user-1', offset: 60 });
  });

  test('waits for history readiness before restoring the viewport', async () => {
    const messages = [createMessage('user-1', 'user')];
    act(() => {
      renderer = create(<MessageList {...listProps(messages, { initialLayoutReady: false })} />);
    });
    await loadList();
    expect(mockListScrollToEnd).not.toHaveBeenCalled();

    await act(async () => {
      renderer?.update(<MessageList {...listProps(messages, { initialLayoutReady: true })} />);
      await Promise.resolve();
    });
    act(flushAnimationFrames);

    expect(mockListScrollToEnd).toHaveBeenCalledWith({ animated: false });
  });

  test('reveals regenerated history when the entering turn arrives before layout is ready', async () => {
    const messages = [createMessage('history', 'assistant')];
    const onReady = jest.fn();
    // Android emits no completion event for an animated scroll whose target
    // is already reached. Initial placement behind the cover must still finish.
    mockListScrollToEnd.mockImplementation((options?: { animated?: boolean }) =>
      options?.animated ? new Promise<void>(() => undefined) : Promise.resolve(),
    );
    try {
      act(() => {
        renderer = create(
          <MessageList {...listProps(messages, { initialLayoutReady: false, onReady })} />,
        );
      });
      await loadList();
      const regenerated = [...messages, createMessage('regenerated-user', 'user')];
      act(() => {
        renderer?.update(
          <MessageList
            {...listProps(regenerated, {
              enteringMessageId: 'regenerated-user',
              initialLayoutReady: false,
              onReady,
            })}
          />,
        );
      });
      await act(async () => {
        renderer?.update(
          <MessageList
            {...listProps(regenerated, {
              enteringMessageId: 'regenerated-user',
              initialLayoutReady: true,
              onReady,
            })}
          />,
        );
      });
      act(flushAnimationFrames);
      expect(onReady).toHaveBeenCalledTimes(1);
      expect(mockListScrollToEnd).toHaveBeenCalledWith({ animated: false });
      expect(mockLatestListProps?.keyboardLiftBehavior).toBe('persistent');
      mockListScrollToEnd.mockClear();
      mockListState = { ...mockListState, contentLength: 1_200, isAtEnd: false };
      act(() => mockLatestListProps?.onContentSizeChange?.(390, 1_200));
      act(flushAnimationFrames);
      expect(mockListScrollToEnd).toHaveBeenCalledTimes(1);
      expect(mockListScrollToEnd).toHaveBeenCalledWith({ animated: false });

      mockListScrollToEnd.mockClear();
      act(() => {
        mockLatestListProps?.onScrollBeginDrag?.();
        mockLatestListProps?.onContentSizeChange?.(390, 1_300);
      });
      act(flushAnimationFrames);
      expect(mockListScrollToEnd).not.toHaveBeenCalled();
      expect(mockLatestListProps?.keyboardLiftBehavior).toBe('never');
    } finally {
      mockListScrollToEnd.mockImplementation(async () => undefined);
    }
  });

  test('lets a committed drag cancel mount-time restoration', async () => {
    const messages = [createMessage('user-1', 'user')];
    const onReady = jest.fn();
    act(() => {
      renderer = create(
        <MessageList {...listProps(messages, { initialLayoutReady: false, onReady })} />,
      );
    });
    await loadList();

    act(() => {
      mockLatestListProps?.onScrollBeginDrag?.();
      flushAnimationFrames();
    });

    expect(mockListScrollToEnd).not.toHaveBeenCalled();
    expect(onReady).toHaveBeenCalledTimes(1);
  });

  test('lets a stateless single-turn list bootstrap at the end without a second scroll', async () => {
    const messages = [createMessage('user-1', 'user')];
    const { dataKey: _dataKey, ...statelessProps } = listProps(messages);
    act(() => {
      renderer = create(<MessageList {...statelessProps} />);
    });

    expect(mockLatestListProps?.initialScrollAtEnd).toBe(true);
    await loadList();
    expect(mockListScrollToEnd).not.toHaveBeenCalled();
  });

  test('restores a saved semantic row anchor instead of a raw pixel offset', async () => {
    const messages = [
      createMessage('user-1', 'user'),
      createMessage('assistant-1', 'assistant'),
      createMessage('user-2', 'user'),
    ];
    cacheService.set('chat.scroll_anchor.session-1', { key: 'assistant-1', offset: 24 });
    act(() => {
      renderer = create(<MessageList {...listProps(messages)} />);
    });

    await loadList();

    expect(mockListScrollToIndex).toHaveBeenCalledWith({
      animated: false,
      index: 1,
      viewOffset: -24,
      viewPosition: 0,
    });
    expect(mockListScrollToEnd).not.toHaveBeenCalled();
  });

  test.each([
    ['the same dataKey', 'session-1'],
    ['no dataKey', undefined],
  ])('does not remount with %s when messages change', async (_label, dataKey) => {
    const messages = [createMessage('user-1', 'user')];
    act(() => {
      renderer = create(<MessageList {...listProps(messages, { dataKey })} />);
    });
    await loadList();
    expect(mockListMounts).toBe(1);
    expect(mockScrollBoundaryMounts).toBe(1);

    act(() => {
      renderer?.update(<MessageList {...listProps([...messages], { dataKey })} />);
    });

    expect(mockListMounts).toBe(1);
    expect(mockScrollBoundaryMounts).toBe(1);
  });

  test('waits for the switched list instance to load before restoring its anchor', async () => {
    const firstMessages = [createMessage('user-1', 'user')];
    act(() => {
      renderer = create(<MessageList {...listProps(firstMessages)} />);
    });
    await loadList();
    expect(mockListMounts).toBe(1);
    const loadPreviousList = mockLatestListProps?.onLoad;
    mockListScrollToEnd.mockClear();
    mockListScrollToIndex.mockClear();

    const nextMessages = [
      createMessage('user-2', 'user'),
      createMessage('assistant-2', 'assistant'),
    ];
    cacheService.set('chat.scroll_anchor.session-2', { key: 'assistant-2', offset: 18 });
    act(() => {
      renderer?.update(<MessageList {...listProps(nextMessages, { dataKey: 'session-2' })} />);
    });

    act(() => loadPreviousList?.());
    expect(mockListScrollToIndex).not.toHaveBeenCalled();
    expect(mockListScrollToEnd).not.toHaveBeenCalled();
    await loadList();

    expect(mockListScrollToIndex).toHaveBeenCalledWith({
      animated: false,
      index: 1,
      viewOffset: -18,
      viewPosition: 0,
    });
    expect(mockLatestListProps?.dataKey).toBe('session-2');
    expect(mockListMounts).toBe(2);
    expect(mockScrollBoundaryMounts).toBe(2);
  });

  test('follows the new conversation without waiting for the previous scroll to finish', async () => {
    let finishPrevious!: () => void;
    mockListScrollToEnd.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishPrevious = resolve;
        }),
    );
    act(() => {
      renderer = create(<MessageList {...listProps([createMessage('first', 'assistant')])} />);
    });
    await loadList();
    act(() => {
      renderer?.update(
        <MessageList {...listProps([createMessage('second', 'assistant')], { dataKey: 'next' })} />,
      );
    });
    await loadList();
    mockListState.contentLength = 1_200;
    act(() => mockLatestListProps?.onContentSizeChange?.(390, 1_200));
    act(flushAnimationFrames);
    act(flushAnimatedReactions);
    expect(mockScrollTo).toHaveBeenLastCalledWith(expect.anything(), 0, 800, false);

    requestAnimationFrameSpy.mockClear();
    await act(async () => finishPrevious());
    expect(requestAnimationFrameSpy).not.toHaveBeenCalled();
  });

  test('reveals a settled empty window without onLoad or an explicit target success', async () => {
    const onReady = jest.fn();
    const onTargetRestored = jest.fn();
    act(() => {
      renderer = create(<MessageList {...listProps([createMessage('user-1', 'user')])} />);
    });
    await loadList();
    mockListScrollToEnd.mockClear();

    act(() => {
      renderer?.update(
        <MessageList
          {...listProps([], {
            dataKey: 'empty-window',
            initialLayoutReady: false,
            initialScrollTarget: { messageId: 'missing' },
            onReady,
            onTargetRestored,
          })}
        />,
      );
    });
    act(flushAnimationFrames);
    expect(onReady).not.toHaveBeenCalled();

    act(() => {
      renderer?.update(
        <MessageList
          {...listProps([], {
            dataKey: 'empty-window',
            initialScrollTarget: { messageId: 'missing' },
            onReady,
            onTargetRestored,
          })}
        />,
      );
    });
    act(flushAnimationFrames);
    expect(onReady).toHaveBeenCalledTimes(1);
    expect(onTargetRestored).not.toHaveBeenCalled();
    expect(mockListScrollToIndex).not.toHaveBeenCalled();
    expect(mockListScrollToEnd).not.toHaveBeenCalled();
  });

  test.each([false, true])(
    'remounts a switched exact window and reports only a fulfilled scroll (%s rejected)',
    async (rejected) => {
      const onTargetRestored = jest.fn();
      act(() => {
        renderer = create(
          <MessageList {...listProps([createMessage('user-1', 'user')], { onTargetRestored })} />,
        );
      });
      await loadList();
      expect(mockListMounts).toBe(1);

      let finish!: () => void;
      mockListScrollToIndex.mockImplementationOnce(
        () =>
          new Promise<undefined>((resolve, reject) => {
            finish = () => (rejected ? reject(new Error('scroll failed')) : resolve(undefined));
          }),
      );
      act(() => {
        renderer?.update(
          <MessageList
            {...listProps([createMessage('source', 'user')], {
              dataKey: 'exact-window',
              initialScrollTarget: { messageId: 'source' },
              onTargetRestored,
            })}
          />,
        );
      });

      expect(mockListMounts).toBe(2);
      expect(mockListScrollToIndex).not.toHaveBeenCalled();
      await loadList();
      expect(mockListScrollToIndex).toHaveBeenCalledWith({
        animated: false,
        index: 0,
        viewOffset: 44,
        viewPosition: 0,
      });
      expect(onTargetRestored).not.toHaveBeenCalled();

      await act(async () => {
        finish();
        await Promise.resolve();
        flushAnimationFrames();
      });

      expect(onTargetRestored.mock.calls).toEqual(
        rejected ? [] : [[{ dataKey: 'exact-window', messageId: 'source' }]],
      );
    },
  );

  test.each([false, true])(
    'reports exact target only after a fulfilled scroll (%s rejected)',
    async (rejected) => {
      const onTargetRestored = jest.fn();
      if (rejected) mockListScrollToIndex.mockRejectedValueOnce(new Error('scroll failed'));
      act(() => {
        renderer = create(
          <MessageList
            {...listProps([createMessage('source', 'user')], {
              initialScrollTarget: { messageId: 'source' },
              onTargetRestored,
            })}
          />,
        );
      });
      await loadList();
      expect(onTargetRestored.mock.calls).toEqual(
        rejected ? [] : [[{ dataKey: 'session-1', messageId: 'source' }]],
      );
    },
  );

  test('user takeover invalidates a pending exact scroll success', async () => {
    let finish!: () => void;
    mockListScrollToIndex.mockImplementationOnce(
      () =>
        new Promise<undefined>((resolve) => {
          finish = () => resolve(undefined);
        }),
    );
    const onTargetRestored = jest.fn();
    act(() => {
      renderer = create(
        <MessageList
          {...listProps([createMessage('source', 'user')], {
            initialScrollTarget: { messageId: 'source' },
            onTargetRestored,
          })}
        />,
      );
    });
    await loadList();
    await act(async () => {
      mockLatestListProps?.onScrollBeginDrag?.();
      finish();
      await Promise.resolve();
      flushAnimationFrames();
    });
    expect(onTargetRestored).not.toHaveBeenCalled();
  });

  test('a target removed while its scroll is pending cannot report a successful restore', async () => {
    let finish!: () => void;
    mockListScrollToIndex.mockImplementationOnce(
      () =>
        new Promise<undefined>((resolve) => {
          finish = () => resolve(undefined);
        }),
    );
    const onTargetRestored = jest.fn();
    const options = { initialScrollTarget: { messageId: 'source' }, onTargetRestored };
    act(() => {
      renderer = create(<MessageList {...listProps([createMessage('source', 'user')], options)} />);
    });
    await loadList();
    await act(async () => {
      renderer!.update(<MessageList {...listProps([createMessage('other', 'user')], options)} />);
    });
    await act(async () => {
      finish();
      await Promise.resolve();
      flushAnimationFrames();
    });
    expect(onTargetRestored).not.toHaveBeenCalled();
  });

  test('an absent exact target reports no success and never falls back to end', async () => {
    const onTargetRestored = jest.fn();
    act(() => {
      renderer = create(
        <MessageList
          {...listProps([createMessage('other', 'user')], {
            initialScrollTarget: { messageId: 'missing' },
            onTargetRestored,
          })}
        />,
      );
    });
    await loadList();
    expect(mockListScrollToIndex).not.toHaveBeenCalled();
    expect(mockListScrollToEnd).not.toHaveBeenCalled();
    expect(onTargetRestored).not.toHaveBeenCalled();
  });

  test('measures only the search hit before revealing the list and clears it on drag', async () => {
    mockListState.sizeAtIndex = (index) => (index === 1 ? 1800 : 200);
    const match = { text: 'meet at the cafe', start: 12, length: 4 };
    const rect = { left: 20, top: 1200, width: 44, height: 22 };
    const onReady = jest.fn();
    mockLocateText.mockReset().mockResolvedValue([rect]);
    const messages = [
      createMessage('question', 'user'),
      { ...createMessage('answer', 'assistant'), status: 'success' as const },
    ];
    act(() => {
      renderer = create(
        <MessageList
          {...listProps(messages, {
            contentTopInset: 100,
            initialScrollTarget: { messageId: 'answer', match },
            onReady,
          })}
        />,
      );
    });
    await loadList();
    expect(mockLocateText).toHaveBeenCalledTimes(1);
    expect(mockListScrollToIndex.mock.calls).toEqual([
      [{ animated: false, index: 1, viewOffset: 100, viewPosition: 0 }],
      [{ animated: false, index: 1, viewOffset: -1000, viewPosition: 0 }],
    ]);
    expect(onReady).toHaveBeenCalledTimes(1);
    const marks = () => renderer!.root.findAll((node) => node.props.style === rect);
    expect(marks().length).toBeGreaterThan(0);
    act(() => mockLatestListProps?.onScrollBeginDrag?.());
    expect(marks()).toHaveLength(0);
    expect(mockLocateText).toHaveBeenCalledTimes(1);
  });

  test.each([
    { reason: 'the whole message fits', found: true },
    { reason: 'the passage is ambiguous or unavailable', found: false },
  ])('keeps the original position when $reason', async ({ found }) => {
    const rect = { left: 20, top: 260, width: 44, height: 22 };
    mockListState.sizeAtIndex = () => 290;
    mockLocateText.mockReset().mockResolvedValue(found ? [rect] : null);
    const onReady = jest.fn();
    act(() => {
      renderer = create(
        <MessageList
          {...listProps([{ ...createMessage('answer', 'assistant'), status: 'success' }], {
            contentTopInset: 100,
            initialScrollTarget: {
              messageId: 'answer',
              match: { text: 'cafe', start: 0, length: 4 },
            },
            onReady,
          })}
        />,
      );
    });
    await loadList();
    expect(onReady).toHaveBeenCalledTimes(1);
    expect(mockListScrollToIndex).toHaveBeenCalledTimes(1);
    expect(renderer!.root.findAll((node) => node.props.style === rect).length > 0).toBe(found);
  });

  test('a drag during text measurement cancels the second placement and its highlight', async () => {
    const measurement = Promise.withResolvers<unknown>();
    mockLocateText.mockReset().mockReturnValue(measurement.promise);
    const rect = { left: 20, top: 1200, width: 44, height: 22 };
    const match = { text: 'cafe', start: 0, length: 4 };
    act(() => {
      renderer = create(
        <MessageList
          {...listProps([{ ...createMessage('answer', 'assistant'), status: 'success' }], {
            initialScrollTarget: { messageId: 'answer', match },
          })}
        />,
      );
    });
    await loadList();
    expect(mockLocateText).toHaveBeenCalledTimes(1);
    act(() => mockLatestListProps?.onScrollBeginDrag?.());
    await act(async () => {
      measurement.resolve([rect]);
      await measurement.promise;
    });
    act(flushAnimationFrames);
    expect(mockListScrollToIndex).toHaveBeenCalledTimes(1);
    expect(renderer!.root.findAll((node) => node.props.style === rect)).toHaveLength(0);
  });

  test('places a search target below the header instead of restoring the saved anchor', async () => {
    const messages = [createMessage('target', 'user'), createMessage('saved', 'assistant')];
    cacheService.set('chat.scroll_anchor.session-1', { key: 'saved', offset: 24 });
    act(() => {
      renderer = create(
        <MessageList
          {...listProps(messages, {
            contentTopInset: 96,
            initialScrollTarget: { messageId: 'target' },
            hasNewerMessages: true,
          })}
        />,
      );
    });
    await loadList();
    expect(mockListScrollToIndex).toHaveBeenCalledWith({
      animated: false,
      index: 0,
      viewOffset: 96,
      viewPosition: 0,
    });
    mockListScrollToIndex.mockClear();
    act(() => {
      renderer?.update(
        <MessageList
          {...listProps([...messages, createMessage('later', 'assistant')], {
            contentTopInset: 96,
            initialScrollTarget: { messageId: 'target' },
            hasNewerMessages: true,
          })}
        />,
      );
    });
    expect(mockListScrollToIndex).not.toHaveBeenCalled();
  });

  test('keeps the end of an incomplete history window in reading mode', async () => {
    const onReturnToLatest = jest.fn();
    act(() => {
      renderer = create(
        <MessageList
          {...listProps([createMessage('target', 'user')], {
            hasNewerMessages: true,
            initialScrollTarget: { messageId: 'target' },
            onReturnToLatest,
          })}
        />,
      );
    });
    await loadList();
    act(() => {
      mockLatestListProps?.onScrollBeginDrag?.();
      mockLatestListProps?.onScrollEndDrag?.();
      mockLatestListProps?.onContentSizeChange?.(320, 1200);
      flushAnimationFrames();
    });
    expect(mockListScrollToEnd).not.toHaveBeenCalled();
    expect(mockScrollButtonProps?.isAtBottom).toBe(false);
    await act(async () => mockScrollButtonProps?.onPress());
    expect(onReturnToLatest).toHaveBeenCalledTimes(1);
    expect(mockListScrollToEnd).not.toHaveBeenCalled();
  });

  test('uses the measured edge for streaming growth and yields immediately to a user drag', async () => {
    const messages = [createMessage('user-1', 'user'), createMessage('assistant-1', 'assistant')];
    act(() => {
      renderer = create(<MessageList {...listProps(messages)} />);
    });
    await loadList();
    mockListScrollToEnd.mockClear();
    mockListState.isAtEnd = false;

    expect(mockLatestListProps?.keyboardLiftBehavior).toBe('persistent');

    mockListState.contentLength = 1_080;
    requestAnimationFrameSpy.mockClear();
    act(() => {
      mockLatestListProps?.onContentSizeChange?.(390, 950);
      mockLatestListProps?.onContentSizeChange?.(390, 1_000);
    });
    expect(requestAnimationFrameSpy).toHaveBeenCalledTimes(1);
    act(flushAnimationFrames);
    act(flushAnimatedReactions);
    expect(mockScrollTo).toHaveBeenLastCalledWith(expect.anything(), 0, 680, false);
    expect(mockListScrollToEnd).not.toHaveBeenCalled();

    mockScrollTo.mockClear();
    requestAnimationFrameSpy.mockClear();
    act(() => mockLatestListProps?.onContentSizeChange?.(390, 1_000));
    expect(requestAnimationFrameSpy).not.toHaveBeenCalled();
    act(flushAnimationFrames);
    expect(mockListScrollToEnd).not.toHaveBeenCalled();

    act(() => {
      mockLatestListProps?.onScrollBeginDrag?.();
      mockLatestListProps?.onContentSizeChange?.(390, 1_100);
    });
    act(flushAnimationFrames);
    act(flushAnimatedReactions);
    expect(mockScrollTo).not.toHaveBeenCalled();
    expect(mockListScrollToEnd).not.toHaveBeenCalled();
    expect(mockLatestListProps?.keyboardLiftBehavior).toBe('never');
  });

  test('does not rewind when the visible offset has already reached the measured edge', async () => {
    act(() => {
      renderer = create(<MessageList {...listProps([createMessage('answer', 'assistant')])} />);
    });
    await loadList();
    mockListScrollToEnd.mockClear();
    // The native scroll event can reach the UI before the list updates its JS snapshot.
    mockListState.contentLength = 1_200;
    mockListState.scroll = 500;
    act(() => {
      mockLatestListProps?.sharedValues?.scrollOffset.set(800);
      mockLatestListProps?.onContentSizeChange?.(390, 1_200);
      flushAnimationFrames();
      flushAnimatedReactions();
    });
    expect(mockScrollTo).not.toHaveBeenCalled();
    expect(mockListScrollToEnd).not.toHaveBeenCalled();
  });

  test('keeps following a final burst larger than the viewport after a pause', async () => {
    const answer = createMessage('answer', 'assistant');
    act(() => {
      renderer = create(<MessageList {...listProps([answer])} />);
    });
    await loadList();
    mockListScrollToEnd.mockClear();
    act(() => {
      renderer?.update(<MessageList {...listProps([{ ...answer, status: 'success' }])} />);
    });
    mockListState.contentLength = 1_830;
    act(() => mockLatestListProps?.onContentSizeChange?.(390, 1_830));
    act(flushAnimationFrames);
    act(flushAnimatedReactions);
    expect(mockListScrollToEnd).not.toHaveBeenCalled();
    expect(mockScrollTo).toHaveBeenLastCalledWith(expect.anything(), 0, 1_430, false);
  });

  test.each([false, true])(
    'waits for the first measured viewport after an empty window receives a send (reduced motion %s)',
    (reducedMotion) => {
      mockReducedMotion = reducedMotion;
      mockListState = { ...mockListState, contentLength: 700, scroll: 0, scrollLength: 0 };
      act(() => {
        renderer = create(<MessageList {...listProps([])} />);
      });
      const messages = [createMessage('user-1', 'user'), createMessage('reply', 'assistant')];
      act(() => {
        renderer?.update(<MessageList {...listProps(messages, { enteringMessageId: 'user-1' })} />);
      });
      act(flushAnimationFrames);
      act(() => mockKeyboardHandlers.onEnd?.({} as never));
      act(flushAnimationFrames);
      act(flushAnimatedReactions);
      expect(mockListScrollToEnd).not.toHaveBeenCalled();
      expect(mockScrollTo).not.toHaveBeenCalled();

      mockListState.scrollLength = 400;
      act(() => mockLatestListProps?.onLayout?.(layoutEvent(400)));
      act(flushAnimationFrames);
      act(flushAnimatedReactions);
      if (reducedMotion) expect(mockListScrollToEnd.mock.calls).toEqual([[{ animated: false }]]);
      else expect(mockScrollTo).toHaveBeenCalledWith(expect.anything(), 0, 300, false);
    },
  );

  test('sticks immediately without motion when reduced motion is enabled', async () => {
    mockReducedMotion = true;
    act(() => {
      renderer = create(<MessageList {...listProps([createMessage('answer', 'assistant')])} />);
    });
    await loadList();
    mockListScrollToEnd.mockClear();
    mockListState.contentLength = 1_000;
    act(() => mockLatestListProps?.onContentSizeChange?.(390, 1_000));
    act(flushAnimationFrames);
    act(flushAnimatedReactions);
    expect(mockScrollTo).not.toHaveBeenCalled();
    expect(mockListScrollToEnd).toHaveBeenCalledWith({ animated: false });
  });

  test('restores the observed reading row and offset after width reflow, but ignores height-only changes', async () => {
    const messages = [createMessage('user-1', 'user'), createMessage('assistant-1', 'assistant')];
    const onReady = jest.fn();
    act(() => {
      renderer = create(<MessageList {...listProps(messages, { onReady })} />);
    });
    await loadList();
    mockListScrollToEnd.mockClear();
    act(() => {
      mockLatestListProps?.onLayout?.(layoutEvent(400));
      mockLatestListProps?.onScrollBeginDrag?.();
      mockListState = { ...mockListState, start: 1, scroll: 224, isAtEnd: false };
      mockLatestListProps?.onScrollEndDrag?.();
      mockLatestListProps?.onLayout?.(layoutEvent(300));
      flushAnimationFrames();
    });
    expect(mockListScrollToIndex).not.toHaveBeenCalled();

    await act(async () => {
      mockLatestListProps?.onLayout?.(layoutEvent(600, 800));
      // Native reflow updates must not replace the anchor captured before the resize.
      mockListState = { ...mockListState, start: 0, scroll: 0 };
      mockLatestListProps?.onScroll?.(scrollEvent());
      flushAnimationFrames();
      await Promise.resolve();
    });
    act(flushAnimationFrames);
    expect(mockListScrollToIndex).toHaveBeenCalledWith({
      animated: false,
      index: 1,
      viewOffset: -24,
      viewPosition: 0,
    });
    expect(mockListScrollToEnd).not.toHaveBeenCalled();
    expect(onReady).toHaveBeenCalledTimes(1);
    expect(mockLatestListProps?.keyboardLiftBehavior).toBe('never');
  });

  test.each(['drag', 'dataset', 'return to latest'] as const)(
    'cancels a queued width restoration when a %s takes ownership',
    async (interruption) => {
      const messages = [createMessage('user-1', 'user'), createMessage('assistant-1', 'assistant')];
      act(() => {
        renderer = create(<MessageList {...listProps(messages)} />);
      });
      await loadList();
      act(() => {
        mockLatestListProps?.onLayout?.(layoutEvent(400));
        mockLatestListProps?.onScrollBeginDrag?.();
        mockListState = { ...mockListState, start: 1, scroll: 224, isAtEnd: false };
        mockLatestListProps?.onScrollEndDrag?.();
        mockLatestListProps?.onLayout?.(layoutEvent(600, 800));
      });
      act(() => {
        if (interruption === 'drag') mockLatestListProps?.onScrollBeginDrag?.();
        else if (interruption === 'return to latest') mockScrollButtonProps?.onPress();
        else
          renderer?.update(
            <MessageList
              {...listProps([createMessage('next', 'user')], { dataKey: 'next-session' })}
            />,
          );
      });
      act(flushAnimationFrames);
      expect(mockListScrollToIndex).not.toHaveBeenCalled();
    },
  );

  test('coalesces rapid width reversals around the same observed anchor', async () => {
    const messages = [createMessage('user-1', 'user'), createMessage('assistant-1', 'assistant')];
    act(() => {
      renderer = create(<MessageList {...listProps(messages)} />);
    });
    await loadList();
    await act(async () => {
      mockLatestListProps?.onLayout?.(layoutEvent(400));
      mockLatestListProps?.onScrollBeginDrag?.();
      mockListState = { ...mockListState, start: 1, scroll: 224, isAtEnd: false };
      mockLatestListProps?.onScrollEndDrag?.();
      mockLatestListProps?.onLayout?.(layoutEvent(600, 800));
      mockLatestListProps?.onLayout?.(layoutEvent(400));
      flushAnimationFrames();
      await Promise.resolve();
    });
    act(flushAnimationFrames);
    expect(mockListScrollToIndex).toHaveBeenCalledTimes(1);
    expect(mockListScrollToIndex).toHaveBeenCalledWith({
      animated: false,
      index: 1,
      viewOffset: -24,
      viewPosition: 0,
    });
  });

  test('defers queued and ongoing layout corrections until the keyboard animation finishes', async () => {
    act(() => {
      renderer = create(<MessageList {...listProps([createMessage('user-1', 'user')])} />);
    });
    await loadList();
    mockListScrollToEnd.mockClear();

    act(() => {
      mockLatestListProps?.onLayout?.(layoutEvent(500));
      mockKeyboardHandlers.onStart?.({} as never);
      flushAnimationFrames();
      mockLatestListProps?.onLayout?.(layoutEvent(460));
      mockLatestListProps?.onContentSizeChange?.(390, 1_100);
      flushAnimationFrames();
    });
    expect(mockListScrollToEnd).not.toHaveBeenCalled();

    act(() => {
      mockKeyboardHandlers.onEnd?.({} as never);
      mockLatestListProps?.onLayout?.(layoutEvent(440));
      flushAnimationFrames();
    });
    expect(mockListScrollToEnd).toHaveBeenCalledTimes(1);
    expect(mockListScrollToEnd).toHaveBeenCalledWith({ animated: false });

    // Multiline text and attachments also resize the composer while the keyboard is still.
    mockListScrollToEnd.mockClear();
    act(() => mockLatestListProps?.onLayout?.(layoutEvent(400)));
    act(flushAnimationFrames);
    act(() => mockLatestListProps?.onLayout?.(layoutEvent(440)));
    act(flushAnimationFrames);
    expect(mockListScrollToEnd).toHaveBeenCalledTimes(2);
  });

  test('captures one reading anchor after the keyboard transition instead of reading on every scroll', async () => {
    act(() => {
      renderer = create(<MessageList {...listProps([createMessage('user-1', 'user')])} />);
    });
    await loadList();
    mockListState = { ...mockListState, start: 0, scroll: 36 };
    const getState = jest.spyOn(mockLegendListRef, 'getState');
    try {
      act(() => {
        mockLatestListProps?.onScrollBeginDrag?.();
        mockKeyboardHandlers.onStart?.({} as never);
        mockLatestListProps?.onScroll?.(scrollEvent());
        mockLatestListProps?.onScroll?.(scrollEvent());
      });
      expect(getState).not.toHaveBeenCalled();

      act(() => mockKeyboardHandlers.onEnd?.({} as never));
      expect(getState).toHaveBeenCalledTimes(1);
      expect(cacheService.get('chat.scroll_anchor.session-1')).toEqual({
        key: 'user-1',
        offset: 36,
      });
    } finally {
      getState.mockRestore();
    }
  });

  test('corrects the live edge after keyboard dismissal even without a viewport resize', async () => {
    act(() => {
      renderer = create(<MessageList {...listProps([createMessage('user-1', 'user')])} />);
    });
    await loadList();
    mockListScrollToEnd.mockClear();

    act(() => {
      mockKeyboardHandlers.onInteractive?.({} as never);
      mockLatestListProps?.onContentSizeChange?.(390, 1_100);
      flushAnimationFrames();
    });
    expect(mockListScrollToEnd).not.toHaveBeenCalled();
    act(() => mockKeyboardHandlers.onEnd?.({} as never));
    act(flushAnimationFrames);
    expect(mockListScrollToEnd).toHaveBeenCalledTimes(1);
  });

  test('does not resume following when the user drags during a keyboard transition', async () => {
    act(() => {
      renderer = create(<MessageList {...listProps([createMessage('user-1', 'user')])} />);
    });
    await loadList();
    mockListScrollToEnd.mockClear();
    act(() => {
      mockKeyboardHandlers.onStart?.({} as never);
      mockLatestListProps?.onLayout?.(layoutEvent(440));
      mockLatestListProps?.onScrollBeginDrag?.();
      mockKeyboardHandlers.onEnd?.({} as never);
      flushAnimationFrames();
    });
    expect(mockLatestListProps?.keyboardLiftBehavior).toBe('never');
    expect(mockListScrollToEnd).not.toHaveBeenCalled();
  });

  test('keeps reading through a flick released at the bottom while streaming grows', async () => {
    act(() => {
      renderer = create(<MessageList {...listProps([createMessage('user-1', 'user')])} />);
    });
    await loadList();
    mockListScrollToEnd.mockClear();

    act(() => mockLatestListProps?.onScrollBeginDrag?.());
    act(() => mockLatestListProps?.onScrollEndDrag?.());
    expect(mockLatestListProps?.keyboardLiftBehavior).toBe('never');
    act(() => mockLatestListProps?.onMomentumScrollBegin?.());
    mockListState.contentLength = 1_200;
    act(() => mockLatestListProps?.onContentSizeChange?.(390, 1_200));
    act(flushAnimationFrames);
    expect(mockLatestListProps?.keyboardLiftBehavior).toBe('never');
    expect(mockListScrollToEnd).not.toHaveBeenCalled();

    mockListState.scroll = 300;
    act(() => mockLatestListProps?.onMomentumScrollEnd?.());
    expect(mockLatestListProps?.keyboardLiftBehavior).toBe('never');
  });

  test('resumes following only at the visible bottom including the keyboard inset', async () => {
    act(() => {
      renderer = create(<MessageList {...listProps([createMessage('user-1', 'user')])} />);
    });
    await loadList();
    mockListScrollToEnd.mockClear();
    // The library reports isAtEnd at the old bottom even with 200px of keyboard inset.
    mockListState.contentLength = 1_100;
    act(() => {
      mockLatestListProps?.onScrollBeginDrag?.();
      mockLatestListProps?.onScrollEndDrag?.();
      mockLatestListProps?.onContentSizeChange?.(390, 1_200);
      flushAnimationFrames();
    });
    expect(mockLatestListProps?.keyboardLiftBehavior).toBe('never');
    expect(mockListScrollToEnd).not.toHaveBeenCalled();

    mockListState.scroll = 700;
    act(() => {
      mockLatestListProps?.onScrollBeginDrag?.();
      mockLatestListProps?.onScrollEndDrag?.();
      mockLatestListProps?.onLayout?.(layoutEvent(440));
      flushAnimationFrames();
    });
    expect(mockLatestListProps?.keyboardLiftBehavior).toBe('persistent');
    act(() => mockLatestListProps?.onContentSizeChange?.(390, 1_250));
    act(flushAnimationFrames);
    expect(mockListScrollToEnd).toHaveBeenCalledTimes(1);
  });

  test('keeps a tapped disclosure anchored instead of sticking its growth to the end', async () => {
    const messages = [createMessage('assistant-1', 'assistant')];
    act(() => {
      renderer = create(
        <MessageList
          {...listProps(messages, { renderMessage: () => <DisclosureToggleProbe /> })}
        />,
      );
    });
    await loadList();
    mockListScrollToEnd.mockClear();

    act(() => renderer!.root.findByProps({ testID: 'disclosure-toggle-probe' }).props.onPress());
    act(() => mockLatestListProps?.onContentSizeChange?.(390, 1_100));
    act(flushAnimationFrames);

    expect(mockListScrollToEnd).not.toHaveBeenCalled();
  });

  test('shows the scroll button when a drag leaves following after an existing false edge signal', async () => {
    const messages = [createMessage('user-1', 'user'), createMessage('assistant-1', 'assistant')];
    act(() => {
      renderer = create(<MessageList {...listProps(messages)} />);
    });
    await loadList();
    act(() => {
      mockLatestListProps?.onLayout?.(layoutEvent(400));
      mockLatestListProps?.onContentSizeChange?.(390, 500);
    });

    act(flushAnimatedReactions);
    expect(mockScrollButtonProps?.isAtBottom).toBe(true);

    act(() => mockLatestListProps?.onScrollBeginDrag?.());

    expect(mockScrollButtonProps?.isAtBottom).toBe(false);
  });

  test('only exposes the scroll button when the content exceeds the viewport', async () => {
    const messages = [createMessage('user-1', 'user')];
    act(() => {
      renderer = create(<MessageList {...listProps(messages)} />);
    });
    await loadList();

    act(() => {
      mockLatestListProps?.onLayout?.(layoutEvent(400));
      mockLatestListProps?.onContentSizeChange?.(390, 300);
      mockLatestListProps?.onScrollBeginDrag?.();
    });
    act(flushAnimatedReactions);

    expect(mockScrollButtonProps?.isAtBottom).toBe(true);

    // iOS can bounce above the first row even when the whole conversation fits.
    for (const offset of [-64, -33, 0]) {
      mockLatestListProps?.sharedValues?.scrollOffset.set(offset);
      act(flushAnimatedReactions);
      expect(mockScrollButtonProps?.isAtBottom).toBe(true);
    }

    act(() => mockLatestListProps?.onContentSizeChange?.(390, 500));
    act(flushAnimatedReactions);

    expect(mockScrollButtonProps?.isAtBottom).toBe(false);
  });

  test('keeps the return button hidden across a one-point measurement lead', async () => {
    act(() => {
      renderer = create(<MessageList {...listProps([createMessage('user-1', 'user')])} />);
    });
    await loadList();
    act(() => {
      mockLatestListProps?.onLayout?.(layoutEvent(400));
      mockLatestListProps?.onContentSizeChange?.(390, 900);
      mockLatestListProps?.sharedValues?.scrollOffset.set(468);
      mockLatestListProps?.onScrollBeginDrag?.();
    });
    act(flushAnimatedReactions);

    for (const offset of [468, 467.75, 467, 468]) {
      mockLatestListProps?.sharedValues?.scrollOffset.set(offset);
      act(flushAnimatedReactions);
      expect(mockScrollButtonProps?.isAtBottom).toBe(true);
    }
    mockLatestListProps?.sharedValues?.scrollOffset.set(466);
    act(flushAnimatedReactions);
    expect(mockScrollButtonProps?.isAtBottom).toBe(false);
    mockLatestListProps?.sharedValues?.scrollOffset.set(468);
    act(flushAnimatedReactions);
    expect(mockScrollButtonProps?.isAtBottom).toBe(true);
  });

  test('keeps the return button above the keyboard when short content becomes obscured', async () => {
    act(() => {
      renderer = create(<MessageList {...listProps([createMessage('user-1', 'user')])} />);
    });
    await loadList();
    act(() => {
      mockLatestListProps?.onLayout?.(layoutEvent(400));
      mockLatestListProps?.onContentSizeChange?.(390, 300);
      mockLatestListProps?.onScrollBeginDrag?.();
      flushAnimatedReactions();
    });
    expect(mockScrollButtonProps?.isAtBottom).toBe(true);

    mockKeyboardHeight.set(-200);
    mockKeyboardProgress.set(1);
    act(flushAnimatedReactions);
    expect(mockScrollButtonProps?.isAtBottom).toBe(false);
    expect(mockScrollButtonProps?.bottomAccessoryHeight?.get()).toBe(174);

    mockLatestListProps?.sharedValues?.scrollOffset.set(74);
    act(flushAnimatedReactions);
    expect(mockScrollButtonProps?.isAtBottom).toBe(true);

    mockLatestListProps?.sharedValues?.scrollOffset.set(0);
    mockKeyboardHeight.set(0);
    mockKeyboardProgress.set(0);
    act(flushAnimatedReactions);
    expect(mockScrollButtonProps?.isAtBottom).toBe(true);
    expect(mockScrollButtonProps?.bottomAccessoryHeight?.get()).toBe(0);
  });

  test('adds floating composer growth to the keyboard position of the return button', () => {
    const accessoryHeight = mockCreateSharedValue(80);
    act(() => {
      renderer = create(
        <MessageList
          {...listProps([createMessage('user-1', 'user')], {
            bottomAccessoryHeight: accessoryHeight,
          })}
        />,
      );
    });
    mockKeyboardHeight.set(-100);
    mockKeyboardProgress.set(0.5);
    expect(mockScrollButtonProps?.bottomAccessoryHeight?.get()).toBe(167);
    accessoryHeight.set(120);
    expect(mockScrollButtonProps?.bottomAccessoryHeight?.get()).toBe(207);
  });

  test('uses the composer visual bottom for the button without changing list content padding', async () => {
    const settledHeight = mockCreateSharedValue(148);
    const visualHeight = mockCreateSharedValue(148);
    act(() => {
      renderer = create(
        <MessageList
          {...listProps([createMessage('user-1', 'user')], {
            bottomAccessoryHeight: settledHeight,
            visualBottomAccessoryHeight: visualHeight,
            keyboardOffset: 80,
          })}
        />,
      );
    });
    await loadList();
    expect(mockLatestListProps?.contentInsetEndAdjustment).toBe(settledHeight);
    expect(mockScrollButtonProps?.bottomAccessoryHeight?.get()).toBe(148);

    mockKeyboardHeight.set(-336);
    mockKeyboardProgress.set(1);
    visualHeight.set(158 + 256);
    expect(mockLatestListProps?.contentInsetEndAdjustment).toBe(settledHeight);
    expect(settledHeight.get()).toBe(148);
    expect(mockScrollButtonProps?.bottomAccessoryHeight?.get()).toBe(414);
  });

  test('defers the scroll button visibility change until the keyboard settles', async () => {
    act(() => {
      renderer = create(<MessageList {...listProps([createMessage('user-1', 'user')])} />);
    });
    await loadList();
    act(() => {
      mockLatestListProps?.onLayout?.(layoutEvent(400));
      mockLatestListProps?.onContentSizeChange?.(390, 300);
      mockLatestListProps?.onScrollBeginDrag?.();
      flushAnimatedReactions();
    });
    expect(mockScrollButtonProps?.isAtBottom).toBe(true);

    act(() => {
      mockKeyboardHandlers.onStart?.({} as never);
      mockKeyboardHeight.set(-200);
      mockKeyboardProgress.set(1);
      flushAnimatedReactions();
    });
    expect(mockScrollButtonProps?.isAtBottom).toBe(true);

    act(() => {
      mockKeyboardHandlers.onEnd?.({} as never);
      flushAnimatedReactions();
    });
    expect(mockScrollButtonProps?.isAtBottom).toBe(false);
  });

  test('publishes live-tail visibility to the streaming leaf across keyboard and list changes', async () => {
    const messages = [createMessage('assistant-1', 'assistant')];
    const renderMessage = () => <LiveTailProbe />;
    const isVisible = () =>
      renderer?.root.findByProps({ testID: 'live-tail-probe' }).props.children;
    act(() => {
      renderer = create(<MessageList {...listProps(messages, { renderMessage })} />);
    });
    await loadList();
    act(() => {
      mockLatestListProps?.onLayout?.(layoutEvent(400));
      mockLatestListProps?.onContentSizeChange?.(390, 1_200);
      mockLatestListProps?.sharedValues?.scrollOffset.set(800);
      mockLatestListProps?.onScrollBeginDrag?.();
      flushAnimatedReactions();
    });
    expect(isVisible()).toBe('true');
    const listPropsBeforeScroll = mockLatestListProps;

    act(() => {
      mockKeyboardHandlers.onStart?.({} as never);
      mockLatestListProps?.sharedValues?.scrollOffset.set(0);
      flushAnimatedReactions();
    });
    expect(isVisible()).toBe('true');

    act(() => {
      mockKeyboardHandlers.onEnd?.({} as never);
      flushAnimatedReactions();
    });
    expect(isVisible()).toBe('false');
    expect(mockLatestListProps).toBe(listPropsBeforeScroll);

    act(() => {
      renderer?.update(
        <MessageList {...listProps(messages, { dataKey: 'new-window', renderMessage })} />,
      );
    });
    expect(isVisible()).toBe('true');
    act(() => {
      mockLatestListProps?.onContentSizeChange?.(390, 1_200);
      flushAnimatedReactions();
    });
    expect(isVisible()).toBe('false');
    await loadList();
    expect(isVisible()).toBe('true');
  });

  test('counts the floating composer inset when determining the visible bottom', async () => {
    const accessoryHeight = mockCreateSharedValue(80);
    act(() => {
      renderer = create(
        <MessageList
          {...listProps([createMessage('user-1', 'user')], {
            bottomAccessoryHeight: accessoryHeight,
          })}
        />,
      );
    });
    await loadList();
    act(() => {
      mockLatestListProps?.onLayout?.(layoutEvent(400));
      mockLatestListProps?.onContentSizeChange?.(390, 400);
      mockLatestListProps?.onScrollBeginDrag?.();
    });
    act(flushAnimatedReactions);
    expect(mockLatestListProps?.contentInsetEndAdjustment).toBe(accessoryHeight);
    expect(mockScrollButtonProps?.isAtBottom).toBe(false);
    mockLatestListProps?.sharedValues?.scrollOffset.set(80);
    act(flushAnimatedReactions);
    expect(mockScrollButtonProps?.isAtBottom).toBe(true);
    accessoryHeight.set(120);
    act(flushAnimatedReactions);
    expect(mockScrollButtonProps?.isAtBottom).toBe(false);
    mockLatestListProps?.sharedValues?.scrollOffset.set(120);
    act(flushAnimatedReactions);
    expect(mockScrollButtonProps?.isAtBottom).toBe(true);
  });

  test('rerenders only the changed row during a streaming update', () => {
    const userMessage = createMessage('user-1', 'user');
    const streamingMessage = createMessage('assistant-1', 'assistant');
    const messages = [userMessage, streamingMessage];
    act(() => {
      renderer = create(<MessageList {...listProps(messages)} />);
    });
    mockRenderMessage.mockClear();

    const updatedStreamingMessage: MessageListItem = {
      ...streamingMessage,
      data: { parts: [{ text: 'assistant-1 updated', type: 'text' }] },
    };
    act(() => {
      renderer?.update(<MessageList {...listProps([userMessage, updatedStreamingMessage])} />);
    });

    expect(mockRenderMessage).toHaveBeenCalledTimes(1);
    expect(mockRenderMessage).toHaveBeenCalledWith(updatedStreamingMessage);
  });

  test('rerenders every row when extra data invalidates external rendering state', () => {
    const messages = [createMessage('user-1', 'user'), createMessage('assistant-1', 'assistant')];
    const initialExtraData = { isToolbarEnabled: false };
    act(() => {
      renderer = create(<MessageList {...listProps(messages, { extraData: initialExtraData })} />);
    });
    mockRenderMessage.mockClear();

    act(() => {
      renderer?.update(
        <MessageList {...listProps(messages, { extraData: { isToolbarEnabled: true } })} />,
      );
    });

    expect(mockRenderMessage).toHaveBeenCalledTimes(2);
    expect(mockRenderMessage).toHaveBeenNthCalledWith(1, messages[0]);
    expect(mockRenderMessage).toHaveBeenNthCalledWith(2, messages[1]);
  });

  test('flushes the outgoing anchor and ignores its late momentum end after a data switch', async () => {
    const firstMessages = [
      createMessage('user-1', 'user'),
      createMessage('assistant-1', 'assistant'),
    ];
    dateNowSpy = jest.spyOn(Date, 'now').mockReturnValue(1_000);
    act(() => {
      renderer = create(<MessageList {...listProps(firstMessages)} />);
    });
    await loadList();

    mockListState = {
      ...mockListState,
      isAtEnd: false,
      scroll: 300,
      start: 1,
    };
    act(() => {
      mockLatestListProps?.onScrollBeginDrag?.();
      mockLatestListProps?.onScroll?.(scrollEvent());
      mockLatestListProps?.onMomentumScrollBegin?.();
    });
    expect(cacheService.get('chat.scroll_anchor.session-1')).toEqual({
      key: 'assistant-1',
      offset: 100,
    });

    mockListState = { ...mockListState, scroll: 380 };
    dateNowSpy.mockReturnValue(1_016);
    act(() => mockLatestListProps?.onScroll?.(scrollEvent()));
    expect(cacheService.get('chat.scroll_anchor.session-1')).toEqual({
      key: 'assistant-1',
      offset: 100,
    });

    cacheService.set('chat.scroll_anchor.session-2', { key: 'user-2', offset: 12 });
    const secondMessages = [createMessage('user-2', 'user')];
    act(() => {
      renderer?.update(
        <MessageList
          {...listProps(secondMessages, { dataKey: 'session-2', initialLayoutReady: false })}
        />,
      );
    });

    expect(cacheService.get('chat.scroll_anchor.session-1')).toEqual({
      key: 'assistant-1',
      offset: 180,
    });
    act(() => mockLatestListProps?.onMomentumScrollEnd?.());
    expect(cacheService.get('chat.scroll_anchor.session-2')).toEqual({
      key: 'user-2',
      offset: 12,
    });
  });

  test('scrolls to a local send without changing keyboard state', async () => {
    const messages = [createMessage('user-1', 'user')];
    act(() => {
      renderer = create(<MessageList {...listProps(messages)} />);
    });
    await loadList();
    mockListScrollToEnd.mockClear();
    mockKeyboardDismiss.mockClear();

    const nextMessages = [...messages, createMessage('user-2', 'user')];
    mockListState = { ...mockListState, contentLength: 1_100, isAtEnd: false };
    act(() => {
      renderer?.update(
        <MessageList {...listProps(nextMessages, { enteringMessageId: 'user-2' })} />,
      );
    });
    await act(async () => flushAnimationFrames());

    expect(mockKeyboardDismiss).not.toHaveBeenCalled();
    expect(mockListScrollToEnd).toHaveBeenCalledTimes(1);
    expect(mockListScrollToEnd).toHaveBeenCalledWith({ animated: true });
  });

  test.each([
    { animated: false, contentLength: 300, scroll: 0 },
    { animated: false, contentLength: 900, scroll: 500 },
    { animated: true, contentLength: 900, scroll: 100 },
  ])(
    'follows a local send through reply growth and yields immediately to a user drag: %o',
    async ({ animated, ...state }) => {
      const messages = [createMessage('user-1', 'user')];
      mockListState = { ...mockListState, ...state };
      act(() => {
        renderer = create(<MessageList {...listProps(messages)} />);
      });
      await loadList();
      act(() => {
        mockLatestListProps?.onScrollBeginDrag?.();
        mockLatestListProps?.onScrollEndDrag?.();
      });
      mockListScrollToEnd.mockClear();
      let completeScroll!: () => void;
      mockListScrollToEnd.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            completeScroll = resolve;
          }),
      );
      act(() => {
        renderer?.update(
          <MessageList
            {...listProps([...messages, createMessage('user-2', 'user')], {
              enteringMessageId: 'user-2',
            })}
          />,
        );
      });
      await act(async () => flushAnimationFrames());
      expect(mockListScrollToEnd).toHaveBeenCalledTimes(1);
      expect(mockListScrollToEnd).toHaveBeenCalledWith({ animated });
      expect(mockLatestListProps?.keyboardLiftBehavior).toBe('persistent');
      mockListScrollToEnd.mockClear();

      mockListState = { ...mockListState, scroll: Math.max(0, state.contentLength - 400) };
      act(() => {
        mockLatestListProps?.onMomentumScrollBegin?.();
        mockLatestListProps?.onMomentumScrollEnd?.();
      });

      // Growth during the send animation catches up once it finishes and keeps following.
      mockListState = { ...mockListState, contentLength: 1_200, isAtEnd: false };
      act(() => mockLatestListProps?.onContentSizeChange?.(390, 1_200));
      await act(async () => completeScroll());
      await act(async () => flushAnimationFrames());
      expect(mockListScrollToEnd).toHaveBeenCalledTimes(1);
      expect(mockListScrollToEnd).toHaveBeenCalledWith({ animated: false });
      expect(mockLatestListProps?.keyboardLiftBehavior).toBe('persistent');

      mockListScrollToEnd.mockClear();
      act(() => {
        mockLatestListProps?.onLayout?.(layoutEvent(400));
        mockLatestListProps?.sharedValues?.scrollOffset.set(1_200);
        mockLatestListProps?.onContentSizeChange?.(390, 1_300);
        mockKeyboardHandlers.onEnd?.({} as never);
      });
      await act(async () => flushAnimationFrames());
      expect(mockListScrollToEnd).toHaveBeenCalledWith({ animated: false });

      mockListScrollToEnd.mockClear();
      act(() => {
        mockLatestListProps?.onScrollBeginDrag?.();
        mockLatestListProps?.sharedValues?.scrollOffset.set(state.scroll);
        mockLatestListProps?.onContentSizeChange?.(390, 1_400);
      });
      await act(async () => flushAnimationFrames());
      act(flushAnimatedReactions);
      expect(mockListScrollToEnd).not.toHaveBeenCalled();
      expect(mockLatestListProps?.keyboardLiftBehavior).toBe('never');
      expect(mockScrollButtonProps?.isAtBottom).toBe(false);
    },
  );

  test('waits for the sent message before leaving a historical reading position', async () => {
    const messages = [createMessage('user-1', 'user')];
    act(() => {
      renderer = create(<MessageList {...listProps(messages)} />);
    });
    await loadList();
    mockListState = { ...mockListState, isAtEnd: false, scroll: 100 };
    act(() => mockLatestListProps?.onScrollBeginDrag?.());
    mockListScrollToEnd.mockClear();

    act(() => {
      renderer?.update(<MessageList {...listProps(messages, { enteringMessageId: 'user-2' })} />);
    });
    await act(async () => flushAnimationFrames());
    expect(mockListScrollToEnd).not.toHaveBeenCalled();
    expect(mockLatestListProps?.keyboardLiftBehavior).toBe('never');

    act(() => {
      renderer?.update(
        <MessageList
          {...listProps([...messages, createMessage('user-2', 'user')], {
            enteringMessageId: 'user-2',
          })}
        />,
      );
    });
    await act(async () => flushAnimationFrames());
    expect(mockListScrollToEnd).toHaveBeenCalledTimes(1);
    expect(mockListScrollToEnd).toHaveBeenCalledWith({ animated: true });
  });

  test.each(['before', 'after'] as const)(
    'waits for keyboard dismissal that starts %s scheduling a local send',
    async (timing) => {
      const messages = [createMessage('user-1', 'user')];
      act(() => {
        renderer = create(<MessageList {...listProps(messages)} />);
      });
      await loadList();
      mockListState = { ...mockListState, isAtEnd: false, scroll: 100 };
      act(() => mockLatestListProps?.onScrollBeginDrag?.());
      mockListScrollToEnd.mockClear();

      act(() => {
        if (timing === 'before') mockKeyboardHandlers.onStart?.({} as never);
        renderer?.update(
          <MessageList
            {...listProps([...messages, createMessage('user-2', 'user')], {
              enteringMessageId: 'user-2',
            })}
          />,
        );
      });
      if (timing === 'after') act(() => mockKeyboardHandlers.onStart?.({} as never));
      await act(async () => flushAnimationFrames());
      expect(mockListScrollToEnd).not.toHaveBeenCalled();

      act(() => mockKeyboardHandlers.onEnd?.({} as never));
      await act(async () => flushAnimationFrames());
      expect(mockListScrollToEnd).toHaveBeenCalledTimes(1);
      expect(mockListScrollToEnd).toHaveBeenCalledWith({ animated: true });
    },
  );

  test.each(['message', 'keyboard'] as const)(
    'a new drag cancels a send waiting for its %s',
    async (waitingFor) => {
      const messages = [createMessage('user-1', 'user')];
      const nextMessages = [...messages, createMessage('user-2', 'user')];
      act(() => {
        renderer = create(<MessageList {...listProps(messages)} />);
      });
      await loadList();
      mockListScrollToEnd.mockClear();
      act(() => {
        mockLatestListProps?.onScrollBeginDrag?.();
        if (waitingFor === 'keyboard') mockKeyboardHandlers.onStart?.({} as never);
        renderer?.update(
          <MessageList
            {...listProps(waitingFor === 'message' ? messages : nextMessages, {
              enteringMessageId: 'user-2',
            })}
          />,
        );
      });
      await act(async () => flushAnimationFrames());
      act(() => {
        mockLatestListProps?.onScrollBeginDrag?.();
        renderer?.update(
          <MessageList {...listProps(nextMessages, { enteringMessageId: 'user-2' })} />,
        );
        mockKeyboardHandlers.onEnd?.({} as never);
      });
      await act(async () => flushAnimationFrames());
      expect(mockListScrollToEnd).not.toHaveBeenCalled();
      expect(mockLatestListProps?.keyboardLiftBehavior).toBe('never');
    },
  );

  test('requests the latest window when a search result does not contain the sent message', async () => {
    const messages = [createMessage('historical-user', 'user')];
    const onReturnToLatest = jest.fn();
    const overrides = {
      hasNewerMessages: true,
      initialScrollTarget: { messageId: 'historical-user' },
      onReturnToLatest,
    };
    act(() => {
      renderer = create(<MessageList {...listProps(messages, overrides)} />);
    });
    await loadList();
    mockListScrollToEnd.mockClear();
    act(() => {
      renderer?.update(
        <MessageList {...listProps(messages, { ...overrides, enteringMessageId: 'new-user' })} />,
      );
    });
    await act(async () => flushAnimationFrames());
    expect(onReturnToLatest).toHaveBeenCalledTimes(1);
    expect(mockListScrollToEnd).not.toHaveBeenCalled();
  });

  test.each(['drag', 'dataset switch'] as const)(
    'cancels the scheduled send scroll when a %s takes precedence',
    async (interruption) => {
      const messages = [createMessage('user-1', 'user')];
      act(() => {
        renderer = create(<MessageList {...listProps(messages)} />);
      });
      await loadList();
      mockListScrollToEnd.mockClear();
      const nextMessages = [...messages, createMessage('user-2', 'user')];
      act(() => {
        renderer?.update(
          <MessageList {...listProps(nextMessages, { enteringMessageId: 'user-2' })} />,
        );
      });
      act(() => {
        if (interruption === 'drag') {
          mockLatestListProps?.onScrollBeginDrag?.();
        } else {
          renderer?.update(
            <MessageList
              {...listProps([createMessage('other-user', 'user')], {
                dataKey: 'session-2',
                initialLayoutReady: false,
              })}
            />,
          );
        }
      });
      await act(async () => flushAnimationFrames());
      expect(mockListScrollToEnd).not.toHaveBeenCalled();
    },
  );

  test('waits for a pending send-time keyboard dismissal before scrolling to the sent message', async () => {
    const messages = [createMessage('user-1', 'user')];
    mockListState = { ...mockListState, contentLength: 900, scroll: 100 };
    const isKeyboardDismissPending = mockCreateSharedValue(false);
    act(() => {
      renderer = create(<MessageList {...listProps(messages, { isKeyboardDismissPending })} />);
    });
    await loadList();
    mockListScrollToEnd.mockClear();

    const nextMessages = [...messages, createMessage('user-2', 'user')];
    isKeyboardDismissPending.set(true);
    act(() => {
      renderer?.update(
        <MessageList
          {...listProps(nextMessages, {
            enteringMessageId: 'user-2',
            isKeyboardDismissPending,
          })}
        />,
      );
    });
    // The new rows can change native content size before the keyboard starts to close.
    act(() => mockLatestListProps?.onContentSizeChange?.(390, 696));
    await act(async () => flushAnimationFrames());
    expect(mockListScrollToEnd).not.toHaveBeenCalled();

    act(() => {
      mockKeyboardHandlers.onStart?.({} as never);
    });
    isKeyboardDismissPending.set(false);
    act(() => {
      mockKeyboardHandlers.onEnd?.({} as never);
    });
    await act(async () => flushAnimationFrames());
    expect(mockListScrollToEnd).toHaveBeenCalledTimes(1);
    expect(mockListScrollToEnd).toHaveBeenCalledWith({ animated: true });
  });

  test.each([
    { lift: 0, scroll: 100, contentLength: 900, expectedOffset: null },
    { lift: 252, scroll: 100, contentLength: 900, expectedOffset: 248 },
    { lift: 252, scroll: 300, contentLength: 900, expectedOffset: null },
    { lift: 252, scroll: 740, contentLength: 1416, expectedOffset: 764 },
  ])(
    'recovers a missing dismissal event at $scroll without animating into a disappearing inset of $lift',
    async ({ lift, scroll, contentLength, expectedOffset }) => {
      jest.useFakeTimers();
      try {
        const messages = [createMessage('user-1', 'user')];
        mockListState = { ...mockListState, contentLength, scroll };
        const isKeyboardDismissPending = mockCreateSharedValue(false);
        act(() => {
          renderer = create(<MessageList {...listProps(messages, { isKeyboardDismissPending })} />);
        });
        await loadList();
        mockListScrollToEnd.mockClear();
        if (lift > 0) {
          mockKeyboardHeight.set(-(lift + 26));
          mockKeyboardProgress.set(1);
        }

        const nextMessages = [...messages, createMessage('user-2', 'user')];
        isKeyboardDismissPending.set(true);
        act(() => {
          renderer?.update(
            <MessageList
              {...listProps(nextMessages, {
                enteringMessageId: 'user-2',
                isKeyboardDismissPending,
              })}
            />,
          );
        });
        await act(async () => flushAnimationFrames());
        expect(mockListScrollToEnd).not.toHaveBeenCalled();
        expect(mockListScrollToOffset).not.toHaveBeenCalled();
        act(() => {
          jest.advanceTimersByTime(180);
        });
        await act(async () => flushAnimationFrames());
        if (lift === 0) {
          expect(mockListScrollToEnd).toHaveBeenCalledTimes(1);
          expect(mockListScrollToEnd).toHaveBeenCalledWith({ animated: true });
        } else {
          expect(mockListScrollToEnd).not.toHaveBeenCalled();
        }
        if (expectedOffset === null) {
          expect(mockListScrollToOffset).not.toHaveBeenCalled();
        } else {
          expect(mockListScrollToOffset).toHaveBeenCalledTimes(1);
          expect(mockListScrollToOffset).toHaveBeenCalledWith({
            animated: false,
            offset: expectedOffset,
          });
        }
      } finally {
        jest.useRealTimers();
      }
    },
  );

  describe('content growth while the keyboard dismissal is late', () => {
    let isKeyboardDismissPending: SharedValue<boolean>;

    beforeEach(async () => {
      jest.useFakeTimers({ doNotFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
      isKeyboardDismissPending = mockCreateSharedValue(false);
      const messages = [createMessage('user-1', 'user'), createMessage('reply', 'assistant')];
      act(() => {
        renderer = create(<MessageList {...listProps(messages, { isKeyboardDismissPending })} />);
      });
      await loadList();
      mockListScrollToEnd.mockClear();
      mockListState.scroll = 300;
      mockLatestListProps?.sharedValues?.scrollOffset.set(300);
      mockKeyboardHeight.set(-278);
      mockKeyboardProgress.set(1);
      isKeyboardDismissPending.set(true);
    });

    function send(
      rowReady = true,
      bottomAccessoryHeight?: SharedValue<number>,
      enteringMessageId = 'user-2',
    ) {
      const messages = [createMessage('user-1', 'user')];
      if (rowReady) messages.push(createMessage('user-2', 'user'));
      messages.push(createMessage('reply', 'assistant'));
      act(() => {
        renderer?.update(
          <MessageList
            {...listProps(messages, {
              bottomAccessoryHeight,
              enteringMessageId,
              isKeyboardDismissPending,
            })}
          />,
        );
      });
    }

    afterEach(() => {
      jest.useRealTimers();
    });

    async function advance(ms: number) {
      act(() => {
        jest.advanceTimersByTime(ms);
      });
      await act(async () => flushAnimationFrames());
      act(flushAnimatedReactions);
    }

    async function growTo(contentLength: number) {
      mockListState.contentLength = contentLength;
      act(() => mockLatestListProps?.onContentSizeChange?.(390, contentLength - 252));
      await advance(0);
    }

    test.each(['UI task', 'spring'])(
      'preserves the pending %s until the send actually takes over',
      async (phase) => {
        isKeyboardDismissPending.set(false);
        mockListState.contentLength = 1_000;
        if (phase === 'UI task') mockPendingUI = [];
        try {
          act(() => mockLatestListProps?.onContentSizeChange?.(390, 748));
          act(flushAnimationFrames);
          if (phase === 'UI task') expect(mockPendingUI).toHaveLength(1);
          if (phase === 'spring') expect(mockFollowSpring).toHaveBeenCalledWith(600);
          send();
          send(true, undefined, 'user-3');
          act(() => mockPendingUI?.forEach((run) => run()));
          mockPendingUI = undefined;
          act(flushAnimatedReactions);
          expect(mockScrollTo.mock.calls).toEqual([[expect.anything(), 0, 600, false]]);
          await advance(0);
          expect(mockFollowSpring.mock.calls).toEqual([[600]]);
          expect(mockScrollTo).toHaveBeenCalledTimes(1);
          expect(mockListScrollToEnd).not.toHaveBeenCalled();
        } finally {
          mockPendingUI = undefined;
        }
      },
    );

    test('waits for a usable range if dismissal recovery fires before measurement', async () => {
      mockListState.contentLength = 1_000;
      send(false);
      await advance(0);
      expect(mockListScrollToOffset.mock.calls).toEqual([[{ animated: false, offset: 348 }]]);
      mockListState.scrollLength = 0;
      await advance(500);
      expect(mockScrollTo).not.toHaveBeenCalled();
      expect(mockListScrollToEnd).not.toHaveBeenCalled();

      mockListState.scrollLength = 400;
      act(() => mockLatestListProps?.onLayout?.(layoutEvent(400)));
      await advance(0);
      expect(mockScrollTo).toHaveBeenCalledWith(expect.anything(), 0, 600, false);
    });

    test.each([179, 180])(
      'resumes interrupted growth when a follow-up replaces a dismissal wait at %i ms',
      async (elapsed) => {
        isKeyboardDismissPending.set(false);
        mockListState.contentLength = 1_000;
        mockFollowSpring.mockReturnValueOnce(375);
        act(() => mockLatestListProps?.onContentSizeChange?.(390, 748));
        act(flushAnimationFrames);
        expect(mockFollowSpring.mock.calls).toEqual([[600]]);
        expect(frameCallbacks.size).toBe(0);
        mockFollowSpring.mockClear();

        isKeyboardDismissPending.set(true);
        send();
        act(() => jest.advanceTimersByTime(elapsed));
        expect(frameCallbacks.size).toBe(elapsed === 180 ? 1 : 0);
        // Refocusing clears the pending flag even if the keyboard did not move.
        isKeyboardDismissPending.set(false);
        send(true, undefined, 'user-3');
        await advance(0);
        expect(mockFollowSpring.mock.calls).toEqual([[600]]);
        expect(mockScrollTo.mock.calls).toEqual([[expect.anything(), 0, 600, false]]);
        expect(mockListScrollToEnd).not.toHaveBeenCalled();
        expect(frameCallbacks.size).toBe(0);
      },
    );

    test('recovers a resize consumed by a send that was waiting for dismissal', async () => {
      send();
      await growTo(1_100);
      expect(mockScrollTo).not.toHaveBeenCalled();
      isKeyboardDismissPending.set(false);
      mockKeyboardHeight.set(0);
      mockKeyboardProgress.set(0);
      mockListState.contentLength = 848;
      send(true, undefined, 'user-3');
      await advance(0);
      expect(mockScrollTo.mock.calls).toEqual([[expect.anything(), 0, 448, false]]);
      await advance(500);
      expect(mockListScrollToEnd).not.toHaveBeenCalled();
    });

    test.each(['frame', 'UI task', 'spring'])(
      'replaces an old stream %s with the dismissed edge while a follow-up is queued',
      async (phase) => {
        isKeyboardDismissPending.set(false);
        mockListState.contentLength = 1_000;
        if (phase === 'UI task') mockPendingUI = [];
        if (phase === 'spring') mockFollowSpring.mockReturnValueOnce(375);
        try {
          act(() => mockLatestListProps?.onContentSizeChange?.(390, 748));
          if (phase !== 'frame') act(flushAnimationFrames);
          if (phase === 'UI task') expect(mockPendingUI).toHaveLength(1);
          if (phase === 'spring') expect(mockFollowSpring).toHaveBeenCalledWith(600);
          mockFollowSpring.mockClear();

          isKeyboardDismissPending.set(true);
          send(false);
          act(() => mockPendingUI?.forEach((run) => run()));
          mockPendingUI = undefined;
          await advance(0);
          expect(mockScrollTo).not.toHaveBeenCalled();
          expect(mockFollowSpring).not.toHaveBeenCalled();
          expect(mockListScrollToOffset.mock.calls).toEqual([[{ animated: false, offset: 348 }]]);
          expect(mockListScrollToEnd).not.toHaveBeenCalled();
          await advance(499);
          expect(mockScrollTo).not.toHaveBeenCalled();
          await advance(1);
          expect(mockScrollTo).toHaveBeenCalledWith(expect.anything(), 0, 600, false);
        } finally {
          mockPendingUI = undefined;
        }
      },
    );

    test.each(['following', 'reading'])(
      'resumes %s after the keyboard closes while a follow-up is queued',
      async (mode) => {
        mockListState.start = 1;
        if (mode === 'reading') {
          act(() => {
            mockLatestListProps?.onScrollBeginDrag?.();
            mockLatestListProps?.onScrollEndDrag?.();
          });
          await advance(0);
          expect(cacheService.get('chat.scroll_anchor.session-1')).toEqual({
            key: 'reply',
            offset: 100,
          });
        }
        send(false);
        act(() => mockKeyboardHandlers.onStart?.({} as never));
        await growTo(1_100);
        expect(mockScrollTo).not.toHaveBeenCalled();
        mockListState.contentLength = 848;
        if (mode === 'reading') mockListState.scroll = 280;
        mockKeyboardHeight.set(0);
        mockKeyboardProgress.set(0);
        isKeyboardDismissPending.set(false);
        act(() => mockKeyboardHandlers.onEnd?.({} as never));
        await advance(0);
        if (mode === 'following') {
          expect(mockScrollTo).toHaveBeenCalledWith(expect.anything(), 0, 448, false);
        } else {
          expect(mockScrollTo).not.toHaveBeenCalled();
          expect(cacheService.get('chat.scroll_anchor.session-1')).toEqual({
            key: 'reply',
            offset: 80,
          });
        }
        expect(mockListScrollToEnd).not.toHaveBeenCalled();
        expect(mockListScrollToOffset).not.toHaveBeenCalled();
        send();
        await advance(0);
        expect(mockListScrollToEnd).toHaveBeenCalledTimes(1);
      },
    );

    test.each([80, 180])(
      'keeps following when a queued follow-up supersedes a ready send after %i ms',
      async (delay) => {
        send();
        act(() => {
          jest.advanceTimersByTime(delay);
          renderer?.update(
            <MessageList
              {...listProps(
                [
                  createMessage('user-1', 'user'),
                  createMessage('user-2', 'user'),
                  createMessage('reply', 'assistant'),
                ],
                { enteringMessageId: 'user-3', isKeyboardDismissPending },
              )}
            />,
          );
        });
        await growTo(1_000);
        expect(mockListScrollToOffset.mock.calls).toEqual([[{ animated: false, offset: 348 }]]);
        act(() => mockKeyboardHandlers.onStart?.({} as never));
        await growTo(1_100);
        mockListState.contentLength = 848;
        mockKeyboardHeight.set(0);
        mockKeyboardProgress.set(0);
        isKeyboardDismissPending.set(false);
        act(() => mockKeyboardHandlers.onEnd?.({} as never));
        await advance(0);
        expect(mockScrollTo).toHaveBeenCalledWith(expect.anything(), 0, 448, false);
        expect(mockListScrollToEnd).not.toHaveBeenCalled();
      },
    );

    test.each([
      { viewport: 420, accessory: 78, total: 1_814, target: 1_158 },
      { viewport: 280, accessory: 0, total: 1_736, target: 1_220 },
    ])(
      'keeps the early correction above an uncapped accessory of $accessory',
      async ({ viewport, accessory, total, target }) => {
        mockKeyboardHeight.set(-262);
        mockListState = { ...mockListState, contentLength: total, scrollLength: viewport };
        send(true, mockCreateSharedValue(accessory));
        await advance(180);
        expect(mockListScrollToOffset.mock.calls).toEqual([[{ animated: false, offset: target }]]);
        expect(mockListScrollToEnd).not.toHaveBeenCalled();
      },
    );

    test.each([
      { viewport: 280, accessory: 78, closed: 78, ready: true, target: 1_298 },
      { viewport: 320, accessory: 120, closed: 120, ready: true, target: 1_600 },
      { viewport: 320, accessory: 120, closed: 78, ready: true, target: 1_558 },
      { viewport: 320, accessory: 120, closed: 78, ready: false, target: 1_558 },
      { viewport: 320, accessory: 84, closed: 42, ready: true, target: 1_522 },
    ])(
      'waits for the measured edge when $accessory fills $viewport and shrinks to $closed (ready=$ready)',
      async ({ viewport, accessory, closed, ready, target }) => {
        const height = mockCreateSharedValue(accessory);
        const content = viewport === 280 ? 1_500 : 1_800;
        mockKeyboardHeight.set(-262);
        mockListState = {
          ...mockListState,
          contentLength: content + viewport,
          scrollLength: viewport,
        };
        send(ready, height);
        await advance(180);
        expect(mockListScrollToOffset).not.toHaveBeenCalled();
        expect(mockScrollTo).not.toHaveBeenCalled();

        act(() => mockKeyboardHandlers.onStart?.({} as never));
        height.set(closed);
        mockListState.contentLength = content + closed;
        mockKeyboardHeight.set(0);
        mockKeyboardProgress.set(0);
        isKeyboardDismissPending.set(false);
        act(() => mockKeyboardHandlers.onEnd?.({} as never));
        await advance(0);
        expect(mockScrollTo.mock.calls).toEqual([[expect.anything(), 0, target, false]]);
        expect(mockListScrollToEnd).not.toHaveBeenCalled();
      },
    );

    test.each([true, false])(
      'recovers a capped viewport when the keyboard stays open (ready=%s)',
      async (ready) => {
        mockKeyboardHeight.set(-262);
        mockListState = { ...mockListState, contentLength: 2_120, scrollLength: 320 };
        send(ready, mockCreateSharedValue(120));
        await advance(ready ? 180 : 0);
        await advance(499);
        expect(mockListScrollToOffset).not.toHaveBeenCalled();
        expect(mockScrollTo).not.toHaveBeenCalled();
        await advance(1);
        expect(mockScrollTo.mock.calls).toEqual([[expect.anything(), 0, 1_800, false]]);
        expect(mockListScrollToEnd).not.toHaveBeenCalled();
      },
    );

    test('waits for a measured viewport and uses the latest accessory during recovery', async () => {
      const height = mockCreateSharedValue(78);
      mockKeyboardHeight.set(-262);
      mockListState = { ...mockListState, contentLength: 1_500, scrollLength: 0 };
      send(true, height);
      await advance(180);
      expect(mockListScrollToOffset).not.toHaveBeenCalled();
      expect(mockListScrollToEnd).not.toHaveBeenCalled();
      mockListState = { ...mockListState, contentLength: 1_780, scrollLength: 280 };
      act(() => mockLatestListProps?.onLayout?.(layoutEvent(280)));
      await advance(0);
      expect(mockListScrollToOffset).not.toHaveBeenCalled();

      height.set(30);
      mockListState.contentLength = 1_786;
      act(() => mockLatestListProps?.onContentSizeChange?.(390, 1_520));
      await advance(0);
      expect(mockListScrollToOffset.mock.calls).toEqual([[{ animated: false, offset: 1_270 }]]);
      act(() => mockKeyboardHandlers.onStart?.({} as never));
      await growTo(1_820);
      expect(mockListScrollToOffset).toHaveBeenCalledTimes(1);
      expect(mockScrollTo).not.toHaveBeenCalled();
    });

    test.each(['before timeout', 'during recovery', 'after recovery', 'queued'])(
      'ignores stale list dimensions when the viewport collapses (%s)',
      async (timing) => {
        const height = mockCreateSharedValue(120);
        mockKeyboardHeight.set(-262);
        mockListState = { ...mockListState, contentLength: 2_556, scrollLength: 450 };
        act(() => mockLatestListProps?.onLayout?.(layoutEvent(450)));
        send(timing !== 'queued', height);
        // The keyboard adapter drops its inset at zero height, but the list
        // keeps its previous scrollLength until the next positive layout.
        mockListState.contentLength = 2_200;
        act(() => mockLatestListProps?.onLayout?.(layoutEvent(0)));
        if (timing !== 'before timeout') await advance(180);
        if (timing === 'after recovery' || timing === 'queued') await advance(500);
        act(() => mockKeyboardHandlers.onStart?.({} as never));
        height.set(78);
        mockKeyboardHeight.set(0);
        mockKeyboardProgress.set(0);
        isKeyboardDismissPending.set(false);
        act(() => mockKeyboardHandlers.onEnd?.({} as never));
        await advance(0);
        expect(mockListScrollToOffset).not.toHaveBeenCalled();
        expect(mockListScrollToEnd).not.toHaveBeenCalled();
        expect(mockScrollTo).not.toHaveBeenCalled();

        mockListState.contentLength = 2_278;
        act(() => mockLatestListProps?.onLayout?.(layoutEvent(450)));
        await advance(0);
        expect(mockScrollTo.mock.calls).toEqual([[expect.anything(), 0, 1_828, false]]);
      },
    );

    test('retains the remaining dismissal window if the viewport reopens early', async () => {
      mockListState.contentLength = 1_000;
      send();
      act(() => mockLatestListProps?.onLayout?.(layoutEvent(0)));
      await advance(180);
      expect(mockListScrollToOffset).not.toHaveBeenCalled();
      act(() => mockLatestListProps?.onLayout?.(layoutEvent(400)));
      await advance(0);
      expect(mockListScrollToOffset.mock.calls).toEqual([[{ animated: false, offset: 348 }]]);
      await advance(499);
      expect(mockScrollTo).not.toHaveBeenCalled();
      await advance(1);
      expect(mockScrollTo).toHaveBeenCalledWith(expect.anything(), 0, 600, false);
    });

    test('does not expire the recovery into an unmeasured viewport', async () => {
      mockListState.scrollLength = 0;
      send();
      await advance(180);
      await advance(500);
      expect(mockListScrollToEnd).not.toHaveBeenCalled();
      expect(mockListScrollToOffset).not.toHaveBeenCalled();
      mockListState.scrollLength = 400;
      act(() => mockLatestListProps?.onLayout?.(layoutEvent(400)));
      await advance(0);
      expect(mockScrollTo).toHaveBeenCalledWith(expect.anything(), 0, 500, false);
    });

    test('follows only growth beyond the dismissed edge until the keyboard takes over', async () => {
      send();
      await advance(180);
      await advance(50);
      await growTo(920);
      expect(mockListScrollToOffset).not.toHaveBeenCalled();
      expect(mockListScrollToEnd).not.toHaveBeenCalled();
      expect(mockScrollTo).not.toHaveBeenCalled();

      await growTo(1_000);
      expect(mockListScrollToOffset.mock.calls).toEqual([[{ animated: false, offset: 348 }]]);
      await advance(250);
      act(() => mockKeyboardHandlers.onStart?.({} as never));
      await growTo(1_020);
      await advance(1_000);
      expect(mockListScrollToOffset).toHaveBeenCalledTimes(1);
      expect(mockListScrollToEnd).not.toHaveBeenCalled();
      expect(mockScrollTo).not.toHaveBeenCalled();

      mockListState.contentLength = 768;
      mockKeyboardHeight.set(0);
      mockKeyboardProgress.set(0);
      isKeyboardDismissPending.set(false);
      act(() => mockKeyboardHandlers.onEnd?.({} as never));
      await advance(0);
      expect(mockScrollTo).toHaveBeenCalledWith(expect.anything(), 0, 368, false);
    });

    test('reaches the visible edge if the keyboard never starts closing', async () => {
      send();
      await advance(180);
      await growTo(920);
      expect(mockScrollTo).not.toHaveBeenCalled();
      await advance(499);
      expect(mockScrollTo).not.toHaveBeenCalled();
      await advance(1);
      expect(mockScrollTo).toHaveBeenCalledWith(expect.anything(), 0, 520, false);
      await growTo(940);
      expect(mockScrollTo).toHaveBeenLastCalledWith(expect.anything(), 0, 540, false);
    });

    test.each([80, 230])(
      'a second send at %i ms waits for its own row and dismissal',
      async (ms) => {
        send();
        await advance(ms);
        const rows = [
          createMessage('user-1', 'user'),
          createMessage('user-2', 'user'),
          createMessage('reply', 'assistant'),
        ];
        const props = { enteringMessageId: 'user-3', isKeyboardDismissPending };
        act(() => {
          renderer?.update(<MessageList {...listProps(rows, props)} />);
        });
        await advance(230 - ms);
        await growTo(920);
        expect(mockScrollTo).not.toHaveBeenCalled();
        await advance(30);
        mockListState.contentLength = 1_000;
        act(() => {
          renderer?.update(
            <MessageList {...listProps([...rows, createMessage('user-3', 'user')], props)} />,
          );
        });
        await advance(179);
        expect(mockListScrollToOffset).not.toHaveBeenCalled();
        await advance(1);
        expect(mockListScrollToOffset.mock.calls).toEqual([[{ animated: false, offset: 348 }]]);
        await advance(40);
        act(() => mockKeyboardHandlers.onStart?.({} as never));
        await advance(1_000);
        expect(mockListScrollToEnd).not.toHaveBeenCalled();
        expect(mockScrollTo).not.toHaveBeenCalled();
      },
    );

    test('releases the visible edge if neither the first sent row nor a dismissal arrives', async () => {
      send(false);
      await advance(230);
      await growTo(920);
      expect(mockScrollTo).not.toHaveBeenCalled();
      send(false);
      await advance(270);
      expect(mockScrollTo).toHaveBeenCalledWith(expect.anything(), 0, 520, false);
      expect(mockListScrollToEnd).not.toHaveBeenCalled();
      expect(mockListScrollToOffset).not.toHaveBeenCalled();
    });

    test('keeps following normally before a sent row when no keyboard dismissal is pending', async () => {
      isKeyboardDismissPending.set(false);
      send(false);
      await growTo(920);
      expect(mockScrollTo).toHaveBeenCalledWith(expect.anything(), 0, 520, false);
      expect(mockListScrollToEnd).not.toHaveBeenCalled();
    });

    test('keeps a reader in place while the sent row is missing', async () => {
      act(() => {
        mockLatestListProps?.onScrollBeginDrag?.();
        mockLatestListProps?.onScrollEndDrag?.();
      });
      await advance(0);
      send(false);
      await growTo(1_000);
      await advance(1_000);
      expect(mockListScrollToOffset).not.toHaveBeenCalled();
      expect(mockListScrollToEnd).not.toHaveBeenCalled();
      expect(mockScrollTo).not.toHaveBeenCalled();
      send();
      await advance(180);
      expect(mockListScrollToOffset.mock.calls).toEqual([[{ animated: false, offset: 348 }]]);
    });

    test('uses the full keyboard inset again on refocus', async () => {
      send();
      await advance(180);
      isKeyboardDismissPending.set(false);
      await growTo(920);
      expect(mockScrollTo).toHaveBeenCalledWith(expect.anything(), 0, 520, false);
      expect(mockListScrollToOffset).not.toHaveBeenCalled();
    });

    test.each([80, 230])(
      'a drag at %i ms releases the send and lets the user follow again',
      async (ms) => {
        send();
        await advance(ms);
        act(() => mockLatestListProps?.onScrollBeginDrag?.());
        await growTo(920);
        expect(mockScrollTo).not.toHaveBeenCalled();
        mockListState.scroll = 520;
        mockLatestListProps?.sharedValues?.scrollOffset.set(520);
        act(() => mockLatestListProps?.onScrollEndDrag?.());
        await advance(0);
        await growTo(940);
        expect(mockScrollTo).toHaveBeenCalledWith(expect.anything(), 0, 540, false);
        await advance(1_000);
        expect(mockListScrollToEnd).not.toHaveBeenCalled();
        expect(mockListScrollToOffset).not.toHaveBeenCalled();
        expect(mockScrollTo).toHaveBeenCalledTimes(1);
      },
    );

    test('does not correct another conversation when the dismissal never arrives', async () => {
      send();
      await advance(180);
      act(() => {
        renderer?.update(
          <MessageList
            {...listProps([createMessage('other', 'user')], { dataKey: 'session-2' })}
          />,
        );
      });
      await loadList();
      mockListScrollToEnd.mockClear();
      await advance(1_000);
      expect(mockScrollTo).not.toHaveBeenCalled();
      expect(mockListScrollToEnd).not.toHaveBeenCalled();
      expect(mockListScrollToOffset).not.toHaveBeenCalled();
    });
  });

  test('hands a Draft list to its durable Session without restoring or scrolling again', async () => {
    const pending = [
      { ...createMessage('user-1', 'user'), status: 'pending' as const },
      { ...createMessage('assistant-1', 'assistant'), status: 'pending' as const },
    ];
    act(() => {
      renderer = create(
        <MessageList
          {...listProps(pending, {
            dataKey: 'session-1',
            enteringMessageId: 'user-1',
          })}
        />,
      );
    });
    await loadList();
    const keys = pending.map((message) => mockLatestListProps!.keyExtractor!(message));
    expect(mockLatestListProps?.keyboardLiftBehavior).toBe('persistent');
    mockListScrollToEnd.mockClear();
    mockListScrollToIndex.mockClear();
    mockKeyboardDismiss.mockClear();
    const accepted = pending.map((message) => ({ ...message, status: 'success' as const }));
    await act(async () => {
      renderer?.update(
        <MessageList
          {...listProps(accepted, {
            dataKey: 'session-1',
            enteringMessageId: 'user-1',
          })}
        />,
      );
    });
    expect(accepted.map((message) => mockLatestListProps!.keyExtractor!(message))).toEqual(keys);
    expect(mockListScrollToEnd).not.toHaveBeenCalled();
    expect(mockListScrollToIndex).not.toHaveBeenCalled();
    expect(mockKeyboardDismiss).not.toHaveBeenCalled();

    mockListState.contentLength = 1_200;
    act(() => mockLatestListProps?.onContentSizeChange?.(390, 1_200));
    act(flushAnimationFrames);
    act(flushAnimatedReactions);
    expect(mockScrollTo).toHaveBeenLastCalledWith(expect.anything(), 0, 800, false);
    expect(mockListScrollToEnd).not.toHaveBeenCalled();

    mockListState.isAtEnd = false;
    mockListState.start = 0;
    mockListState.scroll = 32;
    act(() => {
      mockLatestListProps?.onScrollBeginDrag?.();
      mockLatestListProps?.onScroll?.(scrollEvent());
    });
    expect(mockLatestListProps?.keyboardLiftBehavior).toBe('never');
    expect(cacheService.get('chat.scroll_anchor.session-1')).toEqual({ key: 'user-1', offset: 32 });
  });

  test('the explicit scroll button returns reading mode to the live edge', async () => {
    const messages = [createMessage('user-1', 'user')];
    act(() => {
      renderer = create(<MessageList {...listProps(messages)} />);
    });
    await loadList();
    mockListScrollToEnd.mockClear();
    mockListState = { ...mockListState, contentLength: 500, isAtEnd: false, scroll: 0 };

    act(() => {
      mockLatestListProps?.onLayout?.(layoutEvent(400));
      mockLatestListProps?.onContentSizeChange?.(390, 500);
      mockLatestListProps?.onScrollBeginDrag?.();
    });
    act(flushAnimatedReactions);
    expect(mockScrollButtonProps?.isAtBottom).toBe(false);

    act(() => mockScrollButtonProps?.onPress());
    expect(mockListScrollToEnd).toHaveBeenCalledWith({ animated: true });
    expect(mockScrollButtonProps?.isAtBottom).toBe(true);
  });

  test('updates scrollProgress shared value from scrollOffset, content height, and viewport', async () => {
    const messages = [createMessage('user-1', 'user'), createMessage('assistant-1', 'assistant')];
    const scrollProgress = mockCreateSharedValue(1);
    act(() => {
      renderer = create(<MessageList {...listProps(messages, { scrollProgress })} />);
    });
    await loadList();

    act(() => {
      mockLatestListProps?.onLayout?.(layoutEvent(400));
      mockLatestListProps?.onContentSizeChange?.(390, 1_200);
      mockLatestListProps?.sharedValues?.scrollOffset.set(400);
    });
    act(flushAnimatedReactions);
    expect(scrollProgress.get()).toBeCloseTo(0.5);

    act(() => {
      mockLatestListProps?.sharedValues?.scrollOffset.set(0);
    });
    act(flushAnimatedReactions);
    expect(scrollProgress.get()).toBe(0);
  });

  test('gives image taps to share selection without remounting the transcript', () => {
    const messages = [createMessage('assistant-1', 'assistant')];
    const list = (selection: boolean) => <MessageList {...listProps(messages, { selection })} />;
    const imagePress = () =>
      renderer!.root.findByType(MarkdownTextConfigProvider).props.onImagePress;

    act(() => {
      renderer = create(list(false));
    });
    expect(imagePress()).toEqual(expect.any(Function));
    act(() => renderer?.update(list(true)));
    expect(imagePress()).toBeUndefined();
    act(() => renderer?.update(list(false)));
    expect(imagePress()).toEqual(expect.any(Function));
    expect(mockListMounts).toBe(1);
  });

  test('places a trailing assistant note outside measured rows and hides it during selection', () => {
    const messages = [createMessage('assistant-1', 'assistant')];
    const assistantFooter = <Text>note</Text>;
    const list = (selection: boolean) => (
      <MessageList {...listProps(messages, { assistantFooter, selection })} />
    );
    act(() => {
      renderer = create(list(false));
    });
    expect(renderer!.root.findByProps({ children: 'note' })).toBeDefined();
    expect(mockLatestListProps?.data).toBe(messages);
    act(() => renderer?.update(list(true)));
    expect(mockLatestListProps?.ListFooterComponent).toBeUndefined();
    act(() => renderer?.update(list(false)));
    expect(renderer!.root.findByProps({ children: 'note' })).toBeDefined();
    expect(mockListMounts).toBe(1);
  });

  test('does not shrink the scroll range before the appended rows take over the footer', () => {
    const previous = createMessage('previous', 'assistant');
    const messages = [
      previous,
      createMessage('question', 'user'),
      createMessage('next', 'assistant'),
    ];
    const list = (rows: MessageListItem[], note: string | null, dataKey = 'chat') => (
      <MessageList
        {...listProps(rows, {
          dataKey,
          assistantFooter: note ? <Text>{note}</Text> : <></>,
        })}
      />
    );
    act(() => {
      renderer = create(list([previous], 'previous note'));
    });
    const owner = mockLatestListProps!.ref;
    act(() => renderer!.update(list(messages, null)));
    expect(mockLatestListProps!.ref).toBe(owner);
    expect(renderer!.root.findByProps({ children: 'previous note' })).toBeDefined();
    const [event, placed] = mockListen.mock.lastCall!;
    expect(event).toBe('lastItemKeys');
    act(() => placed(['previous']));
    expect(renderer!.root.findByProps({ children: 'previous note' })).toBeDefined();
    act(() => placed(['next']));
    expect(renderer!.root.findAllByProps({ children: 'previous note' })).toHaveLength(0);
    expect(mockListen.mock.results.at(-1)!.value).toHaveBeenCalledTimes(1);
    act(() => renderer!.update(list(messages, 'new note')));
    expect(renderer!.root.findByProps({ children: 'new note' })).toBeDefined();
    expect(mockListMounts).toBe(1);
    act(() => renderer!.update(list([previous], null, 'other')));
    expect(renderer!.root.findAllByProps({ children: 'new note' })).toHaveLength(0);
    expect(mockListMounts).toBe(2);
  });

  test('keeps layout, pagination, role dispatch, and Android keyboard semantics', () => {
    const originalPlatformOS = Platform.OS;
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
    const messages = [createMessage('user-1', 'user'), createMessage('assistant-1', 'assistant')];
    const onLoadOlder = jest.fn(async () => undefined);

    try {
      act(() => {
        renderer = create(
          <MessageList
            {...listProps(messages, { keyboardShouldPersistTaps: 'always', onLoadOlder })}
          />,
        );
      });
      act(() => mockLatestListProps?.onStartReached?.());

      expect(mockRenderMessage).toHaveBeenNthCalledWith(1, messages[0]);
      expect(mockRenderMessage).toHaveBeenNthCalledWith(2, messages[1]);
      expect(mockLatestListProps?.getItemType?.(messages[0])).toBe('user');
      expect(mockLatestListProps?.getItemType?.(messages[1])).toBe('assistant');
      expect(mockLatestListProps?.keyboardDismissMode).toBe('on-drag');
      expect(mockLatestListProps?.keyboardShouldPersistTaps).toBe('always');
      expect(mockLatestListProps?.contentContainerStyle).toEqual({
        paddingBottom: 80,
        paddingTop: 12,
      });
      expect(mockLatestListProps?.showsVerticalScrollIndicator).toBe(false);
      // An explicit width overrides LegendList's pinned width after a near-zero measurement.
      expect(mockLatestListProps?.style).toEqual({ width: '100%' });
      expect(onLoadOlder).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(Platform, 'OS', { configurable: true, value: originalPlatformOS });
    }
  });

  test('does not animate a fraction of a point after the keyboard pins a short chat', async () => {
    const messages = [createMessage('assistant-1', 'assistant')];
    act(() => {
      renderer = create(<MessageList {...listProps(messages)} />);
    });
    await loadList();
    mockListState = { ...mockListState, contentLength: 940.38, scrollLength: 923 };
    act(() => {
      mockLatestListProps?.sharedValues?.scrollOffset.set(17.14);
      mockLatestListProps?.onLayout?.(layoutEvent(923));
      mockLatestListProps?.onContentSizeChange?.(390, 940.38);
    });
    act(flushAnimationFrames);
    act(flushAnimatedReactions);
    expect(mockFollowSpring).not.toHaveBeenCalled();
    expect(mockScrollTo).not.toHaveBeenCalled();
  });

  test('does not pull a chat back when the keyboard reaches the new inset before the spring', async () => {
    const messages = [createMessage('assistant-1', 'assistant')];
    act(() => {
      renderer = create(<MessageList {...listProps(messages)} />);
    });
    await loadList();
    mockListState = { ...mockListState, contentLength: 990, scrollLength: 923 };
    mockFollowSpring.mockReturnValueOnce(19);
    act(() => {
      mockLatestListProps?.sharedValues?.scrollOffset.set(17);
      mockLatestListProps?.onLayout?.(layoutEvent(923));
      mockLatestListProps?.onContentSizeChange?.(390, 990);
    });
    act(flushAnimationFrames);
    expect(mockFollowSpring).toHaveBeenCalledWith(67);
    mockLatestListProps?.sharedValues?.scrollOffset.set(67);
    act(flushAnimatedReactions);
    expect(mockScrollTo).not.toHaveBeenCalled();
  });

  test('ignores an older measured edge after a second inset growth has already scrolled', async () => {
    const messages = [createMessage('assistant-1', 'assistant')];
    const bottomAccessoryHeight = mockCreateSharedValue(223);
    act(() => {
      renderer = create(<MessageList {...listProps(messages, { bottomAccessoryHeight })} />);
    });
    await loadList();
    mockKeyboardHeight.set(-278);
    mockKeyboardProgress.set(1);
    // JS queued the previous 215 point inset. The native list already applied 223.
    mockListState = { ...mockListState, contentLength: 982, scrollLength: 923 };
    act(() => {
      mockLatestListProps?.sharedValues?.scrollOffset.set(67);
      mockLatestListProps?.onLayout?.(layoutEvent(923));
      mockLatestListProps?.onContentSizeChange?.(390, 515);
    });
    act(flushAnimationFrames);
    act(flushAnimatedReactions);
    expect(mockScrollTo).not.toHaveBeenCalled();
  });

  async function loadInsetGrowthList(isKeyboardDismissPending?: SharedValue<boolean>) {
    const messages = [createMessage('assistant-1', 'assistant')];
    const bottomAccessoryHeight = mockCreateSharedValue(188);
    act(() => {
      renderer = create(
        <MessageList
          {...listProps(messages, { bottomAccessoryHeight, isKeyboardDismissPending })}
        />,
      );
    });
    await loadList();
    mockKeyboardHeight.set(-278);
    mockKeyboardProgress.set(1);
    mockListState = { ...mockListState, contentLength: 955, scroll: 32, scrollLength: 923 };
    act(() => {
      mockLatestListProps?.sharedValues?.scrollOffset.set(32);
      mockLatestListProps?.onLayout?.(layoutEvent(923));
      mockLatestListProps?.onContentSizeChange?.(390, 515);
    });
    act(flushAnimationFrames);
    act(flushAnimatedReactions);
    mockScrollTo.mockClear();

    function resize(height: number, rowGrowth = 0) {
      mockListState.contentLength = 515 + rowGrowth + 252 + height;
      bottomAccessoryHeight.set(height);
      act(flushAnimatedReactions);
    }
    const rows = [
      ...messages,
      createMessage('user-2', 'user'),
      createMessage('reply', 'assistant'),
    ];
    function send(enteringMessageId: string) {
      act(() => {
        renderer?.update(
          <MessageList
            {...listProps(rows, {
              bottomAccessoryHeight,
              enteringMessageId,
              isKeyboardDismissPending,
            })}
          />,
        );
      });
    }
    return { bottomAccessoryHeight, messages, resize, send };
  }

  test.each([
    { resizeFirst: false, rowGrowth: 0 },
    { resizeFirst: false, rowGrowth: 8 },
    { resizeFirst: true, rowGrowth: 0 },
    { resizeFirst: true, rowGrowth: 8 },
  ])(
    'retains an Android resize when a queued follow-up replaces the send frame (resize first $resizeFirst, row growth $rowGrowth)',
    async ({ resizeFirst, rowGrowth }) => {
      const platform = jest.replaceProperty(Platform, 'OS', 'android');
      try {
        const { resize, send } = await loadInsetGrowthList();
        mockListScrollToEnd.mockClear();
        if (!resizeFirst) send('user-2');
        resize(205);
        resize(223, rowGrowth);
        act(() => mockLatestListProps?.onContentSizeChange?.(390, 515 + rowGrowth));
        if (resizeFirst) send('user-2');
        send('user-3');
        act(flushAnimationFrames);
        act(flushAnimatedReactions);
        expect(mockListScrollToEnd).not.toHaveBeenCalled();
        expect(mockScrollTo.mock.calls).toEqual([[expect.anything(), 0, 67 + rowGrowth, false]]);
        expect(mockFollowSpring.mock.calls).toEqual(rowGrowth ? [[75]] : []);
      } finally {
        platform.restore();
      }
    },
  );

  test('animates Android message growth after a resize and keyboard dismissal', async () => {
    const platform = jest.replaceProperty(Platform, 'OS', 'android');
    try {
      const dismissing = mockCreateSharedValue(false);
      const { resize, send } = await loadInsetGrowthList(dismissing);
      mockListScrollToEnd.mockClear();
      resize(223);
      expect(frameCallbacks.size).toBe(1);
      dismissing.set(true);
      send('user-2');
      expect(frameCallbacks.size).toBe(0);
      act(() => mockKeyboardHandlers.onStart?.({} as never));
      mockKeyboardHeight.set(0);
      mockKeyboardProgress.set(0);
      dismissing.set(false);
      mockListState.scroll = 0;
      mockLatestListProps?.sharedValues?.scrollOffset.set(0);
      mockListState.contentLength = 515 + 223;
      act(() => mockKeyboardHandlers.onEnd?.({} as never));
      send('user-3');
      // 715 + 223 - 923 = 15. The old 252-point lift cannot pay for this growth.
      mockListState.contentLength = 715 + 223;
      act(() => mockLatestListProps?.onContentSizeChange?.(390, 715));
      act(flushAnimationFrames);
      act(flushAnimatedReactions);
      expect(mockFollowSpring.mock.calls).toEqual([[15]]);
      expect(mockScrollTo.mock.calls).toEqual([[expect.anything(), 0, 15, false]]);
      expect(mockListScrollToEnd).not.toHaveBeenCalled();
    } finally {
      platform.restore();
    }
  });

  test.each([false, true])(
    'keeps keyboard-end ownership when a follow-up arrives before the send frame (dragged %s)',
    async (dragged) => {
      const { send } = await loadInsetGrowthList();
      mockListScrollToEnd.mockClear();
      act(() => mockKeyboardHandlers.onStart?.({} as never));
      send('user-2');
      mockKeyboardHeight.set(0);
      mockKeyboardProgress.set(0);
      mockListState.contentLength = 915 + 188;
      act(() => mockLatestListProps?.onContentSizeChange?.(390, 915));
      act(flushAnimationFrames);
      act(() => mockKeyboardHandlers.onEnd?.({} as never));
      if (dragged) act(() => mockLatestListProps?.onScrollBeginDrag?.());
      send('user-3');
      act(flushAnimationFrames);
      act(flushAnimatedReactions);
      expect(mockListScrollToEnd).not.toHaveBeenCalled();
      expect(mockScrollTo.mock.calls).toEqual(dragged ? [] : [[expect.anything(), 0, 180, false]]);
    },
  );

  test('leaves an inset-only correction to iOS when a follow-up replaces a send', async () => {
    const platform = jest.replaceProperty(Platform, 'OS', 'ios');
    try {
      const { resize, send } = await loadInsetGrowthList();
      mockListScrollToEnd.mockClear();
      send('user-2');
      resize(205);
      resize(223);
      send('user-3');
      act(flushAnimationFrames);
      act(flushAnimatedReactions);
      expect(mockListScrollToEnd).not.toHaveBeenCalled();
      expect(mockScrollTo).not.toHaveBeenCalled();
      expect(mockFollowSpring).not.toHaveBeenCalled();
    } finally {
      platform.restore();
    }
  });

  test('does not repeat a scroll at the live edge when a follow-up replaces a send', async () => {
    mockReducedMotion = true;
    const { send } = await loadInsetGrowthList();
    mockListScrollToEnd.mockClear();
    mockListState.contentLength += 42;
    mockListState.scroll += 42;
    mockLatestListProps?.sharedValues?.scrollOffset.set(mockListState.scroll);
    act(() => mockLatestListProps?.onContentSizeChange?.(390, 557));
    expect(frameCallbacks.size).toBe(1);
    send('user-2');
    send('user-3');
    expect(frameCallbacks.size).toBe(1);
    act(flushAnimationFrames);
    act(flushAnimatedReactions);
    expect(mockListScrollToEnd).not.toHaveBeenCalled();
    expect(mockScrollTo).not.toHaveBeenCalled();
  });

  test('consumes an earlier layout once when the ready send completes normally', async () => {
    mockReducedMotion = true;
    const { send } = await loadInsetGrowthList();
    mockListScrollToEnd.mockClear();
    mockListState.contentLength += 100;
    act(() => mockLatestListProps?.onContentSizeChange?.(390, 615));
    send('user-2');
    await act(async () => {
      flushAnimationFrames();
      mockListState.scroll = 132;
      mockLatestListProps?.sharedValues?.scrollOffset.set(132);
      await Promise.resolve();
    });
    act(flushAnimationFrames);
    act(flushAnimatedReactions);
    expect(mockListScrollToEnd).toHaveBeenCalledTimes(1);
    expect(mockScrollTo).not.toHaveBeenCalled();
  });

  test.each(['same frame', 'content first', 'send queued', 'send in flight'])(
    'coalesces two missed Android inset adjustments into one direct scroll (%s)',
    async (phase) => {
      const platform = jest.replaceProperty(Platform, 'OS', 'android');
      try {
        const { bottomAccessoryHeight, messages, resize } = await loadInsetGrowthList();
        let completeScroll: (() => void) | undefined;
        if (phase === 'content first') {
          act(() => {
            mockLatestListProps?.onContentSizeChange?.(390, 514);
            mockLatestListProps?.onContentSizeChange?.(390, 515);
          });
        }
        if (phase === 'send queued' || phase === 'send in flight') {
          mockListScrollToEnd.mockImplementationOnce(
            () =>
              new Promise<void>((resolve) => {
                completeScroll = resolve;
              }),
          );
          const rows = [
            ...messages,
            createMessage('user-2', 'user'),
            createMessage('reply', 'assistant'),
          ];
          act(() => {
            renderer?.update(
              <MessageList
                {...listProps(rows, { bottomAccessoryHeight, enteringMessageId: 'user-2' })}
              />,
            );
          });
          if (phase === 'send in flight') act(flushAnimationFrames);
        }

        resize(205);
        resize(223);
        if (phase === 'send queued') act(flushAnimationFrames);
        if (phase === 'send queued' || phase === 'send in flight') {
          expect(completeScroll).toBeDefined();
          act(flushAnimationFrames);
          expect(mockScrollTo).not.toHaveBeenCalled();
          expect(mockFollowSpring).not.toHaveBeenCalled();
          await act(async () => completeScroll?.());
        }
        act(flushAnimationFrames);
        act(flushAnimatedReactions);
        expect(mockFollowSpring).not.toHaveBeenCalled();
        expect(mockScrollTo).toHaveBeenCalledTimes(1);
        expect(mockScrollTo).toHaveBeenCalledWith(expect.anything(), 0, 67, false);
      } finally {
        platform.restore();
      }
    },
  );

  test.each([
    { lastHeight: 223, rowGrowth: 8, target: 75, nativeOffset: 32, early: false },
    { lastHeight: 223, rowGrowth: 8, target: 75, nativeOffset: 49, early: false },
    { lastHeight: 223, rowGrowth: 8, target: 75, nativeOffset: 49, early: true },
    { lastHeight: 198, rowGrowth: 5, target: 47, nativeOffset: 32, early: false },
    { lastHeight: 188, rowGrowth: 8, target: 40, nativeOffset: 32, early: false },
  ])(
    'preserves streaming motion across Android inset changes at $lastHeight from $nativeOffset (early scroll $early)',
    async ({ lastHeight, rowGrowth, target, nativeOffset, early }) => {
      const platform = jest.replaceProperty(Platform, 'OS', 'android');
      try {
        const { resize } = await loadInsetGrowthList();
        if (early) mockLatestListProps?.sharedValues?.scrollOffset.set(nativeOffset);
        resize(205);
        mockLatestListProps?.sharedValues?.scrollOffset.set(nativeOffset);
        resize(lastHeight, rowGrowth);
        act(() => mockLatestListProps?.onContentSizeChange?.(390, 515 + rowGrowth));
        act(flushAnimationFrames);
        act(flushAnimatedReactions);
        expect(mockFollowSpring.mock.calls).toEqual([[target]]);
      } finally {
        platform.restore();
      }
    },
  );

  test.each(['drag', 'conversation'])(
    'forgets a queued Android inset after a %s change',
    async (reason) => {
      const platform = jest.replaceProperty(Platform, 'OS', 'android');
      try {
        const { bottomAccessoryHeight, messages, resize } = await loadInsetGrowthList();
        resize(205);
        resize(223);
        mockListState.scroll = 67;
        mockLatestListProps?.sharedValues?.scrollOffset.set(67);
        if (reason === 'drag') {
          act(() => {
            mockLatestListProps?.onScrollBeginDrag?.();
            mockLatestListProps?.onScrollEndDrag?.();
          });
        } else {
          act(() => {
            renderer?.update(
              <MessageList
                {...listProps(messages, { bottomAccessoryHeight, dataKey: 'session-2' })}
              />,
            );
          });
          await loadList();
        }
        act(flushAnimationFrames);
        expect(mockScrollTo).not.toHaveBeenCalled();
        expect(mockFollowSpring).not.toHaveBeenCalled();
        resize(223, 8);
        act(() => mockLatestListProps?.onContentSizeChange?.(390, 523));
        act(flushAnimationFrames);
        expect(mockFollowSpring.mock.calls).toEqual([[75]]);
      } finally {
        platform.restore();
      }
    },
  );

  test.each([
    { action: 'inset arrives', growth: 200, nextEdge: 274 },
    { action: 'send replaced', growth: 200, nextEdge: 274 },
    { action: 'inset arrives', growth: 42, nextEdge: 116 },
    { action: 'body shrank', growth: 42, nextEdge: 74 },
    { action: 'body shrank', growth: 62, nextEdge: 94 },
    { action: 'drag', growth: 42, nextEdge: 116 },
    { action: 'drag before callback', growth: 42, nextEdge: 116 },
  ])(
    'rechecks a delayed iOS list range once ($action, body +$growth)',
    async ({ action, growth, nextEdge }) => {
      const platform = jest.replaceProperty(Platform, 'OS', 'ios');
      try {
        const { bottomAccessoryHeight, send } = await loadInsetGrowthList();
        // At +42 both a late inset and a withdrawn row initially report an edge of 74.
        // The body measurement alone suggests 116 in both cases.
        mockListState.contentLength += growth;
        act(() => mockLatestListProps?.onContentSizeChange?.(390, 515 + growth));
        bottomAccessoryHeight.set(230);
        mockLatestListProps?.sharedValues?.scrollOffset.set(74);
        act(flushAnimatedReactions);
        mockPendingUI = [];
        act(flushAnimationFrames);
        expect(mockPendingUI).toHaveLength(1);
        if (action === 'send replaced') {
          send('user-2');
          send('user-3');
        }
        if (action === 'drag before callback') mockPendingRN = [];
        act(() => mockPendingUI?.forEach((run) => run()));
        mockPendingUI = undefined;
        const dragged = action === 'drag' || action === 'drag before callback';
        if (dragged) act(() => mockLatestListProps?.onScrollBeginDrag?.());
        if (mockPendingRN) {
          expect(mockPendingRN).toHaveLength(1);
          act(() => mockPendingRN?.forEach((run) => run()));
          expect(frameCallbacks.size).toBe(0);
        }
        mockListState.contentLength = mockListState.scrollLength + nextEdge;
        act(flushAnimationFrames);
        act(flushAnimatedReactions);
        const shouldMove = nextEdge > 74 && !dragged;
        expect(mockFollowSpring.mock.calls).toEqual(shouldMove ? [[nextEdge]] : []);
        expect(mockScrollTo.mock.calls).toEqual(
          shouldMove ? [[expect.anything(), 0, nextEdge, false]] : [],
        );
        expect(frameCallbacks.size).toBe(0);
      } finally {
        mockPendingRN = undefined;
        mockPendingUI = undefined;
        platform.restore();
      }
    },
  );

  test('leaves consecutive composer adjustments to the native iOS keyboard', async () => {
    const platform = jest.replaceProperty(Platform, 'OS', 'ios');
    try {
      const { resize } = await loadInsetGrowthList();
      resize(205);
      resize(223);
      act(flushAnimationFrames);
      act(flushAnimatedReactions);
      expect(mockScrollTo).not.toHaveBeenCalled();
      expect(mockFollowSpring).not.toHaveBeenCalled();
      mockLatestListProps?.sharedValues?.scrollOffset.set(67);
      resize(223, 8);
      act(() => mockLatestListProps?.onContentSizeChange?.(390, 523));
      act(flushAnimationFrames);
      expect(mockFollowSpring.mock.calls).toEqual([[75]]);
    } finally {
      platform.restore();
    }
  });

  test.each(['before scheduling', 'after scheduling', 'during a larger gap'])(
    'rechecks Android inset growth but yields to a drag %s',
    async (phase) => {
      const platform = jest.replaceProperty(Platform, 'OS', 'android');
      try {
        const { bottomAccessoryHeight } = await loadInsetGrowthList();
        // The platform clamped the first 49-point request to the old 32-point maximum.
        mockListState = { ...mockListState, contentLength: 972 };
        bottomAccessoryHeight.set(205);
        act(flushAnimatedReactions);
        act(flushAnimationFrames);
        act(flushAnimatedReactions);
        expect(mockScrollTo).toHaveBeenCalledWith(expect.anything(), 0, 49, false);
        expect(mockFollowSpring).not.toHaveBeenCalled();
        mockScrollTo.mockClear();
        const drag = () => {
          mockLatestListProps?.onScrollBeginDrag?.();
          mockLatestListProps?.sharedValues?.scrollOffset.set(
            phase === 'during a larger gap' ? 32 : 57,
          );
        };
        mockPendingUI = [];
        if (phase === 'before scheduling') act(drag);
        mockListState = { ...mockListState, contentLength: 990 };
        bottomAccessoryHeight.set(223);
        act(flushAnimatedReactions);
        act(flushAnimationFrames);
        expect(mockPendingUI).toHaveLength(phase === 'before scheduling' ? 0 : 1);
        if (phase !== 'before scheduling') act(drag);
        act(() => mockPendingUI?.forEach((run) => run()));
        act(flushAnimatedReactions);
        expect(mockScrollTo).not.toHaveBeenCalled();
        expect(mockFollowSpring).not.toHaveBeenCalled();
      } finally {
        mockPendingUI = undefined;
        platform.restore();
      }
    },
  );

  test('deduplicates follow spring writes and clamps over-estimated content length to measured bounds', async () => {
    const messages = [createMessage('user-1', 'user'), createMessage('assistant-1', 'assistant')];
    act(() => {
      renderer = create(<MessageList {...listProps(messages)} />);
    });
    await loadList();
    mockScrollTo.mockClear();

    // Establish measured viewport (400) and measured native content height (1_100 -> max 700),
    // while LegendList's getState().contentLength transiently over-estimates 1_350 (rawTarget 950).
    mockListState = { ...mockListState, contentLength: 1_350, scroll: 500, scrollLength: 400 };
    act(() => {
      mockLatestListProps?.sharedValues?.scrollOffset.set(500);
      mockLatestListProps?.onLayout?.(layoutEvent(400));
      mockLatestListProps?.onContentSizeChange?.(390, 1_100);
    });
    act(flushAnimationFrames);
    act(flushAnimatedReactions);

    // Clamped to 700 (not 950) and written once without a redundant start/finish duplicate.
    expect(mockScrollTo).toHaveBeenCalledTimes(1);
    expect(mockScrollTo).toHaveBeenCalledWith(expect.anything(), 0, 700, false);

    // When content genuinely shrinks (600 < current 700), the follow path still corrects downward.
    mockScrollTo.mockClear();
    mockListState = { ...mockListState, contentLength: 1_000, scroll: 700, scrollLength: 400 };
    act(() => {
      mockLatestListProps?.sharedValues?.scrollOffset.set(700);
      mockLatestListProps?.onContentSizeChange?.(390, 1_000);
    });
    act(flushAnimationFrames);
    act(flushAnimatedReactions);

    expect(mockScrollTo).toHaveBeenCalledTimes(1);
    expect(mockScrollTo).toHaveBeenCalledWith(expect.anything(), 0, 600, false);

    // Growing the bottom accessory while a follow spring is active cancels the stale spring
    // and schedules a re-stick against the updated accessory inset.
    const bottomAccessoryHeight = mockCreateSharedValue(60);
    act(() => {
      renderer?.update(<MessageList {...listProps(messages, { bottomAccessoryHeight })} />);
    });
    mockScrollTo.mockClear();
    mockListState = { ...mockListState, contentLength: 1_200, scroll: 600, scrollLength: 400 };
    act(() => {
      mockLatestListProps?.sharedValues?.scrollOffset.set(600);
      mockLatestListProps?.onLayout?.(layoutEvent(400));
      mockLatestListProps?.onContentSizeChange?.(390, 1_140);
    });
    act(flushAnimationFrames);
    act(flushAnimatedReactions);
    expect(mockScrollTo).toHaveBeenLastCalledWith(expect.anything(), 0, 800, false);

    mockScrollTo.mockClear();
    mockListState = { ...mockListState, contentLength: 1_260, scroll: 800, scrollLength: 400 };
    act(() => {
      bottomAccessoryHeight.set(120);
      flushAnimatedReactions();
    });
    act(flushAnimationFrames);
    act(flushAnimatedReactions);
    expect(mockScrollTo).toHaveBeenLastCalledWith(expect.anything(), 0, 860, false);
  });
});
