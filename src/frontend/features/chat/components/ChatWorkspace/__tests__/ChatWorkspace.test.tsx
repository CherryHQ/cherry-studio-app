import { type ComponentProps, createContext, type ReactNode, useMemo } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import {
  ConversationReadError,
  type ConversationMessage,
  type ConversationSnapshot,
} from '@/frontend/appShell/conversation';
import { createComposerValue } from '@/frontend/components/Composer/ComposerDraft';
import type { MessageListItem, MessageListProps } from '@/frontend/components/Message';
import type { AgentApprovalView, AgentMessageView } from '@/shared/contracts/agent';

import { ChatWorkspace as Workspace } from '..';
import type {
  ChatSubscriptionModelChoice,
  ChatSubscriptionModelSource,
} from '../../../chatSubscriptionRecovery';
import {
  createPendingChatMessages,
  mergeAgentMessageViews,
  toAgentMessageListItem,
} from '../../../runtime/agentMessageProjection';
import type { PendingChatSend } from '../../../runtime/ChatProvider';

let mockLongPressActions = true;
jest.mock('@/frontend/appShell/sidebar', () => ({ useSidebarPresence: () => 'closed' }));
jest.mock('@/frontend/data/hooks', () => ({
  usePreference: (key: string) => [
    key === 'ui.chat.long_press_actions'
      ? mockLongPressActions
      : jest.requireActual('@/shared/data/types/assistantMessageToolbar')
          .DEFAULT_ASSISTANT_MESSAGE_TOOLBAR_CONFIG,
    jest.fn(),
  ],
}));
jest.mock('../components/AssistantToolbarManageSheet', () => ({
  AssistantToolbarManageSheet: () => null,
}));
jest.mock('@cherrystudio/ui/materials', () => ({
  TranscriptEdges: () => null,
}));

jest.mock('../../../hooks/useMessageCitationSources', () => ({
  useMessageCitationSources: (messages: readonly ConversationMessage[]) => messages,
}));

jest.mock('react-native-worklets', () => ({ scheduleOnRN: jest.fn() }));
jest.mock('@cherrystudio/ui/motion', () => ({ duration: { base: 250, slow: 350 }, easing: {} }));
jest.mock('react-native-reanimated', () => {
  const { Text, View } = jest.requireActual<typeof import('react-native')>('react-native');
  const entrance = {
    easing: () => entrance,
    reduceMotion: () => entrance,
  };
  return {
    __esModule: true,
    default: { Text, View },
    FadeIn: { duration: () => entrance },
    ReduceMotion: { System: 'system' },
    useDerivedValue: (read: () => unknown) => ({ get: read }),
    useSharedValue: <T,>(initial: T) => ({ get: () => initial, set: jest.fn(), value: initial }),
  };
});

jest.mock('../../../share/chatShareSelection', () => ({
  ...jest.requireActual('../../../share/chatShareSelection'),
  useChatShareSelectionActions: () => ({ beginSelection: jest.fn() }),
  useIsChatShareSelecting: () => false,
  useChatShareFooterHeight: () => ({ height: 0 }),
}));
jest.mock('../../../share/ChatShareControls', () => ({
  ChatShareSelectionRow: ({ children }: { children: ReactNode }) => children,
}));

const mockPendingSendDisplayed = jest.fn();
const mockLoadOlder = jest.fn(async () => undefined);
const mockRetry = jest.fn(async () => undefined);
const mockRetryMessage = jest.fn(async (_input: unknown): Promise<void> => undefined);
let mockIsSessionBusy = false;
const mockForkSession = jest.fn(async () => undefined);
const mockSetStringAsync = jest.fn(async (_text: string): Promise<void> => undefined);
const mockToastShow = jest.fn();
const mockTranslate = (key: string) => key;
let mockCoverVisible: boolean | undefined;
let mockIsLoadingOlder: boolean | undefined;
let mockHistoryError: { title: string; isRetrying?: boolean; onRetry?: () => void } | undefined;
let mockMessageListProps: MessageListProps | undefined;
let mockAgentChatSession: {
  activeTurn: null;
  enteringUserMessageId?: string;
  hasHistoryBeforeActiveTurn?: boolean;
  liveMessages: readonly AgentMessageView[];
  pendingApprovals: readonly AgentApprovalView[];
  pendingQuestion: null;
  sessionId: string;
  status: 'ready';
};

jest.mock('@cherrystudio/ui/shell', () => ({
  ContentState: { Error: () => null, Loading: () => null },
}));

const mockFocus = createContext(true);
const mockUnregister = jest.fn();
const mockFeedbackActions = {
  openFeedback: jest.fn(),
  registerSource: jest.fn(() => mockUnregister),
};
const mockHint = { show: jest.fn(), hide: jest.fn() };
jest.mock('@/frontend/appShell/feedback/FeedbackCaptureProvider', () => ({
  useFeedbackActions: () => mockFeedbackActions,
}));
jest.mock('@/frontend/appShell/feedback/FeedbackHintProvider', () => ({
  useFeedbackHint: () => mockHint,
}));
jest.mock('@/frontend/appShell/feedback', () => ({
  useFeedbackActions: () => mockFeedbackActions,
  ...jest.requireActual('@/frontend/appShell/feedback/useFeedbackSource'),
  ...jest.requireActual('@/frontend/appShell/feedback/useConversationFeedbackHint'),
}));

jest.mock('../../../voice/useMessageSpeech', () => ({
  useEndReadingWithConversation: jest.fn(),
  useMessageSpeech: () => ({ phase: 'idle', isSpeaking: false, toggle: jest.fn() }),
}));
jest.mock('../translation/MessageTranslationProvider', () => ({
  MessageTranslationProvider: ({ children }: { children: ReactNode }) => children,
  useMessageTranslation: () => undefined,
  useMessageTranslationStore: () => null,
}));

jest.mock('@/frontend/components/MarkdownText', () => ({ MarkdownText: () => null }));

jest.mock('@/frontend/components/ModelPicker', () => ({ ModelPickerDrawer: () => null }));

jest.mock('../components/MessageAnswerCards', () => ({
  MessageAnswerCards: () => null,
}));

jest.mock('../components/ExpandedAnswerProvider', () => ({
  ExpandedAnswerProvider: ({ children }: { children: unknown }) => children,
}));

jest.mock('expo-clipboard', () => ({
  setStringAsync: (text: string) => mockSetStringAsync(text),
}));

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn() },
  useFocusEffect: (callback: () => (() => void) | void) =>
    jest.requireActual<typeof import('react')>('react').useEffect(callback, [callback]),
  useIsFocused: () => jest.requireActual('react').use(mockFocus),
  usePathname: () => '/',
  useLocalSearchParams: () => ({}),
}));

jest.mock('expo-router/react-navigation', () => ({
  useHeaderHeight: () => 52,
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 24 }),
}));

jest.mock('@cherrystudio/app-icons/icons/check', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/copy', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/ellipsis', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/pencil', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/share', () => () => null);

jest.mock('@test/cherry-ui/disclosure-content', () => ({
  DisclosureContent: jest.requireActual('react-native').View,
}));
jest.mock('@test/cherry-ui/info-popover', () =>
  jest.requireActual('@test/cherry-ui').forward('InfoPopover'),
);

jest.mock('@test/cherry-ui/motion-presets', () => ({
  fadeFastEnter: jest.requireMock('react-native-reanimated').FadeIn.duration(200),
}));
jest.mock('@test/cherry-ui/button', () => jest.requireActual('@test/cherry-ui').forward('Button'));
jest.mock('@test/cherry-ui/background-press', () =>
  jest.requireActual('@test/cherry-ui').forward('BackgroundPressExclusion'),
);

jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  return {
    TranscriptSelection: ({ children }: { children: ReactNode }) => children,
    MessageAuthor: jest.requireActual('@cherrystudio/ui/components').MessageAuthor,
    MessageMenu: jest.requireActual('@test/cherry-ui').messageMenu(),
    MessageActions: jest.requireActual('@cherrystudio/ui/components').MessageActions,
    MessageBubble: jest.requireActual('@cherrystudio/ui/components').MessageBubble,
    MessageFooter: jest.requireActual('@cherrystudio/ui/components').MessageFooter,
    PageControls: jest.requireActual('@cherrystudio/ui/components').PageControls,
    MessageQuote: ({ text }: { text: string }) =>
      jest.requireActual('react').createElement('MessageQuote', { text }),

    InfoPopover: ({ children }: { children: ReactNode }) => children,
    AnswerCarousel: { Navigation: () => null },

    Transcript: ({
      children,
      error,
      isLoadingMore,
      isCoverVisible,
    }: {
      children: ReactNode;
      error: ReactNode;
      isLoadingMore: boolean;
      isCoverVisible: boolean;
    }) => {
      mockCoverVisible = isCoverVisible;
      mockIsLoadingOlder = isLoadingMore;
      return (
        <>
          {isLoadingMore ? null : error}
          {children}
        </>
      );
    },
    TurnDirectory: { maxTicks: 7 },
    AttachmentTray: jest.requireActual('@cherrystudio/ui/components').AttachmentTray,

    Glyph: jest.requireActual('@cherrystudio/ui/components').Glyph,

    getComposerExtraBottomOffset: jest.requireActual('@cherrystudio/ui/components')
      .getComposerExtraBottomOffset,
    Composer: { Clearance: ({ children }: { children: ReactNode }) => children },
    FilePlaceholder: Object.assign(() => null, { Attachment: () => null, List: () => null }),
    AttachmentImage: () => null,

    PlaybackWaveform: jest.requireActual('@cherrystudio/ui/components').PlaybackWaveform,
    ProgressTrack: jest.requireActual('@cherrystudio/ui/components').ProgressTrack,

    Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
    ActionMenu: ({ children }: { children: ReactNode }) => children,
    BackgroundPressExclusion: ({ children }: { children: ReactNode }) => children,
    Button: (props: object) => createElement('Button', props),
    ContentState: {
      Empty: (props: object) => createElement('ContentState.Empty', props),
      Error: (props: object) => createElement('ContentState.Error', props),
    },
    ContextMenuExclusion: ({ children }: { children: ReactNode }) => children,
    useComposerExpansion: () => null,
    useProgressiveBlurRescan: () => jest.fn(),
    useAlert: () => ({ alert: { confirm: jest.fn() } }),
    useToast: () => ({ toast: { show: mockToastShow } }),
  };
});

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: mockTranslate,
    i18n: { language: 'en-US', resolvedLanguage: 'en-US' },
  }),
}));

jest.mock('../context/CardMedia', () => ({ cardMedia: () => ({}) }));

jest.mock('@/frontend/components/Message', () => ({
  useMessageSelectionAction: () => undefined,
  MessageBlockContext: jest.requireActual('react').createContext(undefined),
  MessageFailureReportProvider: ({ children }: { children: ReactNode }) => children,
  AssistantMessage: ({ children, message }: { children: ReactNode; message: MessageListItem }) => {
    const { createElement } = jest.requireActual('react');
    return createElement('AssistantMessage', { message }, children);
  },
  MessageList: (props: MessageListProps) => {
    const { createElement, Fragment } = jest.requireActual('react');
    mockMessageListProps = props;
    return createElement(
      Fragment,
      null,
      ...props.messages.map((message) =>
        createElement(Fragment, { key: message.id }, props.renderMessage(message)),
      ),
      props.assistantFooter,
    );
  },
  UserMessage: ({ message }: { message: MessageListItem }) => {
    const { createElement } = jest.requireActual('react');
    return createElement('UserMessage', { message });
  },
}));

jest.mock('@/frontend/components/Avatar', () => ({
  AgentAvatar: (props: object) => {
    const { createElement } = jest.requireActual('react');
    return createElement('AgentAvatar', props);
  },
}));

jest.mock('@/frontend/components/ArtifactPreview', () => ({
  ArtifactImageViewer: () => null,
}));

jest.mock('@/frontend/utils/constants', () => ({
  isIOS: false,
}));

jest.mock('@/frontend/hooks/agent', () => ({
  useAgentSession: () => ({ data: { agentId: 'agent-1', title: 'Session title' } }),
}));

jest.mock('@/shared/core/logger/LoggerService', () => ({
  loggerService: {
    withContext: () => ({ debug: jest.fn(), error: jest.fn() }),
  },
}));

const projected = new WeakMap<AgentMessageView, ConversationMessage>();
function project(message: AgentMessageView): ConversationMessage {
  const existing = projected.get(message);
  if (existing) return existing;
  const value: ConversationMessage = {
    key: message.id,
    state: message.status,
    completeness: 'complete',
    actions: {
      retry: {
        availability: { state: 'enabled' },
        execute: async () => {
          await mockRetryMessage({ sessionId: 'session-1', messageId: message.id });
          return { state: 'applied', value: undefined };
        },
      },
      fork: {
        availability: { state: 'enabled' },
        execute: async () => {
          await mockForkSession();
          return { state: 'applied', value: { source: { kind: 'local' }, sessionId: 'fork' } };
        },
      },
    },
    display: toAgentMessageListItem(message) ?? {
      id: message.id,
      role: message.role,
      status: 'success',
      data: {},
    },
  };
  projected.set(message, value);
  return value;
}
// Feed the same scenarios through the public consumption views, preserving the existing assertions.
function ChatWorkspace(
  props: Omit<
    ComponentProps<typeof Workspace>,
    'snapshot' | 'messageWindow' | 'messages' | 'executionSource'
  > & {
    messageWindow: Omit<
      ComponentProps<typeof Workspace>['messageWindow'],
      'messages' | 'dataKey' | 'hasOlderMessages'
    > & {
      messages: readonly AgentMessageView[];
      dataKey?: string;
      hasOlderMessages?: boolean;
    };
  },
) {
  const snapshot: ConversationSnapshot = {
    title: '',
    freshness: { state: 'current' },
    executions: mockIsSessionBusy ? [{ id: 'turn', state: 'running' }] : [],
    interactions: [],
    liveMessages: mockAgentChatSession.liveMessages.map(project),
    enteringMessageKey: mockAgentChatSession.enteringUserMessageId,
    hasHistoryBeforeExecution: mockAgentChatSession.hasHistoryBeforeActiveTurn,
  };
  const history = props.messageWindow.messages;
  const live = mockAgentChatSession.liveMessages;
  const { hasNewerMessages } = props.messageWindow;
  // The production hook memoizes merged rows, so unchanged inputs keep the same array identity.
  const merged = useMemo(
    () => (hasNewerMessages ? history : mergeAgentMessageViews(history, live)).map(project),
    [hasNewerMessages, history, live],
  );
  return (
    <Workspace
      {...props}
      executionSource="local"
      snapshot={snapshot}
      messages={merged}
      messageWindow={{
        ...props.messageWindow,
        hasOlderMessages: true,
        dataKey:
          props.messageWindow.dataKey ?? props.sessionId ?? props.pendingSend?.sessionId ?? '',
        messages: history.map(project),
      }}
    />
  );
}

jest.mock('../../../quotes/MessageQuoteHighlight', () => ({ MessageQuoteHighlight: () => null }));

jest.mock('../components/ChatForkOriginDivider', () => ({
  ChatForkOriginDivider: ({ sourceSessionId }: { sourceSessionId: string }) => {
    const { createElement } = jest.requireActual('react');
    return createElement('ChatForkOriginDivider', { sourceSessionId });
  },
}));

jest.mock('../components/ChatHistoryErrorBanner', () => ({
  ChatHistoryErrorBanner: (props: {
    title: string;
    isRetrying?: boolean;
    onRetry?: () => void;
  }) => {
    mockHistoryError = props;
    return null;
  },
}));

function createMessage(
  id: string,
  role: AgentMessageView['role'],
  status: AgentMessageView['status'] = 'success',
): AgentMessageView {
  return {
    createdAt: '2026-08-09T00:00:00.000Z',
    id,
    parts: [{ id: `${id}-text`, state: 'done', text: id, type: 'text' }],
    role,
    sessionId: 'session-1',
    status,
    turnId: 'turn-1',
    updatedAt: '2026-08-09T00:00:00.000Z',
    stats: null,
    modelId: null,
    inferenceSnapshot: null,
  };
}

function createDeferred<T>() {
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((_resolve, promiseReject) => {
    reject = promiseReject;
  });
  return { promise, reject };
}

function renderWorkspace(
  isPreview: boolean,
  messages: readonly AgentMessageView[],
  sessionId = 'session-1',
  isLoadingInitial = false,
  fork?: { boundaryMessageId: string; sourceSessionId: string },
) {
  let renderer!: ReactTestRenderer;

  act(() => {
    renderer = create(
      createWorkspaceElement(isPreview, messages, sessionId, isLoadingInitial, fork),
    );
  });

  return renderer;
}

function createWorkspaceElement(
  isPreview: boolean,
  messages: readonly AgentMessageView[],
  sessionId = 'session-1',
  isLoadingInitial = false,
  fork?: { boundaryMessageId: string; sourceSessionId: string },
  hasNewerMessages = false,
  subscriptionModelSource?: ChatSubscriptionModelSource,
) {
  return (
    <ChatWorkspace
      onPendingSendDisplayed={mockPendingSendDisplayed}
      subscriptionModelSource={subscriptionModelSource}
      contentBottomInset={isPreview ? 12 : 96}
      forkBoundaryMessageId={fork?.boundaryMessageId}
      forkedFromSessionId={fork?.sourceSessionId}
      isAssistantToolbarEnabled={!isPreview}
      keyboardOffset={isPreview ? 0 : 26}
      messageWindow={{
        hasNewerMessages,
        isLoadingInitial,
        isRefreshing: false,
        isLoadingNewer: false,
        isLoadingOlder: true,
        loadNewer: mockLoadOlder,
        loadOlder: mockLoadOlder,
        messages,
        retry: mockRetry,
      }}
      sessionId={sessionId}
    />
  );
}

describe('ChatWorkspace message rendering integration', () => {
  let renderer: ReactTestRenderer | undefined;
  let requestAnimationFrameSpy: jest.SpyInstance;
  let readyFrame: FrameRequestCallback | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
    mockLongPressActions = true;
    mockIsSessionBusy = false;
    mockAgentChatSession = {
      activeTurn: null,
      liveMessages: [],
      pendingApprovals: [],
      pendingQuestion: null,
      sessionId: 'session-1',
      status: 'ready',
    };
    mockCoverVisible = undefined;
    mockIsLoadingOlder = undefined;
    mockHistoryError = undefined;
    mockMessageListProps = undefined;
    readyFrame = undefined;
    requestAnimationFrameSpy = jest
      .spyOn(global, 'requestAnimationFrame')
      .mockImplementation((callback) => {
        readyFrame = callback;
        return 1;
      });
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    requestAnimationFrameSpy.mockRestore();
  });

  test('releases feedback on blur and restores it on focus without rendering the transcript', () => {
    const chat = createWorkspaceElement(false, [createMessage('user-1', 'user')]);
    const show = (focused: boolean) => (
      <mockFocus.Provider value={focused}>{chat}</mockFocus.Provider>
    );
    act(() => {
      renderer = create(show(true));
    });
    const original = mockMessageListProps;
    expect(original).toBeDefined();
    expect(mockFeedbackActions.registerSource).toHaveBeenCalledTimes(1);
    act(() => renderer?.update(show(false)));
    expect(mockUnregister).toHaveBeenCalledTimes(1);
    expect(mockMessageListProps).toBe(original);
    act(() => renderer?.update(show(true)));
    expect(mockFeedbackActions.registerSource).toHaveBeenCalledTimes(2);
    expect(mockMessageListProps).toBe(original);
  });

  test.each(['user', 'assistant'] as const)(
    'shows an existing-session send immediately and reconciles %s arriving first without duplicate rows',
    (firstRole) => {
      const history = [createMessage('user-1', 'user'), createMessage('assistant-1', 'assistant')];
      const pendingSend: PendingChatSend = {
        sessionId: 'session-1',
        isNewSession: false,
        messages: createPendingChatMessages({
          userMessageId: 'user-2',
          assistantMessageId: 'assistant-2',
          parts: [{ type: 'text', text: 'Follow up' }],
        }),
      };
      const workspace = createWorkspaceElement(false, history);
      renderer = renderWorkspace(false, history);
      act(() => mockMessageListProps?.onReady?.());
      act(() => readyFrame?.(0));
      const send = () => (
        <ChatWorkspace
          {...workspace.props}
          enteringUserMessageId="user-2"
          pendingSend={pendingSend}
        />
      );

      act(() => renderer?.update(send()));
      const ids = ['user-1', 'assistant-1', 'user-2', 'assistant-2'];
      expect(mockMessageListProps?.messages.map((message) => message.id)).toEqual(ids);
      expect(mockMessageListProps?.messages.slice(-2)).toEqual(pendingSend.messages);
      expect(mockMessageListProps?.enteringMessageId).toBe('user-2');
      expect(mockCoverVisible).toBe(false);
      expect(mockPendingSendDisplayed).not.toHaveBeenCalled();

      const user = {
        ...createMessage('user-2', 'user'),
        createdAt: '2026-08-09T00:00:01.000Z',
      };
      const assistant = {
        ...createMessage('assistant-2', 'assistant', 'streaming'),
        createdAt: '2026-08-09T00:00:02.000Z',
      };
      mockAgentChatSession.liveMessages = [firstRole === 'user' ? user : assistant];
      act(() => renderer?.update(send()));
      expect(mockMessageListProps?.messages.map((message) => message.id)).toEqual(ids);
      expect(mockPendingSendDisplayed).not.toHaveBeenCalled();

      mockAgentChatSession.liveMessages = [user, assistant];
      act(() => renderer?.update(send()));
      expect(mockMessageListProps?.messages.map((message) => message.id)).toEqual(ids);
      expect(mockMessageListProps?.messages.at(-1)?.data.parts).toEqual([
        { type: 'text', text: 'assistant-2', state: 'done' },
      ]);
      expect(mockPendingSendDisplayed).toHaveBeenCalledWith('user-2');

      act(() => renderer?.update(workspace));
      expect(mockMessageListProps?.messages.map((message) => message.id)).toEqual(ids);
    },
  );

  test('does not append a send to a page around an older message', () => {
    const history = [createMessage('user-1', 'user'), createMessage('assistant-1', 'assistant')];
    const workspace = createWorkspaceElement(false, history);
    renderer = renderWorkspace(false, history);
    act(() =>
      renderer?.update(
        <ChatWorkspace
          {...workspace.props}
          enteringUserMessageId="user-2"
          messageWindow={{ ...workspace.props.messageWindow, hasNewerMessages: true }}
          pendingSend={{
            sessionId: 'session-1',
            isNewSession: false,
            messages: createPendingChatMessages({
              userMessageId: 'user-2',
              assistantMessageId: 'assistant-2',
              parts: [{ type: 'text', text: 'Follow up' }],
            }),
          }}
        />,
      ),
    );
    expect(mockMessageListProps?.messages.map((message) => message.id)).toEqual([
      'user-1',
      'assistant-1',
    ]);
  });

  test('keeps the first exchange visible through a terminal snapshot and merges partial history by the same IDs', () => {
    const pendingSend: PendingChatSend = {
      sessionId: 'session-1',
      isNewSession: true,
      messages: [
        {
          id: 'user-1',
          role: 'user',
          status: 'pending',
          data: { parts: [{ type: 'text', text: 'Hello' }] },
        },
        { id: 'assistant-1', role: 'assistant', status: 'pending', data: { parts: [] } },
      ],
    };
    const props = {
      pendingSend,
      enteringUserMessageId: 'user-1',
      onPendingSendDisplayed: mockPendingSendDisplayed,
      contentBottomInset: 96,
      isAssistantToolbarEnabled: false,
      keyboardOffset: 26,
      messageWindow: {
        hasNewerMessages: false,
        isLoadingInitial: true,
        isRefreshing: false,
        isLoadingNewer: false,
        isLoadingOlder: false,
        loadNewer: mockLoadOlder,
        loadOlder: mockLoadOlder,
        messages: [],
        retry: mockRetry,
      },
    };
    act(() => {
      renderer = create(<ChatWorkspace {...props} />);
    });
    expect(mockMessageListProps?.messages.map((message) => message.id)).toEqual([
      'user-1',
      'assistant-1',
    ]);
    expect(mockMessageListProps).toMatchObject({
      dataKey: 'session-1',
      enteringMessageId: 'user-1',
      initialLayoutReady: true,
    });
    expect(mockCoverVisible).toBe(false);

    // The initial snapshot can already be terminal and carry no live pair.
    act(() => {
      renderer?.update(<ChatWorkspace {...props} sessionId="session-1" />);
    });
    expect(mockMessageListProps?.messages).toEqual(pendingSend.messages);
    expect(mockCoverVisible).toBe(false);
    expect(mockPendingSendDisplayed).not.toHaveBeenCalled();

    const user = createMessage('user-1', 'user');
    const assistant = createMessage('assistant-1', 'assistant');
    act(() => {
      renderer?.update(
        <ChatWorkspace
          {...props}
          sessionId="session-1"
          messageWindow={{ ...props.messageWindow, messages: [assistant] }}
        />,
      );
    });
    expect(mockMessageListProps?.messages.map((message) => message.id)).toEqual([
      'user-1',
      'assistant-1',
    ]);
    expect(mockMessageListProps?.messages[0]).toBe(pendingSend.messages[0]);
    expect(mockMessageListProps?.messages[1].status).toBe('success');
    expect(mockPendingSendDisplayed).not.toHaveBeenCalled();
    act(() => {
      renderer?.update(
        <ChatWorkspace
          {...props}
          sessionId="session-1"
          messageWindow={{
            ...props.messageWindow,
            hasOlderMessages: true,
            messages: [user, assistant],
            isLoadingInitial: false,
          }}
        />,
      );
    });
    expect(mockMessageListProps?.messages.map((message) => message.id)).toEqual([
      'user-1',
      'assistant-1',
    ]);
    expect(mockPendingSendDisplayed).toHaveBeenCalledWith('user-1');
  });

  test('keys a draft first send by its pending Session while the draft window has no key', () => {
    const pendingSend: PendingChatSend = {
      sessionId: 'session-1',
      isNewSession: true,
      messages: [
        {
          id: 'user-1',
          role: 'user',
          status: 'pending',
          data: { parts: [{ type: 'text', text: 'Hello' }] },
        },
        { id: 'assistant-1', role: 'assistant', status: 'pending', data: { parts: [] } },
      ],
    };
    act(() => {
      renderer = create(
        <ChatWorkspace
          pendingSend={pendingSend}
          enteringUserMessageId="user-1"
          onPendingSendDisplayed={mockPendingSendDisplayed}
          contentBottomInset={96}
          isAssistantToolbarEnabled={false}
          keyboardOffset={26}
          messageWindow={{
            // A draft history window has no Session and reports an empty key.
            dataKey: '',
            hasNewerMessages: false,
            isLoadingInitial: false,
            isRefreshing: false,
            isLoadingNewer: false,
            isLoadingOlder: false,
            loadNewer: mockLoadOlder,
            loadOlder: mockLoadOlder,
            messages: [],
            retry: mockRetry,
          }}
        />,
      );
    });

    // A keyless list would bootstrap LegendList's initial end target from the
    // empty draft and later retarget the viewport to that stale target.
    expect(mockMessageListProps?.dataKey).toBe('session-1');
  });

  test('merges live rows with displayable history and passes list layout', () => {
    const pendingUserMessage = createMessage('user-pending', 'user', 'pending');
    const messages = [
      createMessage('system-1', 'system'),
      createMessage('user-1', 'user'),
      createMessage('assistant-1', 'assistant'),
    ];
    mockAgentChatSession = {
      ...mockAgentChatSession,
      enteringUserMessageId: pendingUserMessage.id,
      liveMessages: [pendingUserMessage],
    };

    renderer = renderWorkspace(false, messages);

    expect(mockMessageListProps?.messages.map((message) => message.id)).toEqual([
      'user-1',
      'assistant-1',
      'user-pending',
    ]);
    expect(mockMessageListProps?.enteringMessageId).toBe('user-pending');
    expect(mockMessageListProps?.contentBottomInset).toBe(96);
    expect(mockMessageListProps?.dataKey).toBe('session-1');
    expect(mockMessageListProps?.initialLayoutReady).toBe(true);
    expect(mockMessageListProps?.keyboardOffset).toBe(26);
    expect(mockMessageListProps?.onLoadOlder).toBe(mockLoadOlder);
    expect(mockIsLoadingOlder).toBe(true);

    const renderMessage = mockMessageListProps?.renderMessage;
    act(() => renderer?.update(createWorkspaceElement(false, messages)));
    expect(mockMessageListProps?.renderMessage).toBe(renderMessage);
  });

  test('keeps the row renderer and list-wide extraData stable while an answer streams', () => {
    const history = [createMessage('user-1', 'user'), createMessage('assistant-1', 'assistant')];
    const streaming = (text: string): AgentMessageView => ({
      ...createMessage('assistant-2', 'assistant', 'streaming'),
      createdAt: '2026-08-09T00:00:01.000Z',
      turnId: 'turn-2',
      parts: [{ id: 'assistant-2-text', state: 'streaming', text, type: 'text' }],
    });
    mockAgentChatSession = { ...mockAgentChatSession, liveMessages: [streaming('a')] };
    renderer = renderWorkspace(false, history);
    const renderMessage = mockMessageListProps?.renderMessage;
    const extraData = mockMessageListProps?.extraData;

    mockAgentChatSession = { ...mockAgentChatSession, liveMessages: [streaming('ab')] };
    act(() => renderer?.update(createWorkspaceElement(false, history)));

    // LegendList refreshes every mounted row when extraData changes, so a
    // streamed chunk must reach only its own row through the item data.
    expect(mockMessageListProps?.messages.at(-1)?.data.parts).toEqual([
      expect.objectContaining({ text: 'ab' }),
    ]);
    expect(mockMessageListProps?.renderMessage).toBe(renderMessage);
    expect(mockMessageListProps?.extraData).toBe(extraData);
  });

  test('switches both kinds of message between inline actions and long press in the same chat', () => {
    const messages = [createMessage('user-1', 'user'), createMessage('assistant-1', 'assistant')];
    mockLongPressActions = false;
    renderer = renderWorkspace(false, messages);
    const inline = () =>
      renderer!.root.findAllByType('Button').map((button) => button.props.testID);
    const menus = () =>
      renderer!.root.findAllByType('MessageMenu' as never).map((trigger) => trigger.props.testID);
    const buttons = ['user-message-copy', 'assistant-message-copy', 'assistant-message-more'];
    expect(inline()).toEqual(expect.arrayContaining(buttons));
    expect(menus()).toEqual([]);

    mockLongPressActions = true;
    act(() => renderer!.update(createWorkspaceElement(false, messages)));
    expect(inline()).not.toContain('user-message-copy');
    expect(inline()).not.toContain('assistant-message-copy');
    expect(menus()).toEqual(['user-message-press', 'assistant-message-press']);

    mockLongPressActions = false;
    act(() => renderer!.update(createWorkspaceElement(false, messages)));
    expect(inline()).toEqual(expect.arrayContaining(buttons));
    expect(menus()).toEqual([]);
  });

  test('mounts the answer actions only after a long press', () => {
    renderer = renderWorkspace(false, [createMessage('assistant-1', 'assistant')]);
    expect(renderer.root.findAllByProps({ testID: 'assistant-message-copy' })).toHaveLength(0);
    const trigger = renderer.root.findByType('MessageMenu' as never);
    act(() => trigger.props.onLongPress());
    expect(renderer.root.findAllByProps({ testID: 'assistant-message-copy' })).toHaveLength(1);
    expect(renderer.root.findAllByProps({ testID: 'assistant-message-more' })).toHaveLength(0);
  });

  test('renders a fork origin after the persisted copied-history boundary', () => {
    const messages = [
      createMessage('copied-user', 'user'),
      createMessage('copied-assistant', 'assistant'),
      createMessage('branch-user', 'user'),
    ];

    renderer = renderWorkspace(false, messages, 'session-1', false, {
      boundaryMessageId: 'copied-assistant',
      sourceSessionId: 'source-session',
    });

    expect(mockMessageListProps?.messages.map((message) => message.id)).toEqual([
      'copied-user',
      'copied-assistant',
      'fork-origin:session-1',
      'branch-user',
    ]);
    expect(renderer.root.findByType('ChatForkOriginDivider').props.sourceSessionId).toBe(
      'source-session',
    );
  });

  test('does not render a fork origin before pagination loads its boundary', () => {
    renderer = renderWorkspace(false, [createMessage('branch-user', 'user')], 'session-1', false, {
      boundaryMessageId: 'copied-assistant',
      sourceSessionId: 'source-session',
    });

    expect(mockMessageListProps?.messages.map((message) => message.id)).toEqual(['branch-user']);
    expect(renderer.root.findAllByType('ChatForkOriginDivider')).toHaveLength(0);
  });

  test('does not reuse a child key across Session-scoped surfaces', () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);

    try {
      renderer = renderWorkspace(false, [createMessage('assistant-1', 'assistant')]);

      expect(
        consoleError.mock.calls.some(([message]) =>
          String(message).includes('Encountered two children with the same key'),
        ),
      ).toBe(false);
    } finally {
      consoleError.mockRestore();
    }
  });

  test('does not show copy failure feedback from the previous Session', async () => {
    const clipboardWrite = createDeferred<void>();
    const assistant = createMessage('assistant-1', 'assistant');
    mockSetStringAsync.mockReturnValueOnce(clipboardWrite.promise);
    renderer = renderWorkspace(false, [assistant]);

    act(() => renderer!.root.findByType('MessageMenu' as never).props.onLongPress());
    const copyButton = renderer.root.findByProps({ testID: 'assistant-message-copy' });
    act(() => copyButton.props.onPress());
    act(() => renderer?.update(createWorkspaceElement(false, [assistant], 'session-2')));
    await act(async () => clipboardWrite.reject(new Error('copy failed')));

    expect(mockToastShow).not.toHaveBeenCalled();
  });

  test.each([true, false])('keeps preview read-only with long press set to %s', (enabled) => {
    mockLongPressActions = enabled;
    renderer = renderWorkspace(true, [createMessage('assistant-1', 'assistant')]);

    expect(mockMessageListProps?.contentBottomInset).toBe(12);
    expect(mockMessageListProps?.keyboardOffset).toBe(0);
    expect(renderer.root.findAllByProps({ testID: 'assistant-message-press' })).toHaveLength(0);
    expect(renderer.root.findAllByProps({ testID: 'assistant-message-toolbar' })).toHaveLength(0);
  });

  test('passes the initial-ready callback through to the history render gate', () => {
    renderer = renderWorkspace(false, [createMessage('user-1', 'user')]);

    expect(mockCoverVisible).toBe(true);
    act(() => mockMessageListProps?.onReady?.());
    expect(readyFrame).toBeDefined();

    act(() => readyFrame?.(0));
    expect(mockCoverVisible).toBe(false);
  });

  test('shows a new Session first exchange without the history loading cover', () => {
    const user = createMessage('user-1', 'user');
    const assistant = createMessage('assistant-1', 'assistant', 'streaming');
    mockAgentChatSession = {
      ...mockAgentChatSession,
      enteringUserMessageId: user.id,
      hasHistoryBeforeActiveTurn: false,
      liveMessages: [user, assistant],
    };

    renderer = renderWorkspace(false, [], 'session-1', true);

    expect(mockMessageListProps?.messages.map((message) => message.id)).toEqual([
      'user-1',
      'assistant-1',
    ]);
    expect(mockCoverVisible).toBe(false);
  });

  test('allows a long press on a settled question outside of preview', () => {
    renderer = renderWorkspace(false, [createMessage('user-1', 'user')]);
    expect(renderer.root.findAllByProps({ testID: 'user-message-press' }).length).toBeGreaterThan(
      0,
    );

    act(() => renderer?.update(createWorkspaceElement(true, [createMessage('user-1', 'user')])));
    expect(renderer.root.findAllByProps({ testID: 'user-message-press' })).toHaveLength(0);
  });

  test('keeps the disclaimer inside a copied answer when a fork divider follows it', () => {
    const copied = createMessage('copied', 'assistant');
    renderer = renderWorkspace(false, [copied], 'session-1', false, {
      boundaryMessageId: 'copied',
      sourceSessionId: 'source-session',
    });
    expect(mockMessageListProps?.assistantFooter).toBeUndefined();
    expect(
      renderer.root
        .findByProps({ testID: 'chat-message-copied' })
        .findAll(
          (item) => item.type === 'Text' && item.props.testID === 'assistant-message-disclaimer',
        ),
    ).toHaveLength(1);
  });

  test('measures the live disclaimer separately so appending a turn leaves the previous row intact', () => {
    const findDisclaimers = (node: ReactTestRenderer['root']) =>
      node.findAll(
        (item) => item.type === 'Text' && item.props.testID === 'assistant-message-disclaimer',
      );

    const u1 = createMessage('user-1', 'user');
    const a1 = createMessage('assistant-1', 'assistant');
    const u2 = createMessage('user-2', 'user');
    const a2Pending = createMessage('assistant-2', 'assistant', 'streaming');
    const a2Done = createMessage('assistant-2', 'assistant', 'success');

    renderer = renderWorkspace(false, [u1, a1]);
    const previous = mockMessageListProps!.messages[1]!;
    expect(mockMessageListProps?.assistantFooter?.props).toMatchObject({
      id: a1.id,
      phase: 'settled',
    });
    expect(findDisclaimers(renderer.root)).toHaveLength(1);
    expect(
      findDisclaimers(renderer.root.findByProps({ testID: 'chat-message-assistant-1' })),
    ).toHaveLength(0);

    act(() => renderer?.update(createWorkspaceElement(false, [u1, a1, u2])));
    expect(mockMessageListProps!.messages[1]).toBe(previous);
    // The user and assistant can arrive separately on a connected session.
    expect(mockMessageListProps?.assistantFooter?.props).toMatchObject({
      id: u2.id,
      phase: 'hidden',
    });
    expect(findDisclaimers(renderer.root)).toHaveLength(0);

    act(() => renderer?.update(createWorkspaceElement(false, [u1, a1, u2, a2Pending])));
    expect(mockMessageListProps?.assistantFooter?.props).toMatchObject({
      id: a2Pending.id,
      phase: 'pending',
    });
    expect(findDisclaimers(renderer.root)).toHaveLength(0);
    const streamingFooter = mockMessageListProps!.assistantFooter;
    const chunk = createMessage('assistant-2', 'assistant', 'streaming');
    act(() => renderer?.update(createWorkspaceElement(false, [u1, a1, u2, chunk])));
    expect(mockMessageListProps!.assistantFooter).toBe(streamingFooter);

    act(() => renderer?.update(createWorkspaceElement(false, [u1, a1, u2, a2Done])));
    expect(findDisclaimers(renderer.root)).toHaveLength(1);
    expect(
      findDisclaimers(renderer.root.findByProps({ testID: 'chat-message-assistant-1' })),
    ).toHaveLength(0);
    expect(
      findDisclaimers(renderer.root.findByProps({ testID: 'chat-message-assistant-2' })),
    ).toHaveLength(0);
    expect(mockMessageListProps?.assistantFooter?.props).toMatchObject({
      id: a2Done.id,
      phase: 'settled',
    });
    for (const status of ['error', 'interrupted', 'cancelled'] as const) {
      const a2 = createMessage('assistant-2', 'assistant', status);
      act(() => renderer?.update(createWorkspaceElement(false, [u1, a1, u2, a2])));
      expect(findDisclaimers(renderer.root)).toHaveLength(status === 'error' ? 0 : 1);
    }

    act(() =>
      renderer?.update(
        createWorkspaceElement(false, [u1, a1, u2, a2Done], 'session-1', false, undefined, true),
      ),
    );
    expect(findDisclaimers(renderer.root)).toHaveLength(0);
  });

  test('keeps the subscription prompt on the live failed tail and removes it on a model switch or newer send', () => {
    const open = jest.fn();
    const modelChoice = {
      sessionId: 'session-1',
      modelId: 'provider::model',
      planName: 'Plus',
      open,
    };
    const source = createComposerValue<ChatSubscriptionModelChoice | undefined>(modelChoice);
    const user = createMessage('question', 'user');
    const failed = (id: string): AgentMessageView => ({
      ...createMessage(id, 'assistant', 'error'),
      parts: [
        {
          id: `${id}-error`,
          type: 'data-error',
          data: {
            code: 'EXECUTION_FAILED',
            message: 'Authentication failed',
            retryable: false,
            failure: {
              version: 1,
              reasonCode: 'auth',
              source: { layer: 'provider', code: 'invalid_api_key' },
              context: { providerId: 'provider' },
            },
          },
        },
      ],
    });
    const messages = [
      user,
      failed('old-failure'),
      createMessage('next-question', 'user'),
      failed('latest-failure'),
    ];
    const render = (input: AgentMessageView[], hasNewer = false) =>
      createWorkspaceElement(false, input, 'session-1', false, undefined, hasNewer, source);
    act(() => {
      renderer = create(render(messages));
    });
    const prompts = () =>
      renderer!.root
        .findAllByProps({ testID: 'chat-subscription-prompt' })
        .filter((node) => typeof node.type === 'string');
    expect(prompts()).toHaveLength(1);
    expect(
      renderer!.root
        .findByProps({ testID: 'chat-message-latest-failure' })
        .findAllByProps({ testID: 'chat-subscription-prompt' }).length,
    ).toBeGreaterThan(0);

    act(() => source.set({ ...modelChoice, modelId: 'cherryai-subscription::paid' }));
    expect(prompts()).toHaveLength(0);
    act(() => source.set(modelChoice));
    expect(prompts()).toHaveLength(1);

    act(() => renderer!.update(render(messages, true)));
    expect(prompts()).toHaveLength(0);
    act(() => renderer!.update(render([...messages, createMessage('new-send', 'user')])));
    expect(prompts()).toHaveLength(0);
  });

  test('surfaces a retryable history error banner even when live messages are visible', async () => {
    mockAgentChatSession = {
      ...mockAgentChatSession,
      liveMessages: [createMessage('live-1', 'assistant', 'streaming')],
    };
    const renderErrorWorkspace = (error: Error, isRefreshing = false) => (
      <ChatWorkspace
        assistantName="Google Antigravity"
        contentBottomInset={0}
        isAssistantToolbarEnabled
        keyboardOffset={0}
        messageWindow={{
          error,
          hasNewerMessages: false,
          isLoadingInitial: false,
          isLoadingNewer: false,
          isLoadingOlder: false,
          isRefreshing,
          loadNewer: async () => undefined,
          loadOlder: mockLoadOlder,
          messages: [],
          retry: mockRetry,
        }}
        onPendingSendDisplayed={mockPendingSendDisplayed}
        sessionId="session-1"
      />
    );
    act(() => {
      renderer = create(renderErrorWorkspace(new Error('history failed')));
    });

    expect(mockHistoryError?.title).toBe('chat.history.loadFailed');
    expect(mockHistoryError?.isRetrying).toBe(false);
    await act(async () => {
      mockHistoryError?.onRetry?.();
    });
    expect(mockRetry).toHaveBeenCalledTimes(1);

    act(() => {
      renderer!.update(renderErrorWorkspace(new Error('history failed'), true));
    });
    expect(mockHistoryError?.isRetrying).toBe(true);

    act(() => {
      renderer!.update(
        renderErrorWorkspace(new ConversationReadError({ code: 'retired', retry: 'none' })),
      );
    });
    expect(mockHistoryError?.title).toBe('chat.history.loadFailed');
    expect(mockHistoryError?.onRetry).toBeUndefined();
  });
});
