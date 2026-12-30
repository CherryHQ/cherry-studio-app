import type { AnswerFrame } from '@cherrystudio/ui/components';
import {
  FullScreenLayerProvider,
  useIsFullScreenLayerCoveringChrome,
  useIsFullScreenLayerPresented,
} from '@cherrystudio/ui/layout';
import type { ReactElement, ReactNode } from 'react';
import { BackHandler, Platform, Pressable } from 'react-native';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import type { MessageListItem } from '@/frontend/components/Message';

import { useExpandAnswer } from '../../context/ExpandAnswerContext';
import { ExpandedAnswerProvider } from '../ExpandedAnswerProvider';

const mockSelectBranch = jest.fn();
let mockAnswers = new Map<string, MessageListItem>();
let mockFocused = true;
let mockComposerHeight = 116;

jest.mock('@test/cherry-ui/answer-indicator', () => ({
  AnswerStatus: () => null,
  AnswerDots: () => null,
  AnswerSkeleton: () => null,
}));
jest.mock('@test/cherry-ui/edge-guard', () => ({
  EdgeGuard: { FoldedCard: () => null },
}));
jest.mock('uniwind', () => ({ useResolveClassNames: () => ({ borderRadius: 14.4 }) }));

jest.mock('expo-router', () => ({
  useFocusEffect: (effect: () => void | (() => void)) => {
    const { useEffect } = jest.requireActual<typeof import('react')>('react');
    const isFocused = mockFocused;
    useEffect(() => (isFocused ? effect() : undefined), [effect, isFocused]);
  },
}));

jest.mock('@/frontend/appShell/navigation', () =>
  jest.requireActual('@/frontend/appShell/navigation/useFocusedBackPress'),
);

jest.mock('react-native', () => {
  const React = jest.requireActual('react');
  const actual = jest.requireActual('react-native');
  const MockView = React.forwardRef(function MockView(
    props: Record<string, unknown>,
    ref: React.Ref<unknown>,
  ) {
    return React.createElement('MeasuredView', { ...props, ref });
  });
  return Object.defineProperties(Object.create(actual), {
    useWindowDimensions: {
      value: () => ({ fontScale: 1, height: 874, scale: 3, width: 402 }),
    },
    View: { value: MockView },
  });
});

// Finishes at once, so opening and closing complete within the test's act.
const finishAtOnce = (to: unknown, _config: unknown, done?: (finished: boolean) => void) => {
  done?.(true);
  return to;
};
const mockWithTiming = jest.fn(finishAtOnce);
const mockWithSpring = jest.fn(finishAtOnce);

jest.mock('react-native-worklets', () => ({
  scheduleOnRN: (callback: (...args: unknown[]) => void, ...args: unknown[]) => callback(...args),
}));

let mockReducedMotion = false;
jest.mock('@cherrystudio/ui/motion-preferences', () => ({
  useLiveReducedMotion: () => mockReducedMotion,
}));
jest.mock('react-native-reanimated', () => {
  const { useEffect, useRef, useState } = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  const reactions = new Set<() => void>();
  return {
    __esModule: true,
    default: { View },
    Extrapolation: { CLAMP: 'clamp' },
    ReduceMotion: { Never: 'never' },
    interpolate: () => 0,
    useAnimatedReaction: (
      prepare: () => unknown,
      react: (next: unknown, previous: unknown) => void,
    ) => {
      const previous = useRef(null);
      const latest = useRef({ prepare, react });
      useEffect(() => {
        latest.current = { prepare, react };
      });
      useEffect(() => {
        const update = () => {
          const next = latest.current.prepare();
          if (next !== previous.current) {
            const prevValue = previous.current;
            previous.current = next;
            latest.current.react(next, prevValue);
          }
        };
        reactions.add(update);
        update();
        return () => {
          reactions.delete(update);
        };
      }, []);
    },
    useAnimatedStyle: (style: () => object) => style(),
    useSharedValue: (initial: unknown) => {
      const [cell] = useState(() => ({
        get() {
          return this.value;
        },
        set(next: unknown) {
          this.value = next;
          reactions.forEach((update) => update());
        },
        value: initial,
      }));
      return cell;
    },
    withSpring: (...args: Parameters<typeof finishAtOnce>) => mockWithSpring(...args),
    withTiming: (...args: Parameters<typeof finishAtOnce>) => mockWithTiming(...args),
  };
});

jest.mock('react-native-gesture-handler', () => ({
  Gesture: { Native: () => ({ disallowInterruption: () => ({}) }) },
  GestureDetector: ({ children }: { children: ReactNode }) => children,
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }),
}));

jest.mock('@cherrystudio/app-icons/icons/x', () => () => null);

jest.mock('@test/cherry-ui/background-press', () =>
  jest.requireActual('@test/cherry-ui').forward('BackgroundPressExclusion'),
);
jest.mock('@test/cherry-ui/button', () => jest.requireActual('@test/cherry-ui').forward('Button'));
jest.mock('@test/cherry-ui/context-menu-exclusion', () =>
  jest.requireActual('@test/cherry-ui').forward('ContextMenuExclusion'),
);
jest.mock('@test/cherry-ui/composer-expansion', () =>
  jest.requireActual('@test/cherry-ui').forward('useComposerExpansion'),
);
jest.mock('@test/cherry-ui/skeleton', () =>
  jest.requireActual('@test/cherry-ui').forward('Skeleton'),
);

jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  return {
    AnswerCarousel: jest.requireActual('@cherrystudio/ui/components').AnswerCarousel,

    Typography: jest.requireActual('@cherrystudio/ui/components').Typography,

    BackgroundPressExclusion: ({ children }: { children: ReactNode }) => children,
    Button: (props: object) => createElement('Button', props),
    ContextMenuExclusion: ({ children, ...props }: { children: ReactNode }) =>
      createElement('ContextMenuExclusion', props, children),
    Skeleton: () => null,
    useComposerExpansion: () => ({ meta: { contentInset: { get: () => mockComposerHeight } } }),
  };
});

jest.mock('@test/cherry-ui/motion-tokens', () => ({
  duration: { base: 1, fast: 1, slow: 1 },
  easing: { settle: undefined },
  spring: { settle: { damping: 31.5, mass: 1, stiffness: 248 } },
}));

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

jest.mock('@/frontend/components/Avatar', () => ({ ModelAvatar: () => null }));
jest.mock('@/frontend/components/AiFailure', () => ({
  AiFailureModelSwitchContext: ({ children }: { children: ReactNode }) => children,
}));

const mockQuoteSelection = jest.fn();
jest.mock('@/frontend/components/Message', () => {
  const { createElement } = jest.requireActual('react');
  return {
    AssistantMessage: ({ children, message }: { children: ReactNode; message: MessageListItem }) =>
      createElement('AssistantMessage', { message }, children),
    MessageContentProvider: ({ children }: { children: ReactNode }) => children,
    MessageSelectionActionProvider: ({
      action,
      children,
    }: {
      action: unknown;
      children: ReactNode;
    }) => createElement('SelectionActionProvider', { action }, children),
    useMessageSelectionAction: () => ({ label: 'Quote', onPress: mockQuoteSelection }),
  };
});

jest.mock('../../../../runtime', () => ({
  useAgentAnswers: () => ({ answers: mockAnswers, isError: false, refetch: jest.fn() }),
}));

jest.mock('../../../ConversationMessageContent', () => ({
  ConversationAttachments: () => null,
  ConversationMessageContent: ({ children }: { children: ReactNode }) => children,
}));

jest.mock('../../context/AssistantMessageActionsProvider', () => ({
  useAssistantMessageActions: () => ({ selectBranch: mockSelectBranch }),
}));

jest.mock('../../context/ChatMessageRowContext', () => ({ useChatMessageRow: () => ({}) }));

jest.mock('../../context/ChatSessionContext', () => ({ useChatSessionId: () => 's1' }));

jest.mock('../../translation/MessageTranslationContent', () => ({
  MessageTranslationContent: () => null,
}));

jest.mock('../AssistantMessageToolbar', () => {
  const { createElement } = jest.requireActual('react');
  return { AssistantMessageToolbar: (props: object) => createElement('Toolbar', props) };
});

jest.mock('../MessageAnswerCards', () => ({
  useAnswerGroup: (row: MessageListItem) => ({
    models: [],
    pageLabel: (index: number) => String(index + 1),
    names: (row.branch?.siblings ?? []).map((sibling) => `name:${sibling.id}`),
    siblings: row.branch?.siblings ?? [],
  }),
}));

describe('ExpandedAnswerProvider', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
    mockReducedMotion = false;
    mockFocused = true;
    mockComposerHeight = 116;
    mockSelectBranch.mockResolvedValue(true);
    mockAnswers = new Map([
      ['a1', answer('a1')],
      ['a2', answer('a2')],
    ]);
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    jest.restoreAllMocks();
  });

  test('opens the answer over the screen with its own actions', async () => {
    await open('a1');

    expect(title()).toBe('name:a1');
    expect(toolbar().props.message.id).toBe('a1');
    expect(layer().props.style).toEqual({ height: 874, width: 402 });
  });

  test('the layer grows once its answer has laid out, so mounting it does not skip the motion', async () => {
    await open('a1', undefined, { layOut: false });
    expect(mockWithTiming).not.toHaveBeenCalled();

    act(() => content().props.onLayout());
    expect(mockWithTiming).toHaveBeenCalledWith(1, expect.anything(), expect.any(Function));
  });

  test('shows and releases the answer without travel or fading under Reduce Motion', async () => {
    mockReducedMotion = true;
    await open('a1');
    expect(title()).toBe('name:a1');
    await act(async () => close().props.onPress());
    await act(() => new Promise(requestAnimationFrame));
    expect(renderer!.root.findAllByProps({ testID: 'expanded-answer' })).toHaveLength(0);
    expect(mockWithTiming).not.toHaveBeenCalled();
    expect(mockWithSpring).not.toHaveBeenCalled();
  });

  test('opening another answer shows it at once, and returns if it could not be shown', async () => {
    let settle: (applied: boolean) => void = () => {};
    await open('a2', new Promise<boolean>((resolve) => (settle = resolve)));
    expect(title()).toBe('name:a2');
    // The card that opened it owns that selection.
    expect(mockSelectBranch).not.toHaveBeenCalled();

    await act(async () => settle(false));
    expect(title()).toBe('name:a1');
  });

  test('a swipe across shows the next answer, and returns when the choice is refused', async () => {
    let settle: (applied: boolean) => void = () => {};
    mockSelectBranch.mockReturnValue(new Promise<boolean>((resolve) => (settle = resolve)));
    await open('a1');

    swipeTo(402);
    expect(mockSelectBranch).toHaveBeenCalledWith({ messageId: 'a1', targetId: 'a2' });
    expect(title()).toBe('name:a2');
    expect(toolbar().props.message.id).toBe('a2');

    await act(async () => settle(false));
    expect(title()).toBe('name:a1');
  });

  test('a scroll that ends without a swipe, as after layout, keeps the answer', async () => {
    await open('a1');

    act(() => pager().props.onMomentumScrollEnd({ nativeEvent: { contentOffset: { x: 402 } } }));
    expect(mockSelectBranch).not.toHaveBeenCalled();
    expect(title()).toBe('name:a1');
  });

  test('quoting selected text closes the layer so the composer receives it', async () => {
    await open('a1');
    const provider = renderer!.root.findByType('SelectionActionProvider' as never);
    act(() => provider.props.action.onPress({ messageId: 'a1', text: 'Passage' }));
    expect(mockQuoteSelection).toHaveBeenCalledWith({ messageId: 'a1', text: 'Passage' });
    expect(renderer!.root.findAllByProps({ testID: 'expanded-answer' })).toHaveLength(0);
  });

  test('closing shrinks the layer away', async () => {
    await open('a1');

    await act(async () => close().props.onPress());
    // The screen is released first; the layer goes a frame later.
    await act(() => new Promise(requestAnimationFrame));
    expect(renderer!.root.findAllByProps({ testID: 'expanded-answer' })).toHaveLength(0);
  });

  test('the composer footprint stays uncovered during closing without resizing the transcript', async () => {
    await open('a1');
    const viewport = transcriptClip().children[0] as ReactTestInstance;
    expect(transcriptClip().props.className).toBe('flex-1 overflow-hidden');
    expect(transcriptClip().props.style).toEqual({ maxHeight: 642 });
    expect(viewport.props.style).toEqual({ height: 758 });

    // Closing has started, but its animation has not released the elevated workspace yet.
    let finishClose: () => void = () => {};
    mockWithTiming.mockImplementationOnce((to, _config, done) => {
      finishClose = () => done?.(true);
      return to;
    });
    await act(async () => close().props.onPress());
    expect(layer()).toBeTruthy();
    expect(transcriptClip().props.style).toEqual({ maxHeight: 642 });

    // Follow the measured dock rather than assuming a one-row input height.
    mockComposerHeight = 156;
    act(() => renderer!.update(tree([row()])));
    expect(transcriptClip().props.style).toEqual({ maxHeight: 602 });
    expect(viewport.props.style).toEqual({ height: 758 });

    act(finishClose);
    await act(() => new Promise(requestAnimationFrame));
    expect(transcriptClip().props.className).toBe('flex-1');
    expect(transcriptClip().props.style).toEqual({ maxHeight: '100%' });
    expect(viewport.props.className).toBe('flex-1');
    expect(viewport.props.style).toBeUndefined();
  });

  test('closing and reopening preserves the measured workspace height and resets maxHeight', async () => {
    await open('a1');
    const viewport = transcriptClip().children[0] as ReactTestInstance;
    expect(transcriptHost().props.onLayout).toBeDefined();
    expect(transcriptClip().props.onLayout).toBeUndefined();
    expect(transcriptClip().props.style).toEqual({ maxHeight: 642 });

    await act(async () => close().props.onPress());
    await act(() => new Promise(requestAnimationFrame));
    expect(transcriptClip().props.className).toBe('flex-1');
    expect(transcriptClip().props.style).toEqual({ maxHeight: '100%' });
    expect(viewport.props.className).toBe('flex-1');
    expect(viewport.props.style).toBeUndefined();

    // Reopening without losing baseline height clips at the same inset instead of compounding.
    act(() => renderer!.root.findByProps({ testID: 'open' }).props.onPress({ id: 'a1' }));
    const probe = renderer!.root.find(
      (node) => node.props.pointerEvents === 'none' && typeof node.props.onLayout === 'function',
    );
    await act(async () => probe.props.onLayout());
    act(() => content().props.onLayout());
    expect(transcriptClip().props.style).toEqual({ maxHeight: 642 });
    expect(viewport.props.style).toEqual({ height: 758 });
  });

  test('releasing the full-screen layer clears maxHeight before onClosed unlocks the viewport', async () => {
    mockAnswers = new Map([
      ['a1', answer('a1')],
      ['a2', answer('a2', 'pending')],
    ]);
    await open('a2', undefined, {
      rowItem: row({ pendingId: 'a2' }),
      withFullScreenLayer: true,
    });
    const viewport = transcriptClip().children[0] as ReactTestInstance;
    expect(transcriptClip().props.className).toBe('flex-1 overflow-hidden');
    expect(transcriptClip().props.style).toEqual({ maxHeight: 642 });
    expect(viewport.props.style).toEqual({ height: 758 });

    // Hold progress above COVER_PROGRESS while closing so release only happens when done fires.
    let finishClose: () => void = () => {};
    mockWithTiming.mockImplementationOnce((_to, _config, done) => {
      finishClose = () => done?.(true);
      return 0.8;
    });
    await act(async () => close().props.onPress());
    expect(transcriptClip().props.style).toEqual({ maxHeight: 642 });

    // Finishing the animation releases FullScreenLayer a frame before onClosed runs.
    act(finishClose);
    expect(layer()).toBeTruthy();
    expect(transcriptClip().props.className).toBe('flex-1');
    expect(transcriptClip().props.style).toEqual({ maxHeight: '100%' });
    expect(viewport.props.style).toEqual({ height: 758 });

    await act(() => new Promise(requestAnimationFrame));
    expect(renderer!.root.findAllByProps({ testID: 'expanded-answer' })).toHaveLength(0);
    expect(transcriptClip().props.style).toEqual({ maxHeight: '100%' });
    expect(viewport.props.className).toBe('flex-1');
    expect(viewport.props.style).toBeUndefined();
  });

  test('Android hides screen chrome immediately on open, releases it below half progress on close, and keeps the host elevated until the spring settles', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const cardFrame: AnswerFrame = { height: 220, left: 16, top: 180, width: 340 };
    const states: { coveringChrome: boolean; presented: boolean }[] = [];
    function LayerProbe() {
      states.push({
        coveringChrome: useIsFullScreenLayerCoveringChrome(),
        presented: useIsFullScreenLayerPresented(),
      });
      return null;
    }

    // Before content lays out (progress = 0), Android already hides the dock so its opaque
    // backdrop cannot overlap the growing card.
    await open('a1', undefined, {
      extra: <LayerProbe />,
      layOut: false,
      measure: async () => cardFrame,
      withFullScreenLayer: true,
    });
    expect(states.at(-1)).toEqual({ coveringChrome: true, presented: true });

    act(() => content().props.onLayout());
    expect(states.at(-1)).toEqual({ coveringChrome: true, presented: true });

    // Hold the closing spring below COVER_PROGRESS so dock release happens mid-motion
    // while FullScreenLayerHost stays elevated until done fires.
    let finishClose: () => void = () => {};
    mockWithSpring.mockImplementationOnce((_to, _config, done) => {
      finishClose = () => done?.(true);
      return 0.4;
    });
    await act(async () => close().props.onPress());

    expect(mockWithSpring).toHaveBeenCalledWith(
      0,
      expect.objectContaining({ damping: 31.5, energyThreshold: 2e-4, mass: 1, stiffness: 248 }),
      expect.any(Function),
    );
    expect(states.at(-1)).toEqual({ coveringChrome: false, presented: true });
    expect(transcriptClip().props.style).toEqual({ maxHeight: 642 });

    act(finishClose);
    expect(states.at(-1)).toEqual({ coveringChrome: false, presented: false });
    expect(transcriptClip().props.style).toEqual({ maxHeight: '100%' });

    await act(() => new Promise(requestAnimationFrame));
    expect(renderer!.root.findAllByProps({ testID: 'expanded-answer' })).toHaveLength(0);
  });

  test('closing before content finishes laying out ignores a late open layout callback', async () => {
    await open('a1', undefined, { layOut: false, withFullScreenLayer: true });
    expect(mockWithTiming).not.toHaveBeenCalled();

    let finishClose: () => void = () => {};
    mockWithTiming.mockImplementationOnce((_to, _config, done) => {
      finishClose = () => done?.(true);
      return 0;
    });
    await act(async () => close().props.onPress());
    expect(mockWithTiming).toHaveBeenCalledTimes(1);

    // A late content onLayout must not start the open animation over the in-flight close.
    act(() => content().props.onLayout());
    expect(mockWithTiming).toHaveBeenCalledTimes(1);

    act(finishClose);
    await act(() => new Promise(requestAnimationFrame));
    expect(renderer!.root.findAllByProps({ testID: 'expanded-answer' })).toHaveLength(0);
  });

  test('Android back closes the layer, but leaves it to a route pushed over the chat', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    // The latest subscription runs first, as on Android.
    const backListeners: Parameters<typeof BackHandler.addEventListener>[1][] = [];
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, listener) => {
      backListeners.push(listener);
      return { remove: () => backListeners.splice(backListeners.indexOf(listener), 1) };
    });
    const pressBack = () =>
      act(async () => {
        backListeners
          .toReversed()
          .some((listener) => listener({ timeStamp: 0, type: 'hardwareBackPress' }));
      });
    const navigatorBack = jest.fn(() => true);
    backListeners.push(navigatorBack);
    await open('a1');

    mockFocused = false;
    act(() => renderer!.update(tree([row()])));
    await pressBack();
    expect(navigatorBack).toHaveBeenCalledTimes(1);
    expect(layer()).toBeTruthy();

    mockFocused = true;
    act(() => renderer!.update(tree([row()])));
    await pressBack();
    await act(() => new Promise(requestAnimationFrame));
    expect(navigatorBack).toHaveBeenCalledTimes(1);
    expect(renderer!.root.findAllByProps({ testID: 'expanded-answer' })).toHaveLength(0);
  });

  test('the layer closes once its answers are gone, as after deleting the turn', async () => {
    await open('a1');
    const viewport = transcriptClip().children[0] as ReactTestInstance;

    act(() => renderer!.update(tree([])));
    expect(renderer!.root.findAllByProps({ testID: 'expanded-answer' })).toHaveLength(0);
    expect(transcriptClip().props.className).toBe('flex-1');
    expect(transcriptClip().props.style).toEqual({ maxHeight: '100%' });
    expect(viewport.props.className).toBe('flex-1');
    expect(viewport.props.style).toBeUndefined();
  });

  test('keeps the expanded answer footer actions and usage on a single non-wrapping row', async () => {
    await open('a1', undefined, { renderUsage: () => '42 Tokens' });

    const usageSlots = renderer!.root.findAll(
      (node) =>
        typeof node.type === 'string' &&
        typeof node.props.className === 'string' &&
        node.props.className.includes('min-w-0') &&
        node.props.className.includes('flex-1') &&
        node.props.className.includes('items-end') &&
        Array.isArray(node.children) &&
        node.children.includes('42 Tokens'),
    );
    expect(usageSlots).toHaveLength(1);

    const footerRow = renderer!.root.findByType('ContextMenuExclusion' as never);
    expect(footerRow.props.className).toContain('min-h-7');
    expect(footerRow.props.className).toContain('flex-row');
    expect(footerRow.props.className).not.toContain('flex-wrap');
  });

  async function open(
    id: string,
    selection?: Promise<boolean>,
    {
      extra,
      layOut = true,
      measure,
      renderUsage,
      rowItem = row(),
      withFullScreenLayer = false,
    }: {
      extra?: ReactNode;
      layOut?: boolean;
      measure?: (id: string) => Promise<AnswerFrame | undefined>;
      renderUsage?: (message: MessageListItem) => ReactNode;
      rowItem?: MessageListItem;
      withFullScreenLayer?: boolean;
    } = {},
  ) {
    const createWithNodeMock = create as unknown as (
      element: ReactElement,
      options: { createNodeMock: () => unknown },
    ) => ReactTestRenderer;
    act(() => {
      renderer = createWithNodeMock(tree([rowItem], withFullScreenLayer, extra, renderUsage), {
        createNodeMock: () => ({
          measureInWindow: (callback: (...frame: number[]) => void) => callback(0, 0, 402, 758),
          scrollTo: () => undefined,
          scrollToEnd: () => undefined,
        }),
      });
    });
    act(() => transcriptHost().props.onLayout({ nativeEvent: { layout: { height: 758 } } }));
    act(() =>
      renderer!.root.findByProps({ testID: 'open' }).props.onPress({ id, measure, selection }),
    );
    const probe = renderer!.root.find(
      (node) => node.props.pointerEvents === 'none' && typeof node.props.onLayout === 'function',
    );
    await act(async () => probe.props.onLayout());
    if (layOut) act(() => content().props.onLayout());
  }

  function tree(
    messages: MessageListItem[],
    withFullScreenLayer = false,
    extra?: ReactNode,
    renderUsage?: (message: MessageListItem) => ReactNode,
  ) {
    const contentTree = (
      <ExpandedAnswerProvider messages={messages} renderUsage={renderUsage}>
        <Opener />
      </ExpandedAnswerProvider>
    );
    return withFullScreenLayer ? (
      <FullScreenLayerProvider>
        {contentTree}
        {extra}
      </FullScreenLayerProvider>
    ) : (
      contentTree
    );
  }

  function swipeTo(x: number) {
    act(() => pager().props.onScrollBeginDrag());
    act(() => pager().props.onMomentumScrollEnd({ nativeEvent: { contentOffset: { x } } }));
  }

  function layer() {
    return renderer!.root.find(
      (node) => typeof node.type === 'string' && node.props.testID === 'expanded-answer',
    );
  }

  function transcriptHost() {
    return renderer!.root.find(
      (node) =>
        typeof node.type === 'string' &&
        typeof node.props.accessibilityElementsHidden === 'boolean' &&
        typeof node.props.onLayout === 'function',
    );
  }

  function transcriptClip() {
    const hostNode = transcriptHost();
    return hostNode.find(
      (node) =>
        typeof node.type === 'string' &&
        node !== hostNode &&
        typeof node.props.className === 'string' &&
        node.props.className.startsWith('flex-1'),
    );
  }

  function content() {
    return renderer!.root.find(
      (node) =>
        typeof node.type !== 'string' &&
        typeof node.props.onLayout === 'function' &&
        Array.isArray(node.props.style),
    );
  }

  function pager() {
    return renderer!.root.find(
      (node) => node.props.pagingEnabled === true && typeof node.type !== 'string',
    );
  }

  function title() {
    return renderer!.root.find((node) => node.props.accessibilityRole === 'header').props.children;
  }

  function toolbar() {
    return renderer!.root.findByType('Toolbar' as never);
  }

  function close() {
    return renderer!.root.findByProps({ testID: 'expanded-answer-close' });
  }
});

function Opener() {
  const expand = useExpandAnswer();
  return (
    <Pressable
      onPress={
        ((request: {
          id: string;
          measure?: (id: string) => Promise<AnswerFrame | undefined>;
          selection?: Promise<boolean>;
        }) =>
          expand?.({
            id: request.id,
            measure: request.measure ?? (async () => undefined),
            selection: request.selection,
          })) as never
      }
      testID="open"
    />
  );
}

function answer(id: string, status: MessageListItem['status'] = 'success'): MessageListItem {
  return {
    data: { parts: [{ state: 'done', text: id, type: 'text' }] },
    id,
    role: 'assistant',
    status,
  };
}

function row({ pendingId }: { pendingId?: string } = {}): MessageListItem {
  return {
    ...answer('a1'),
    branch: {
      key: 'answers:q1',
      siblings: [
        { id: 'a1', modelId: 'anthropic::claude', status: 'success' },
        {
          id: 'a2',
          modelId: 'openai::gpt',
          status: pendingId === 'a2' ? 'pending' : 'success',
        },
      ],
    },
  };
}
