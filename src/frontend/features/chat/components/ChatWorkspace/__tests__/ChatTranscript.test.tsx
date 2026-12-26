import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { messageListMemory, type MessageListItem } from '@/frontend/components/Message';

import type { ChatTurnNavigator } from '../chatTurns';
import { ChatTranscript } from '../components/ChatTranscript';

let mockHeaderHeight = 0;
let mockSpeechPlaybackInset = 0;
let mockIsSelecting = false;
const mockScrollToMessage = jest.fn(async (id: string) => id === 'q');
let mockCoverVisible = false;
let mockComposerPresented = false;
const mockList = jest.fn((_props: { contentTopInset: number }) => null);
let mockNshEnabled = false;
const mockEdgeScrims = jest.fn((_props: { bottomAccessoryHeight?: unknown }) => null);
const mockTurnDirectory = jest.fn(
  (_props: {
    navigator: ChatTurnNavigator;
    scrollProgress: unknown;
    turnCount?: number;
    scrollToMessage: typeof mockScrollToMessage;
  }) => null,
);

jest.mock('expo-router/react-navigation', () => ({ useHeaderHeight: () => mockHeaderHeight }));

jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: jest.requireActual('react-native').View },
  useDerivedValue: (read: () => unknown) => ({ get: read }),
  useSharedValue: <T,>(initial: T) => ({ get: () => initial, set: jest.fn(), value: initial }),
}));

const mockRestart = jest.fn();

jest.mock('@cherrystudio/ui/components', () => ({
  useNshTranscriptSession: () => (mockNshEnabled ? { reset: mockRestart } : null),
  Transcript: jest.requireActual('@cherrystudio/ui/components').Transcript,
  NshTranscript: ({ ref, ...props }: { ref: unknown }) => {
    const React = jest.requireActual('react');
    React.useImperativeHandle(ref, () => ({ scrollToMessage: mockScrollToMessage }));
    return React.createElement('NativeReader', props);
  },
  useComposerExpansion: () =>
    mockComposerPresented ? { meta: {}, state: { isPresented: true } } : null,
  useProgressiveBlurRescan: () => jest.fn(),
}));

jest.mock('../../../share/ChatShareDragSelection', () => ({
  ChatShareDragSelection: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock('../../../share/chatShareSelection', () => ({
  ...jest.requireActual('../../../share/chatShareSelection'),
  useIsChatShareSelecting: () => mockIsSelecting,
}));

jest.mock('../components/ChatArtifactsDrawer', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return { ChatArtifactsDrawer: () => React.createElement(View, { testID: 'artifacts-drawer' }) };
});

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }),
}));

jest.mock('@/frontend/appShell/speechPlayback', () => ({
  useSpeechPlaybackInset: () => mockSpeechPlaybackInset,
}));

jest.mock('@/frontend/components/Composer', () => ({
  useOptionalComposerPresentationSignals: () => null,
}));

jest.mock('@/frontend/components/Message', () => ({
  messageListMemory: { read: jest.fn(), write: jest.fn() },
  messageKeyExtractor: jest.requireActual('@/frontend/components/Message/list/messageListLayout')
    .messageKeyExtractor,
  MessageList: (props: { contentTopInset: number }) => mockList(props),
}));

jest.mock('../components/ChatNshMessage', () => ({ ChatNshMessage: () => null }));
jest.mock('../components/ChatTurnDirectory', () => ({
  ChatTurnDirectory: (props: Parameters<typeof mockTurnDirectory>[0]) => mockTurnDirectory(props),
  MAX_TRIGGER_TICKS: 7,
}));

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@test/cherry-ui/motion-presets', () => ({ fadeExit: undefined }));
jest.mock('@test/cherry-ui/use-theme-color', () => ({
  useThemeColor: () => 'gray',
}));
jest.mock('@test/cherry-ui/spinner', () => ({
  Spinner: () => null,
}));
jest.mock('@cherrystudio/ui/materials', () => ({
  TranscriptEdges: (props: Parameters<typeof mockEdgeScrims>[0]) => mockEdgeScrims(props),
}));

jest.mock('../components/ChatHistoryErrorBanner', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return {
    ChatHistoryErrorBanner: (props: {
      title: string;
      isRetrying?: boolean;
      onRetry?: () => void;
    }) => React.createElement(View, { testID: 'history-error-banner', ...props }),
  };
});

const mockRenderGate = jest.fn((_options: { requiresInitialHistoryLayout: boolean }) => ({
  isCoverVisible: mockCoverVisible,
  markListLoaded: jest.fn(),
}));
jest.mock('../hooks/useMessageListInitialRenderGate', () => ({
  useMessageListInitialRenderGate: (options: { requiresInitialHistoryLayout: boolean }) =>
    mockRenderGate(options),
}));

function enabledTranscript(overrides: Partial<Parameters<typeof ChatTranscript>[0]> = {}) {
  mockNshEnabled = true;
  return transcript({
    initialLayoutReady: true,
    messages: [
      {
        id: 'u1',
        role: 'user',
        status: 'success',
        data: { parts: [{ type: 'text', text: 'Hello' }] },
      },
    ],
    ...overrides,
  });
}

describe('ChatTranscript', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
    mockHeaderHeight = 0;
    mockSpeechPlaybackInset = 0;
    mockIsSelecting = false;
    mockCoverVisible = false;
    mockComposerPresented = false;
    mockList.mockClear();
    mockNshEnabled = false;
    jest.mocked(messageListMemory.read).mockReset();
    jest.mocked(messageListMemory.write).mockReset();
    mockEdgeScrims.mockClear();
    mockTurnDirectory.mockClear();
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  const reader = () => renderer!.root.findByType('NativeReader' as never).props;
  const expectStandard = () =>
    expect(renderer!.root.findAllByType('NativeReader' as never)).toHaveLength(0);

  test('the general preference switches the same history and shares its reading position', () => {
    const load = jest.fn(async () => {});
    mockHeaderHeight = 84;
    jest.mocked(messageListMemory.read).mockReturnValue({ key: 'u1', offset: 10 });
    act(() => {
      renderer = create(transcript());
    });
    expectStandard();
    mockList.mockClear();
    act(() => renderer!.update(enabledTranscript({ onLoadOlder: load })));
    expect(reader().initialMessageId).toBe('u1');
    expect(reader().messages[0]).toMatchObject({ id: 'u1', data: { parts: [{ text: 'Hello' }] } });
    expect(reader().initialOffset).toBe(10);
    reader().onPosition('u1', 50);
    expect(messageListMemory.write).toHaveBeenCalledWith('s1', { key: 'u1', offset: 50 });
    reader().onPosition();
    expect(messageListMemory.write).toHaveBeenLastCalledWith('s1', null);
    void reader().onLoadOlder();
    expect(load).toHaveBeenCalledTimes(1);
    mockNshEnabled = false;
    act(() => renderer!.update(transcript()));
    expectStandard();
    expect(mockList).toHaveBeenCalled();
  });

  test('the native reader and artifacts drawer have distinct keys for the same session', () => {
    const errors = jest.spyOn(console, 'error');
    try {
      act(() => {
        renderer = create(enabledTranscript({ dataKey: 's1', artifactsSessionId: 's1' }));
      });
      expect(reader().messages[0].id).toBe('u1');
      expect(renderer!.root.findByProps({ testID: 'artifacts-drawer' })).toBeDefined();
      expect(errors.mock.calls.flat().join(' ')).not.toContain(
        'Encountered two children with the same key',
      );
    } finally {
      errors.mockRestore();
    }
  });

  test('keeps user, assistant, OpenUI, tool and error messages in the NSH subscription path', () => {
    const renderMessage = jest.fn((_message: MessageListItem) => null);
    const extraData = { name: 'Cherry' };
    const question: MessageListItem = {
      id: 'q',
      role: 'user',
      status: 'success',
      data: { parts: [{ type: 'text', text: 'Hello' }] },
    };
    const answer: MessageListItem = {
      id: 'a',
      role: 'assistant',
      status: 'pending',
      data: { parts: [{ type: 'text', text: 'First' }] },
    };
    const card: MessageListItem = {
      ...answer,
      status: 'success',
      data: { parts: [{ type: 'text', text: '```openui-lang\nroot = Card("Example", [])\n```' }] },
    };
    const tool: MessageListItem = {
      ...answer,
      data: {
        parts: [
          {
            type: 'dynamic-tool',
            toolName: 'read',
            toolCallId: 'step',
            state: 'input-streaming',
            input: {},
          },
        ],
      },
    };
    const error: MessageListItem = { ...answer, status: 'error' };
    const bind = jest.fn();
    for (const message of [question, answer, card, tool, error]) {
      const tree = enabledTranscript({ messages: [message], renderMessage, extraData });
      act(() => {
        if (renderer) renderer.update(tree);
        else renderer = create(tree);
      });
      const subscription = reader().renderSubscription(reader().messages[0], bind);
      expect(subscription.props.message).toBe(message);
      expect(subscription.props.bind).toBe(bind);
      expect(reader().renderRow).toBeUndefined();
    }
    expect(renderMessage).not.toHaveBeenCalled();
    expect(mockList).not.toHaveBeenCalled();
  });

  test('a failed reader only retries NSH, including after more output arrives', () => {
    const ready = jest.fn();
    act(() => {
      renderer = create(enabledTranscript({ onReady: ready }));
    });
    act(() => reader().onFailure());
    expect(mockRestart).toHaveBeenCalledTimes(1);
    expect(ready).toHaveBeenCalledTimes(1);
    act(() => renderer!.update(enabledTranscript({ enteringMessageId: 'u1' })));
    const error = renderer!.root.findByProps({ testID: 'history-error-banner' });
    expect(error.props.title).toBe('chat.nsh.failed');
    act(() => error.props.onRetry());
    expect(reader().messages[0].id).toBe('u1');
    expect(mockList).not.toHaveBeenCalled();
  });

  test('returns the native result to the turn navigator so it can load missing history', async () => {
    const turnNavigator: ChatTurnNavigator = {
      scope: 'local:s1',
      queryKey: ['turns', 'local:s1'],
      read: jest.fn(async () => ({ items: [] })),
      jump: jest.fn(),
    };
    act(() => {
      renderer = create(
        enabledTranscript({
          messages: [
            { id: 'q', role: 'user', status: 'success', data: {} },
            { id: 'later', role: 'user', status: 'success', data: {} },
          ],
          turnNavigator,
        }),
      );
    });
    const directory = mockTurnDirectory.mock.lastCall![0];
    expect(await directory.scrollToMessage('q')).toBe(true);
    expect(await directory.scrollToMessage('older')).toBe(false);
    expect(mockScrollToMessage).toHaveBeenCalledTimes(2);
    expect(mockList).not.toHaveBeenCalled();
  });

  test('keeps NSH for loading, empty windows, selection, system rows and sheets', () => {
    act(() => {
      renderer = create(enabledTranscript({ messages: [], initialLayoutReady: false }));
    });
    expect(mockRenderGate.mock.lastCall?.[0].requiresInitialHistoryLayout).toBe(true);
    act(() => renderer!.update(enabledTranscript({ messages: [], requiresInitialLayout: true })));
    expect(mockRenderGate.mock.lastCall?.[0].requiresInitialHistoryLayout).toBe(false);
    expect(reader().messages).toEqual([]);
    const mounted = renderer!.root.findByType('NativeReader' as never);
    mockIsSelecting = true;
    act(() => renderer!.update(enabledTranscript()));
    expect(reader().messages[0].id).toBe('u1');
    mockIsSelecting = false;
    act(() =>
      renderer!.update(
        enabledTranscript({
          surface: 'sheet',
          messages: [{ id: 'divider', role: 'system', status: 'success', data: {} }],
        }),
      ),
    );
    expect(reader().messages[0].role).toBe('system');
    expect(renderer!.root.findByType('NativeReader' as never)).toBe(mounted);
    expect(mockList).not.toHaveBeenCalled();
  });

  test('only confirms a quote reached by NSH before reporting readiness', () => {
    const restored = jest.fn();
    const ready = jest.fn();
    act(() => {
      renderer = create(
        enabledTranscript({
          initialScrollTarget: { messageId: 'u1' },
          hasNewerMessages: true,
          onTargetRestored: restored,
          onReady: ready,
        }),
      );
    });
    expect(reader().initialMessageId).toBe('u1');
    expect(restored).not.toHaveBeenCalled();
    act(() => reader().onReady('u1'));
    expect(restored).toHaveBeenCalledWith({ dataKey: 's1', messageId: 'u1' });
    expect(restored.mock.invocationCallOrder[0]).toBeLessThan(ready.mock.invocationCallOrder[0]!);
    act(() =>
      renderer!.update(
        enabledTranscript({
          dataKey: 'missing',
          initialScrollTarget: { messageId: 'gone' },
          onTargetRestored: restored,
          onReady: ready,
        }),
      ),
    );
    act(() => reader().onReady());
    expect(restored).toHaveBeenCalledTimes(1);
    expect(ready).toHaveBeenCalledTimes(2);
    expect(mockList).not.toHaveBeenCalled();
  });

  test('mounts the resource drawer only for a session with an unobstructed transcript', () => {
    const drawer = () =>
      renderer!.root.findAll(
        (node) => typeof node.type === 'string' && node.props.testID === 'artifacts-drawer',
      );
    act(() => {
      renderer = create(transcript());
    });
    expect(drawer()).toHaveLength(0);

    const element = () => transcript({ artifactsSessionId: 's1' });
    act(() => renderer!.update(element()));
    expect(drawer()).toHaveLength(1);

    mockIsSelecting = true;
    act(() => renderer!.update(element()));
    expect(drawer()).toHaveLength(0);
    mockIsSelecting = false;
    mockCoverVisible = true;
    act(() => renderer!.update(element()));
    expect(drawer()).toHaveLength(0);
    mockCoverVisible = false;
    mockComposerPresented = true;
    act(() => renderer!.update(element()));
    expect(drawer()).toHaveLength(0);
    mockComposerPresented = false;
    act(() => renderer!.update(element()));
    expect(drawer()).toHaveLength(1);
  });

  test('keeps the transcript under the header while a layer hides it', () => {
    mockHeaderHeight = 116;
    act(() => {
      renderer = create(transcript());
    });
    expect(mockList.mock.lastCall?.[0].contentTopInset).toBe(116);

    mockHeaderHeight = 0;
    act(() => renderer!.update(transcript()));
    expect(mockList.mock.lastCall?.[0].contentTopInset).toBe(116);

    mockHeaderHeight = 100;
    act(() => renderer!.update(transcript()));
    expect(mockList.mock.lastCall?.[0].contentTopInset).toBe(100);
  });

  test('adds speech playback capsule inset onto contentTopInset when visible', () => {
    mockHeaderHeight = 96;
    mockSpeechPlaybackInset = 64;
    act(() => {
      renderer = create(transcript());
    });
    expect(mockList.mock.lastCall?.[0].contentTopInset).toBe(160);
  });

  test('hides turn directory for fewer than two turns and shows it once two user turns exist', () => {
    const turnNavigator: ChatTurnNavigator = {
      scope: 'local:s1',
      queryKey: ['turns', 'local:s1'],
      read: jest.fn(async () => ({ items: [] })),
      jump: jest.fn(),
    };

    act(() => {
      renderer = create(
        transcript({
          messages: [],
          turnNavigator,
        }),
      );
    });
    expect(mockTurnDirectory).not.toHaveBeenCalled();

    act(() => {
      renderer!.update(
        transcript({
          messages: [
            { id: 'u1', role: 'user', status: 'success', data: { parts: [] } },
            { id: 'a1', role: 'assistant', status: 'success', data: { parts: [] } },
          ] as never,
          turnNavigator,
        }),
      );
    });
    expect(mockTurnDirectory).not.toHaveBeenCalled();

    act(() => {
      renderer!.update(
        transcript({
          messages: [
            { id: 'u1', role: 'user', status: 'success', data: { parts: [] } },
            { id: 'a1', role: 'assistant', status: 'success', data: { parts: [] } },
            { id: 'u2', role: 'user', status: 'success', data: { parts: [] } },
          ] as never,
          turnNavigator,
        }),
      );
    });
    expect(mockTurnDirectory).toHaveBeenCalledWith(
      expect.objectContaining({
        navigator: turnNavigator,
        scrollProgress: expect.objectContaining({ value: 1 }),
        turnCount: 2,
      }),
    );
  });

  test('renders edge scrims only on default surface when composer is not presented', () => {
    mockHeaderHeight = 104;
    act(() => {
      renderer = create(transcript());
    });
    expect(mockEdgeScrims).toHaveBeenCalledTimes(1);

    mockEdgeScrims.mockClear();
    act(() => renderer!.update(transcript({ surface: 'sheet' })));
    expect(mockEdgeScrims).not.toHaveBeenCalled();

    mockComposerPresented = true;
    act(() => renderer!.update(transcript({ surface: 'default' })));
    expect(mockEdgeScrims).not.toHaveBeenCalled();
  });

  test.each([
    { hasOlderMessages: true, hasNewerMessages: false },
    { hasOlderMessages: false, hasNewerMessages: true },
  ])('uses seven ticks for a partial message window (%j)', (pagination) => {
    const turnNavigator: ChatTurnNavigator = {
      scope: 'local:s1',
      queryKey: ['turns', 'local:s1'],
      read: jest.fn(async () => ({ items: [] })),
      jump: jest.fn(),
    };
    act(() => {
      renderer = create(
        transcript({
          ...pagination,
          messages: [
            { id: 'u1', role: 'user', status: 'success', data: { parts: [] } },
            { id: 'u2', role: 'user', status: 'success', data: { parts: [] } },
          ],
          turnNavigator,
        }),
      );
    });

    expect(mockTurnDirectory.mock.lastCall?.[0].turnCount).toBe(7);
  });

  test('combines hidden loaded user turns with visible user turns when older pages are absent', () => {
    const turnNavigator: ChatTurnNavigator = {
      scope: 'local:s1',
      queryKey: ['turns', 'local:s1'],
      read: jest.fn(async () => ({ items: [] })),
      jump: jest.fn(),
    };

    act(() => {
      renderer = create(
        transcript({
          hasOlderMessages: false,
          hiddenUserTurnCount: 1,
          messages: [{ id: 'u2', role: 'user', status: 'success', data: { parts: [] } }] as never,
          turnNavigator,
        }),
      );
    });
    expect(mockTurnDirectory.mock.lastCall?.[0].turnCount).toBe(2);

    act(() => {
      renderer!.update(
        transcript({
          hasOlderMessages: false,
          hiddenUserTurnCount: 1,
          messages: [
            { id: 'u2', role: 'user', status: 'success', data: { parts: [] } },
            { id: 'u3', role: 'user', status: 'success', data: { parts: [] } },
          ] as never,
          turnNavigator,
        }),
      );
    });
    expect(mockTurnDirectory.mock.lastCall?.[0].turnCount).toBe(3);
  });

  test('renders history error banner below the header inset only when unobstructed and not loading', () => {
    const banners = () =>
      renderer!.root.findAll(
        (node) => typeof node.type === 'string' && node.props.testID === 'history-error-banner',
      );
    const onRetryHistory = jest.fn();
    mockHeaderHeight = 84;
    const renderBanner = (overrides: Partial<Parameters<typeof ChatTranscript>[0]> = {}) =>
      transcript({
        historyErrorTitle: 'Failed to load history',
        isRetryingHistory: true,
        onRetryHistory,
        ...overrides,
      });

    act(() => {
      renderer = create(renderBanner());
    });
    expect(banners()).toHaveLength(1);
    expect(banners()[0].props).toMatchObject({
      title: 'Failed to load history',
      isRetrying: true,
      onRetry: onRetryHistory,
    });
    const wrappers = renderer!.root.findAll(
      (node) =>
        typeof node.type === 'string' &&
        node.props.pointerEvents === 'box-none' &&
        node.props.style?.top === 84,
    );
    expect(wrappers).toHaveLength(1);
    expect(
      wrappers[0].findAll(
        (node) => typeof node.type === 'string' && node.props.testID === 'history-error-banner',
      ),
    ).toHaveLength(1);

    mockIsSelecting = true;
    act(() => renderer!.update(renderBanner()));
    expect(banners()).toHaveLength(0);

    mockIsSelecting = false;
    mockCoverVisible = true;
    act(() => renderer!.update(renderBanner()));
    expect(banners()).toHaveLength(0);

    mockCoverVisible = false;
    mockComposerPresented = true;
    act(() => renderer!.update(renderBanner()));
    expect(banners()).toHaveLength(0);

    mockComposerPresented = false;
    act(() => renderer!.update(renderBanner({ isLoadingMore: true })));
    expect(banners()).toHaveLength(0);

    act(() => renderer!.update(renderBanner({ isLoadingMore: false })));
    expect(banners()).toHaveLength(1);
  });
});

function transcript(overrides: Partial<Parameters<typeof ChatTranscript>[0]> = {}) {
  return (
    <ChatTranscript
      contentBottomInset={0}
      dataKey="s1"
      isLoadingMore={false}
      keyboardOffset={0}
      messages={[]}
      renderMessage={() => null}
      requiresInitialLayout={false}
      {...overrides}
    />
  );
}
