import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { messageListMemory, type MessageListItem } from '@/frontend/components/Message';

import { ChatTranscript } from '../ChatTranscript';
import type { ChatTurnNavigator } from '../chatTurns';
import type { ChatMessageRowState } from '../context/ChatMessageRowContext';

let mockHeaderHeight = 0;
let mockSpeechPlaybackInset = 0;
let mockIsSelecting = false;
let mockBusy = false;
let mockRows: Map<string, ChatMessageRowState>;
const mockRetry = jest.fn();
const mockScrollToMessage = jest.fn(async (id: string) => id === 'q');
const mockOpenFile = jest.fn();
const mockGet = jest.fn();
const mockGetUri = jest.fn();
const mockOpenExternalUrl = jest.fn();
const mockOpenSubagent = jest.fn();
const fileId = '0191723b-c000-7455-8561-b4b4fb8cc300';
let mockCoverVisible = false;
let mockComposerPresented = false;
const mockList = jest.fn((_props: { contentTopInset: number }) => null);
const mockShowToast = jest.fn();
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

jest.mock('@cherrystudio/ui/components', () => ({
  Transcript: jest.requireActual('@cherrystudio/ui/components').Transcript,
  NshTranscript: ({ ref, ...props }: { ref: unknown }) => {
    const React = jest.requireActual('react');
    React.useImperativeHandle(ref, () => ({ scrollToMessage: mockScrollToMessage }));
    return React.createElement('NativeReader', props);
  },
  MessagePart: {
    Detail: (props: object) => jest.requireActual('react').createElement('MessageDetail', props),
  },
  useToast: () => ({ toast: { show: mockShowToast } }),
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

jest.mock('../hooks/useNshAvatar', () => ({ useNshAvatar: () => undefined }));
jest.mock('../hooks/useNshThumbnails', () => ({ useNshThumbnails: () => ({}) }));
jest.mock('@/frontend/data/hooks', () => ({ usePreference: () => [true] }));
jest.mock('@/frontend/data', () => ({
  useBackendModule: () => ({ getUri: mockGetUri }),
  useApiClient: () => ({ get: mockGet }),
}));
jest.mock('@/frontend/utils/openExternalUrl', () => ({
  openExternalUrl: (...args: unknown[]) => mockOpenExternalUrl(...args),
}));
jest.mock('../context/ChatMessageRowContext', () => ({
  ...jest.requireActual('../context/ChatMessageRowContext'),
  useChatMessageRows: () => mockRows,
}));
jest.mock('@/frontend/components/FileEntryPreview', () => ({
  useOpenFileEntry: () => ({ openFileEntry: mockOpenFile }),
}));
jest.mock('@/frontend/components/Subagent', () => ({
  subagentStatus: jest.requireActual('@/frontend/components/Subagent/subagentStatus')
    .subagentStatus,
  useSubagents: () => ({
    tasks: [
      {
        originId: 'a',
        callId: 'sub',
        description: 'Review',
        state: 'completed',
        answerId: 'detail',
      },
    ],
    open: mockOpenSubagent,
  }),
}));
jest.mock('../context/AssistantMessageActionsProvider', () => ({
  useAssistantMessageActions: () => ({
    copyAssistantMessage: mockCopy,
    selectBranch: mockSelectBranch,
    retryAssistantMessage: mockRetry,
  }),
  useMessageActionsBusy: () => mockBusy,
}));
const mockCopy = jest.fn();
const mockSelectBranch = jest.fn();
const mockQuote = jest.fn();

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
  useReasoningPreviews: () => ({}),
  useMessageSelectionAction: () => ({ label: 'Quote', onPress: mockQuote }),
  SourceGroup: (props: object) => jest.requireActual('react').createElement('SourceGroup', props),
  MessageStepDetail: (props: object) =>
    jest.requireActual('react').createElement('StepDetail', props),
  MessageListRow: jest.requireActual('@/frontend/components/Message/list/MessageListRow')
    .MessageListRow,
  MessageList: (props: { contentTopInset: number }) => mockList(props),
}));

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

jest.mock('../hooks/useMessageListInitialRenderGate', () => ({
  useMessageListInitialRenderGate: () => ({
    isCoverVisible: mockCoverVisible,
    markListLoaded: jest.fn(),
  }),
}));

function enabledTranscript(overrides: Partial<Parameters<typeof ChatTranscript>[0]> = {}) {
  return transcript({
    initialLayoutReady: true,
    nsh: { assistant: { name: 'Cherry' } },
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
    mockBusy = false;
    mockRows = new Map();
    mockHeaderHeight = 0;
    mockSpeechPlaybackInset = 0;
    mockIsSelecting = false;
    mockCoverVisible = false;
    mockComposerPresented = false;
    mockList.mockClear();
    mockShowToast.mockClear();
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
      renderer = create(enabledTranscript({ nsh: undefined }));
    });
    expectStandard();
    act(() => renderer!.update(enabledTranscript({ onLoadOlder: load })));
    expect(reader().initialMessageId).toBe('u1');
    expect(reader().rows[0]).toMatchObject({ id: 'u1', text: 'Hello' });
    expect(reader().initialOffset).toBe(94);
    reader().onPosition('u1', 134);
    expect(messageListMemory.write).toHaveBeenCalledWith('s1', { key: 'u1', offset: 50 });
    reader().onPosition();
    expect(messageListMemory.write).toHaveBeenLastCalledWith('s1', null);
    act(() => reader().onLoadOlder());
    expect(load).toHaveBeenCalledTimes(1);
    act(() => renderer!.update(enabledTranscript({ nsh: undefined })));
    expectStandard();
  });

  test('the native reader and artifacts drawer have distinct keys for the same session', () => {
    const errors = jest.spyOn(console, 'error');
    try {
      act(() => {
        renderer = create(enabledTranscript({ dataKey: 's1', artifactsSessionId: 's1' }));
      });
      expect(reader().rows[0].id).toBe('u1');
      expect(renderer!.root.findByProps({ testID: 'artifacts-drawer' })).toBeDefined();
      expect(errors.mock.calls.flat().join(' ')).not.toContain(
        'Encountered two children with the same key',
      );
    } finally {
      errors.mockRestore();
    }
  });

  test('renders only the live or finished interactive answer through the existing React row', () => {
    const answer = (text: string, status: 'pending' | 'success' = 'success'): MessageListItem => ({
      id: 'a',
      role: 'assistant',
      agentSessionId: 's1',
      status,
      data: { parts: [{ type: 'text', text }] },
    });
    const code = answer('~~~ts\nconst language = "openui-lang"\n~~~');
    const program = '~~~openui-lang\nroot = Card("",[Metric("Total", 90)])';
    act(() => {
      renderer = create(enabledTranscript({ messages: [code] }));
    });
    expect(reader().rows[0].text).toContain('const language');
    const before = { ...code, id: 'earlier' };
    const streaming = answer(program, 'pending');
    const renderMessage = jest.fn((_message: MessageListItem) => null);
    act(() =>
      renderer!.update(enabledTranscript({ messages: [before, streaming], renderMessage })),
    );
    expect(reader().rows[0].text).toContain('const language');
    expect(reader().rows[1]).toEqual({
      id: 'a',
      role: 'assistant',
      pending: true,
      text: '',
      details: false,
      meta: { inline: true },
    });
    let inline: ReactTestRenderer;
    act(() => {
      inline = create(reader().renderInlineRow(1));
    });
    expect(renderMessage.mock.lastCall?.[0]).toBe(streaming);
    const card = answer(program + '\n~~~');
    act(() => renderer!.update(enabledTranscript({ messages: [before, card], renderMessage })));
    expect(reader().rows[1]).toMatchObject({ pending: false, meta: { inline: true } });
    expect(JSON.stringify(reader().rows)).not.toContain('Metric');
    act(() => inline.update(reader().renderInlineRow(1)));
    expect(renderMessage.mock.lastCall?.[0]).toBe(card);
    act(() => {
      reader().onAction({ kind: 'more', id: 'a' });
      reader().onAction({ kind: 'copy', id: 'a' });
      inline.unmount();
    });
    expect(mockCopy).not.toHaveBeenCalled();
    expect(renderer!.root.findAllByType('MessageDetail' as never)).toHaveLength(0);
    expect(mockList).not.toHaveBeenCalled();
    expect(mockShowToast).not.toHaveBeenCalled();
    act(() => renderer!.update(enabledTranscript({ messages: [{ ...card, role: 'user' }] })));
    expect(reader().rows[0].role).toBe('user');
  });

  test('a message detail stays over the reader and a load failure retires just this window', () => {
    act(() => {
      renderer = create(
        enabledTranscript({
          messages: [{ id: 'a', role: 'assistant', status: 'error', data: {} }],
        }),
      );
    });
    act(() => reader().onAction({ kind: 'details', id: 'a' }));
    const detail = renderer!.root.findByType('MessageDetail' as never);
    expect(reader().rows[0].id).toBe('a');
    act(() => detail.props.onClose());
    expect(renderer!.root.findAllByType('MessageDetail' as never)).toHaveLength(0);
    expect(reader().rows[0].id).toBe('a');
    act(() => renderer!.update(enabledTranscript({ dataKey: 's2' })));
    act(() => reader().onFailure());
    expectStandard();
    expect(mockShowToast).toHaveBeenCalledWith({ label: 'chat.nsh.failed', variant: 'danger' });
    act(() => renderer!.update(enabledTranscript({ dataKey: 's2' })));
    expectStandard();
    act(() => renderer!.update(enabledTranscript({ dataKey: 's2', nsh: undefined })));
    act(() => renderer!.update(enabledTranscript({ dataKey: 's2' })));
    expect(reader().rows[0].id).toBe('u1');
  });

  test('uses the current message and session policy for direct actions and discards stale IDs', () => {
    const message: MessageListItem = {
      id: 'a',
      role: 'assistant',
      status: 'success',
      data: { parts: [{ type: 'text', text: 'First answer' }] },
    };
    act(() => {
      renderer = create(enabledTranscript({ messages: [message] }));
    });
    const press = reader().onAction;
    act(() => press({ kind: 'retry', id: 'a' }));
    expect(mockRetry).not.toHaveBeenCalled();
    mockRows = new Map([['a', { canRetry: true, showsTimestamp: false, showsDisclaimer: false }]]);
    mockBusy = true;
    const updated: MessageListItem = {
      ...message,
      data: { parts: [{ type: 'text', text: 'Updated answer' }] },
    };
    act(() => renderer!.update(enabledTranscript({ messages: [updated] })));
    expect(reader().rows[0].meta.canRetry).toBe(true);
    act(() => {
      press({ kind: 'retry', id: 'a' });
      press({ kind: 'copy', id: 'a' });
      press({ kind: 'quote', id: 'a', value: 'Updated' });
    });
    expect(mockRetry).not.toHaveBeenCalled();
    expect(mockCopy).toHaveBeenCalledWith({
      messageId: 'a',
      text: 'Updated answer',
      notifySuccess: true,
    });
    expect(mockQuote).toHaveBeenCalledWith({ messageId: 'a', text: 'Updated' });
    mockBusy = false;
    act(() => renderer!.update(enabledTranscript({ messages: [updated] })));
    act(() => press({ kind: 'retry', id: 'a' }));
    expect(mockRetry).toHaveBeenCalledWith({ messageId: 'a' });
    act(() =>
      renderer!.update(enabledTranscript({ messages: [{ ...updated, status: 'pending' }] })),
    );
    act(() => {
      press({ kind: 'retry', id: 'a' });
      press({ kind: 'copy', id: 'a' });
    });
    act(() => renderer!.update(enabledTranscript()));
    act(() => {
      press({ kind: 'copy', id: 'a' });
      press({ kind: 'retry', id: 'a' });
      press({ kind: 'quote', id: 'u1', value: 'Hello' });
    });
    expect(mockQuote).toHaveBeenCalledTimes(1);
    expect(mockCopy).toHaveBeenCalledTimes(1);
    expect(mockRetry).toHaveBeenCalledTimes(1);
  });

  test('looks up adjacent answers and question branches without accepting a target from the reader', () => {
    const q: MessageListItem = {
      id: 'q',
      role: 'user',
      status: 'success',
      questionBranch: { siblings: ['previous', 'q'] },
      data: {},
    };
    const a: MessageListItem = {
      id: 'a',
      role: 'assistant',
      status: 'success',
      data: {},
      branch: {
        key: 'branch',
        siblings: [
          { id: 'a', status: 'success', modelId: 'm1' },
          { id: 'next', status: 'success', modelId: 'm2' },
        ],
      },
    };
    act(() => {
      renderer = create(enabledTranscript({ messages: [q, a] }));
    });
    expect(reader().rows.map((row: { meta: { branch: unknown } }) => row.meta.branch)).toEqual([
      { index: 1, count: 2 },
      { index: 0, count: 2 },
    ]);
    act(() => {
      reader().onAction({ kind: 'previous', id: 'a' });
      reader().onAction({ kind: 'next', id: 'q' });
      reader().onAction({ kind: 'next', id: 'a', targetId: 'arbitrary' });
      reader().onAction({ kind: 'previous', id: 'q' });
    });
    expect(mockSelectBranch.mock.calls).toEqual([
      [{ messageId: 'a', targetId: 'next' }],
      [{ messageId: 'q', targetId: 'previous' }],
    ]);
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

  test('opens source and step details against the message and routes subagent activity to its owner', () => {
    const message: MessageListItem = {
      id: 'a',
      role: 'assistant',
      status: 'success',
      data: {
        parts: [
          { type: 'reasoning', text: 'Plain reasoning' },
          {
            type: 'dynamic-tool',
            toolName: 'subagent',
            toolCallId: 'sub',
            state: 'output-available',
            input: {},
            output: {},
          },
          { type: 'text', text: 'Source [cite:s] and [link](https://example.com/path)' },
          { type: 'source-url', sourceId: 's', url: 'https://example.com/private' },
        ],
      },
    };
    act(() => {
      renderer = create(enabledTranscript({ messages: [message] }));
    });
    act(() => reader().onAction({ kind: 'step', id: 'a', index: 5 }));
    expect(renderer!.root.findAllByType('StepDetail' as never)).toHaveLength(0);
    act(() => reader().onAction({ kind: 'step', id: 'a', index: 1 }));
    expect(mockOpenSubagent).toHaveBeenCalledWith(expect.objectContaining({ answerId: 'detail' }));
    act(() => reader().onAction({ kind: 'step', id: 'a', index: 0 }));
    const step = renderer!.root.findByType('StepDetail' as never);
    expect(step.props).toMatchObject({ message, index: 0 });
    act(() => step.props.onClose());
    act(() => reader().onAction({ kind: 'link', id: 'a', value: '#cherry-source-1' }));
    const sources = renderer!.root.findByType('SourceGroup' as never);
    expect(sources.props.focusNumber).toBe(1);
    expect(sources.props.citationNumberBySourceId.get('s')).toBe(1);
    act(() => sources.props.onClose());
    act(() => {
      reader().onAction({ kind: 'link', id: 'a', value: 'file:///private' });
      reader().onAction({ kind: 'link', id: 'a', value: 'https://other.com' });
      reader().onAction({ kind: 'link', id: 'a', value: 'https://example.com/path' });
    });
    expect(mockOpenExternalUrl.mock.calls).toEqual([['https://example.com/path']]);
  });

  test('opens only the latest managed file and ignores a late result after removal', async () => {
    const attachment: MessageListItem = {
      id: 'q',
      role: 'user',
      status: 'success',
      data: {
        parts: [
          {
            type: 'file',
            mediaType: 'image/png',
            url: 'file:///untrusted',
            providerMetadata: { cherry: { fileEntryId: fileId } },
          },
        ],
      },
    };
    mockGet.mockResolvedValue({ id: fileId });
    mockGetUri.mockResolvedValue('file:///trusted');
    act(() => {
      renderer = create(enabledTranscript({ messages: [attachment] }));
    });
    const press = () => reader().onAction({ kind: 'file', id: 'q', index: 0 });
    await act(async () => {
      reader().onAction({ kind: 'file', id: 'q', index: 1 });
      press();
      press();
    });
    expect(mockGet).toHaveBeenCalledTimes(2);
    expect(mockGet.mock.calls[0][1].signal.aborted).toBe(true);
    expect(mockOpenFile.mock.calls).toEqual([[{ entry: { id: fileId }, uri: 'file:///trusted' }]]);
    let finish!: (uri: string) => void;
    const loading = new Promise<string>((resolve) => {
      finish = resolve;
    });
    mockGetUri.mockReturnValueOnce(loading);
    await act(async () => {
      press();
    });
    act(() => renderer!.update(enabledTranscript()));
    await act(async () => {
      finish('file:///late');
      await loading;
    });
    expect(mockOpenFile).toHaveBeenCalledTimes(1);
  });

  test('the enabled preference respects selection and quote navigation', () => {
    mockIsSelecting = true;
    act(() => {
      renderer = create(enabledTranscript());
    });
    expectStandard();
    mockIsSelecting = false;
    act(() => renderer!.update(enabledTranscript({ initialScrollTarget: { messageId: 'u1' } })));
    expectStandard();
    act(() => renderer!.update(enabledTranscript()));
    expect(reader().rows[0].id).toBe('u1');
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
