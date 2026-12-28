import { use } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import {
  type AgentChatDraftHandoff,
  createChatComposerHandoff,
  type ChatRouteParamsInput,
} from '@/frontend/appShell/navigation/chat';
import { createReadyAttachmentDraft } from '@/frontend/components/Composer/utils/composerAttachments';
import { cacheService } from '@/frontend/data/CacheService';
import type { AgentTurnView } from '@/shared/contracts/agent';
import { DataApiErrorFactory } from '@/shared/data/api/errors';
import { FileEntrySchema } from '@/shared/data/types/file';
import type { FileFolder } from '@/shared/data/types/fileLibrary';

import { ChatScreen } from '..';
import { ChatInput } from '../components/ChatInput';
import { readSelectionMentions } from '../components/ChatInput/utils/selectionMentions';
import { ChatWorkspace } from '../components/ChatWorkspace';
import { ChatContinuationContext } from '../context/ChatContinuationContext';
import type { useAgentChatControls } from '../runtime/ChatProvider';

const mockShareApi = { get: jest.fn() };
const mockSetParams = jest.fn((params: typeof mockRouteParams) => {
  mockRouteParams = { ...mockRouteParams, ...params };
  notifyTestStore();
});
const mockQueryClient = { getQueryData: jest.fn(), setQueryData: jest.fn() };
jest.mock('@/frontend/hooks/useChatBackground', () => ({ useChatBackground: () => ({}) }));
jest.mock('@tanstack/react-query', () => ({
  ...jest.requireActual('@tanstack/react-query'),
  useQuery: () => ({ data: undefined }),
  useQueryClient: () => mockQueryClient,
}));
jest.mock('@/frontend/data', () => ({
  useApiClient: () => mockShareApi,
  useBackendModule: () => ({ getTarget: () => null }),
  usePersistCache: jest.requireActual('@/frontend/data/hooks/useCache').usePersistCache,
  useCache: jest.requireActual('@/frontend/data/hooks/useCache').useCache,
  useQuery: (path: string, options?: { enabled?: boolean }) => {
    if (path === '/files/folders/:id')
      return { data: options?.enabled ? mockWorkspaceFolder : undefined };
    if (path === '/files/workspace' || path === '/files/folders') return {};
    return { data: { items: [] } };
  },
  useMutation: () => ({ trigger: jest.fn() }),
  queryKeys: { agentSessions: { messages: (id: string) => ['agentSessions', id, 'messages'] } },
}));
jest.mock('../share/ChatShareSelectionProvider', () => ({
  ChatShareSelectionProvider: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('../share/ChatShareControls', () => ({
  ChatShareComposerGuard: ({ children }: { children: React.ReactNode }) => children,
  ChatShareSelectionControls: () => null,
}));
jest.mock('../share/chatShareSelection', () => ({
  ...jest.requireActual('../share/chatShareSelection'),
  useIsChatShareSelecting: () => {
    const { useSyncExternalStore } = jest.requireActual<typeof import('react')>('react');
    useSyncExternalStore(subscribeTestStore, getTestStoreVersion, getTestStoreVersion);
    return mockIsSelecting;
  },
}));
jest.mock('../context/ChatEditingProvider', () => ({
  ChatEditingProvider: ({ children }: { children?: React.ReactNode }) => children,
  useChatEditing: () => ({ editing: mockEditing }),
}));
jest.mock('../runtime/agentMessageProjection', () => ({ resolveMessageModel: () => undefined }));

let chatControlsInput: Parameters<typeof useAgentChatControls>[0] | undefined;
let chatInputProps: Record<string, unknown> | undefined;
let chatWorkspaceProps: Record<string, unknown> | undefined;
let dockProps: Record<string, unknown> | undefined;
let mockRouteResolverRendered: boolean;
let mockComposerProviderInstance: number | undefined;
let mockComposerProviderMountCount: number;
const mockComposerProviderRenders = jest.fn();
let mockFocused = true;
const mockFocusListeners = new Set<() => void>();
const mockSubscribeFocus = (listener: () => void) => {
  mockFocusListeners.add(listener);
  return () => mockFocusListeners.delete(listener);
};
let mockRouteParams: ChatRouteParamsInput;
let mockDraftHandoff: AgentChatDraftHandoff | undefined;
let mockWorkspaceFolder: FileFolder | undefined;
let mockComposerWorkspaceFolderId: string | null | undefined;
let mockSessionData: { agentId: string; id: string } | undefined;
let mockSessionError: Error | undefined;
let mockSessionStatus: AgentTurnView['status'] | undefined;
let mockAgentError: Error | undefined;
let mockSessionIsLoading: boolean;
let mockDockClearance = 0;
let mockDraftText = '';
let mockAttachments: unknown[] = [];
let mockIsSelecting = false;
let mockMessages: unknown[] = [];
let mockEditing: unknown = undefined;
const mockSessionRefetch = jest.fn();
const mockDismissInput = jest.fn();
const initialAppState = AppState.currentState;
const appStateListeners = new Set<(state: AppStateStatus) => void>();
const changeAppState = (state: AppStateStatus) => {
  AppState.currentState = state;
  act(() => appStateListeners.forEach((listener) => listener(state)));
};
const testListeners = new Set<() => void>();
let testStoreVersion = 0;
const subscribeTestStore = (listener: () => void) => {
  testListeners.add(listener);
  return () => {
    testListeners.delete(listener);
  };
};
const getTestStoreVersion = () => testStoreVersion;
const notifyTestStore = () => {
  testStoreVersion += 1;
  testListeners.forEach((listener) => listener());
};

jest.mock('@/frontend/appShell/navigationShell/state', () => ({
  ...jest.requireActual('@/frontend/appShell/navigationShell/state'),
  useNavigationDockClearance: () => mockDockClearance,
}));

jest.mock('@cherrystudio/ui/components', () => ({
  Glyph: jest.requireActual('@cherrystudio/ui/components').Glyph,

  InteractionCard: {
    ComposerSlot: ({ children }: { children?: React.ReactNode }) => children,
    ComposerStack: ({ children }: { children?: React.ReactNode }) => children,
    Overlay: ({ children }: { children?: React.ReactNode }) => children,
  },
  NoticeLine: jest.requireActual('@cherrystudio/ui/components').NoticeLine,

  Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
  BackgroundPressArea: ({ children, ...props }: { children?: React.ReactNode }) =>
    jest.requireActual('react').createElement('BackgroundPressArea', props, children),
  getComposerExtraBottomOffset: jest.requireActual('@cherrystudio/ui/components')
    .getComposerExtraBottomOffset,
  composerContentGap: 24,
  Composer: {
    Clearance: ({ children }: { children?: React.ReactNode }) => children,
    Expansion: ({ children }: { children?: React.ReactNode }) => children,
  },
  useComposerExpansion: () => null,
  ContentState: {
    Error: () => null,
  },
  getComposerBottomPadding: () => 38,
  getComposerKeyboardStickyOffset: () => 26,
}));

jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: jest.requireActual('react-native').View },
  Extrapolation: { CLAMP: 'clamp' },
  interpolate: () => 1,
  useAnimatedStyle: () => ({}),
  useSharedValue: (initial: unknown) => {
    const { useRef } = jest.requireActual('react');
    return useRef({
      value: initial,
      get() {
        return this.value;
      },
      set(value: unknown) {
        this.value = value;
      },
    }).current;
  },
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 34, left: 0, right: 0, top: 0 }),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('@/frontend/components/Composer', () => ({
  ComposerDismissArea: jest.requireActual(
    '@/frontend/components/Composer/components/ComposerDismissArea',
  ).ComposerDismissArea,
  ComposerDock: ({ children, ...props }: { children?: React.ReactNode }) => {
    dockProps = props;
    return children;
  },
  useComposerAttachments: () => {
    const { useSyncExternalStore } = jest.requireActual<typeof import('react')>('react');
    useSyncExternalStore(subscribeTestStore, getTestStoreVersion, getTestStoreVersion);
    return mockAttachments;
  },
  useComposerDraftSelector: <T,>(selector: (draft: string) => T) => {
    const { useSyncExternalStore } = jest.requireActual<typeof import('react')>('react');
    useSyncExternalStore(subscribeTestStore, getTestStoreVersion, getTestStoreVersion);
    return selector(mockDraftText);
  },
  useComposerHandoffAppend: jest.fn(),
  ComposerDropArea: ({ children }: { children?: React.ReactNode }) => children,
  ComposerSessionProvider: ({
    children,
    workspaceFolderId,
  }: {
    children?: React.ReactNode;
    workspaceFolderId?: string | null;
  }) => {
    mockComposerProviderRenders();
    mockComposerWorkspaceFolderId = workspaceFolderId;
    const { useState } = jest.requireActual<typeof import('react')>('react');
    const [instance] = useState(() => ++mockComposerProviderMountCount);
    mockComposerProviderInstance = instance;
    return children;
  },
}));

jest.mock('@/frontend/components/Message', () => ({
  AssistantMessage: () => null,
  useDesktopTaskPipViews: () => [],
}));
jest.mock('@/frontend/components/McpApp', () => ({
  McpAppConversationProvider: ({ children }: { children?: React.ReactNode }) => children,
}));

jest.mock('@/frontend/components/Composer/context/ComposerProvider', () => ({
  useComposerPresentationActions: () => ({ dismissInput: mockDismissInput }),
  useComposerPresentationState: () => ({ isEditing: true }),
}));

jest.mock('expo-router', () => ({
  useFocusEffect: (callback: () => void) => {
    const { useEffect } = jest.requireActual<typeof import('react')>('react');
    useEffect(callback, [callback]);
  },
  useIsPreview: () => false,
  useIsFocused: () =>
    jest.requireActual('react').useSyncExternalStore(mockSubscribeFocus, () => mockFocused),
  useLocalSearchParams: () => {
    const { useSyncExternalStore } = jest.requireActual<typeof import('react')>('react');
    useSyncExternalStore(subscribeTestStore, getTestStoreVersion);
    return mockRouteParams;
  },
  useNavigation: () => ({ setParams: mockSetParams }),
  useRouter: () => ({ push: jest.fn() }),
}));

jest.mock('expo-router/react-navigation', () => ({
  useHeaderHeight: () => 0,
}));

jest.mock('@/frontend/appShell/header', () => ({ MainHeader: () => null }));
jest.mock('@/frontend/appShell/sidebar', () => ({ useSidebarPresence: () => 'closed' }));

jest.mock('@/frontend/hooks/agent', () => ({
  useAgentApiById: (agentId: string | undefined) => {
    const agent =
      agentId === 'agent-1'
        ? {
            id: 'agent-1',
            mode: 'standard',
            defaultWorkspaceFolderId: mockWorkspaceFolder?.id ?? null,
          }
        : undefined;
    return { agent, error: mockAgentError, query: { data: agent, error: mockAgentError } };
  },
  useAgentSession: (sessionId: string | undefined) => ({
    data: sessionId === mockSessionData?.id ? mockSessionData : undefined,
    error: sessionId === 'session-1' ? mockSessionError : undefined,
    isLoading: Boolean(sessionId) && mockSessionIsLoading,
    refetch: mockSessionRefetch,
  }),
  useAgentSessionStatus: () => ({ status: mockSessionStatus }),
}));

const mockChatControls = {
  composer: { draft: {}, quote: {}, submission: { get: jest.fn() } },
  cancel: jest.fn(),
  canSend: undefined,
  completePendingSend: jest.fn(),
  enteringUserMessageId: undefined,
  isApprovalPending: false,
  isBusy: false,
  pendingSend: undefined,
  sendMessage: jest.fn(),
};

jest.mock('../runtime', () => ({
  useAgentChatClient: () => ({}),
  useAgentSessionState: () => undefined,
  latestConversationImageResult: jest.requireActual('../runtime/agentImageResult')
    .latestConversationImageResult,
  selectContextUsageSource: jest.requireActual('../runtime/contextUsage').selectContextUsageSource,
  useAgentChatControls: (input: Parameters<typeof useAgentChatControls>[0]) => {
    chatControlsInput = input;
    return mockChatControls;
  },
  useAgentChatDraftHandoff: () => mockDraftHandoff,
  useLocalConversation: () => ({
    snapshot: {
      title: '',
      freshness: { state: 'current' },
      liveMessages: [],
      executions: [],
      interactions: [],
    },
    messages: mockMessages,
    messageWindow: {
      dataKey: 'session-1',
      isLoadingInitial: false,
      isRefreshing: false,
      isLoadingOlder: false,
      isLoadingNewer: false,
      hasNewerMessages: false,
      hasOlderMessages: false,
      messages: [],
      loadOlder: jest.fn(),
      loadNewer: jest.fn(),
      retry: jest.fn(),
    },
  }),
}));

jest.mock('../hooks/useSessionReadReceipt', () => ({ useSessionReadReceipt: jest.fn() }));

jest.mock('@/frontend/hooks/file', () =>
  jest.requireActual('@/frontend/hooks/file/useFileWorkspace'),
);

jest.mock('../components/FileWorkspaceSheet', () => ({ FileWorkspaceSheet: () => null }));

jest.mock('../components/BrowserPreviewProvider', () => ({
  BrowserPreviewProvider: ({ children }: React.PropsWithChildren) => children,
}));
jest.mock('../components/DesktopTaskQuickBar', () => ({ DesktopTaskQuickBar: () => null }));

jest.mock('../components/LocalRuntimeStatus', () => ({ LocalRuntimeStatus: () => null }));

jest.mock('../components/ChatInput', () => ({
  ChatInput: (props: Record<string, unknown>) => {
    chatInputProps = props;
    return null;
  },
}));

jest.mock('../components/ChatRouteResolver', () => ({
  ChatRouteResolver: () => {
    mockRouteResolverRendered = true;
    return null;
  },
}));

let mockContinuation: React.ContextType<typeof ChatContinuationContext>;
function MockContinuationProbe() {
  mockContinuation = use(ChatContinuationContext);
  return null;
}

jest.mock('../components/ChatWorkspace', () => ({
  AssistantMessageUsage: () => null,
  ChatDraftState: () => null,
  ChatEmptyState: () => null,
  ChatWorkspace: (props: Record<string, unknown>) => {
    chatWorkspaceProps = props;
    return <MockContinuationProbe />;
  },
}));

jest.mock('../quotes/ChatQuoteProvider', () => ({
  ChatQuoteProvider: ({ children }: { children?: React.ReactNode }) => children,
}));

jest.mock('../quotes/useChatQuoteNavigation', () => ({
  useChatQuoteNavigation: () => ({
    navigation: undefined,
    highlight: undefined,
    openQuote: jest.fn(),
    onTargetRestored: jest.fn(),
    onReady: jest.fn(),
    cancel: jest.fn(),
  }),
}));

describe('ChatScreen composer dock wiring', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
    chatControlsInput = undefined;
    mockWorkspaceFolder = undefined;
    mockComposerWorkspaceFolderId = undefined;
    chatInputProps = undefined;
    chatWorkspaceProps = undefined;
    mockContinuation = undefined;
    dockProps = undefined;
    mockRouteResolverRendered = false;
    mockComposerProviderInstance = undefined;
    mockComposerProviderMountCount = 0;
    mockFocused = true;
    mockRouteParams = { agentId: 'agent-1', sessionId: 'session-1' };
    mockDraftHandoff = undefined;
    cacheService.setPersist('chat.last_agent_id', null);
    cacheService.setPersist('chat.interrupted_session_id', null);
    mockSessionData = { agentId: 'agent-1', id: 'session-1' };
    mockSessionError = undefined;
    mockSessionStatus = undefined;
    mockAgentError = undefined;
    mockSessionIsLoading = false;
    mockDockClearance = 0;
    mockDraftText = '';
    mockAttachments = [];
    mockIsSelecting = false;
    mockMessages = [];
    mockEditing = undefined;
    AppState.currentState = 'active';
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
      appStateListeners.add(listener);
      return { remove: () => appStateListeners.delete(listener) };
    });
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    AppState.currentState = initialAppState;
    appStateListeners.clear();
    jest.restoreAllMocks();
  });

  it('sends the card as its own turn without consuming the editor draft or attachments', async () => {
    mockDraftText = 'unfinished message';
    mockAttachments = [{ id: 'file' }];
    act(() => {
      renderer = create(<ChatScreen />);
    });
    expect(mockContinuation?.busy).toBe(false);
    await mockContinuation!.send('Days = 4');
    expect(mockChatControls.sendMessage).toHaveBeenCalledWith({
      parts: [{ type: 'text', text: 'Days = 4' }],
    });
    expect(mockDraftText).toBe('unfinished message');
    expect(mockAttachments).toEqual([{ id: 'file' }]);
    mockChatControls.composer.submission.get.mockReturnValueOnce({ isSubmitting: true });
    await expect(mockContinuation!.send('Days = 5')).rejects.toThrow('Chat is busy');
    expect(mockChatControls.sendMessage).toHaveBeenCalledTimes(1);
  });

  it('removes card submission when the chat is selecting messages', () => {
    mockIsSelecting = true;
    act(() => {
      renderer = create(<ChatScreen />);
    });
    expect(chatWorkspaceProps).toBeDefined();
    expect(mockContinuation).toBeUndefined();
  });

  it('publishes focus changes without re-rendering resolved chat content or its composer', () => {
    act(() => {
      renderer = create(<ChatScreen />);
    });
    const input = chatControlsInput;
    const workspace = chatWorkspaceProps;
    const composer = chatInputProps;
    const renders = mockComposerProviderRenders.mock.calls.length;
    const focus = input?.focusSource;
    expect(focus?.get()).toBe(true);
    const changed = jest.fn(() => focus?.get());
    const unsubscribe = focus?.subscribe(changed);

    act(() => {
      mockFocused = false;
      mockFocusListeners.forEach((listener) => listener());
    });
    act(() => {
      mockFocused = true;
      mockFocusListeners.forEach((listener) => listener());
    });
    expect(changed.mock.results.map(({ value }) => value)).toEqual([false, true]);
    expect(chatControlsInput).toBe(input);
    expect(chatWorkspaceProps).toBe(workspace);
    expect(chatInputProps).toBe(composer);
    expect(mockComposerProviderRenders).toHaveBeenCalledTimes(renders);
    unsubscribe?.();
  });

  it('keeps composer measurements outside screen rendering and overlays the transcript', () => {
    act(() => {
      renderer = create(<ChatScreen />);
    });

    expect(chatWorkspaceProps).toMatchObject({
      contentBottomInset: 24,
      keyboardOffset: 26,
    });
    expect(dockProps).toMatchObject({
      layoutMode: 'expandable-overlay',
    });
    const onHeightChange = dockProps?.onHeightChange as (height: number) => void;
    act(() => onHeightChange(180));
    expect(chatWorkspaceProps).toMatchObject({
      contentBottomInset: 24,
      keyboardOffset: 26,
    });
    expect((chatWorkspaceProps?.feedbackHintBottomOffset as { get(): number }).get()).toBe(180);
    expect(chatInputProps).toMatchObject({
      agentId: 'agent-1',
      controls: mockChatControls,
      dismissKeyboardOnSend: true,
      sessionId: 'session-1',
    });
    expect(chatWorkspaceProps).toMatchObject({
      onPendingSendDisplayed: mockChatControls.completePendingSend,
    });
  });

  it('keys the chat controls by the composer identity', () => {
    act(() => {
      renderer = create(<ChatScreen />);
    });
    expect(chatControlsInput).toMatchObject({
      agentId: 'agent-1',
      composerKey: 0,
      sessionId: 'session-1',
    });

    mockRouteParams = { agentId: 'agent-1', sessionId: 'session-2' };
    mockSessionData = { agentId: 'agent-1', id: 'session-2' };
    act(() => {
      renderer?.update(<ChatScreen />);
    });

    expect(chatControlsInput).toMatchObject({
      agentId: 'agent-1',
      composerKey: 1,
      sessionId: 'session-2',
    });
  });

  it('waits for the Session entity before enabling its composer', () => {
    mockSessionData = undefined;
    mockSessionIsLoading = true;

    act(() => {
      renderer = create(<ChatScreen />);
    });

    expect(chatInputProps).toBeUndefined();
    expect(chatWorkspaceProps).toMatchObject({ sessionId: 'session-1' });

    // Without a composer there is nothing to dismiss, so a background tap
    // stays inert.
    const background = renderer!.root.find(
      (node) => typeof node.type === 'string' && node.props.testID === 'chat-background',
    );
    expect(background.props.disabled).toBe(true);
    expect(mockDismissInput).not.toHaveBeenCalled();
  });

  it.each([null, 2])(
    'preserves the Office selection seed and uses only an active folder for attachments (deletedAt=%s)',
    (deletedAt) => {
      const id = '00000000-0000-7000-8000-000000000010';
      mockWorkspaceFolder = {
        id,
        name: 'Reports',
        parentId: null,
        createdAt: 1,
        updatedAt: 1,
        deletedAt,
      };
      mockSessionData = undefined;
      const fileEntryId = '00000000-0000-7000-8000-000000000011';
      const attachment = createReadyAttachmentDraft(
        {
          entry: FileEntrySchema.parse({
            id: fileEntryId,
            filename: 'report.docx',
            size: 10,
            provenance: 'generated',
            mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            createdAt: 1,
            updatedAt: 1,
          }),
          uri: 'file:///managed/report.docx',
        },
        `file-entry:${fileEntryId}`,
      );
      const selection = {
        label: 'report.docx · ¶1',
        selection: {
          file_entry_id: fileEntryId,
          anchor: { format: 'docx' as const, paragraph: 0 },
          excerpt: 'Selected text',
        },
      };
      const composerHandoff = createChatComposerHandoff({
        attachments: [attachment],
        draft: '',
        selection,
      });
      mockRouteParams = { agentId: 'agent-1', composerHandoff };
      act(() => {
        renderer = create(<ChatScreen />);
      });

      expect(chatControlsInput).toMatchObject({
        defaultWorkspaceFolderId: id,
        initialAttachments: [{ fileEntryId }],
        seedHandoff: composerHandoff,
        workspaceFolderId: deletedAt === null ? id : null,
      });
      expect(
        readSelectionMentions(chatControlsInput?.initialDraft ?? '').selectionReferences,
      ).toMatchObject([selection]);
      expect(mockComposerWorkspaceFolderId).toBe(deletedAt === null ? id : null);
    },
  );

  it('clears a remembered Session confirmed missing and restores the last available draft', () => {
    mockRouteParams = {};
    cacheService.setPersist('chat.last_agent_id', 'agent-1');
    cacheService.setPersist('chat.interrupted_session_id', 'session-1');
    mockSessionData = undefined;
    mockSessionError = DataApiErrorFactory.notFound('AgentSession', 'session-1');

    act(() => {
      renderer = create(<ChatScreen />);
    });

    expect(mockSetParams).toHaveBeenCalledWith(
      expect.objectContaining({ agentId: 'agent-1', sessionId: undefined }),
    );
    expect(chatInputProps).toMatchObject({ agentId: 'agent-1', sessionId: undefined });
    expect(cacheService.getPersist('chat.interrupted_session_id')).toBeNull();
  });

  it.each([false, true])(
    'keeps the interrupted Session after a temporary detail failure (cached detail: %s)',
    (hasCachedDetail) => {
      mockRouteParams = {};
      cacheService.setPersist('chat.interrupted_session_id', 'session-1');
      if (!hasCachedDetail) mockSessionData = undefined;
      mockSessionError = new Error('Database unavailable');

      act(() => {
        renderer = create(<ChatScreen />);
      });

      expect(mockRouteResolverRendered).toBe(false);
      expect(mockRouteParams.sessionId).toBe('session-1');
      expect(cacheService.getPersist('chat.interrupted_session_id')).toBe('session-1');
    },
  );

  it('restores a different interrupted Session when the requested Session is missing', () => {
    cacheService.setPersist('chat.interrupted_session_id', 'session-2');
    mockSessionData = { agentId: 'agent-1', id: 'session-2' };
    mockSessionStatus = 'running';
    mockSessionError = DataApiErrorFactory.notFound('AgentSession', 'session-1');

    act(() => {
      renderer = create(<ChatScreen />);
    });

    expect(mockRouteParams.sessionId).toBe('session-2');
    expect(chatWorkspaceProps).toMatchObject({ sessionId: 'session-2' });
    expect(cacheService.getPersist('chat.interrupted_session_id')).toBe('session-2');
  });

  it('keeps search history readable after the owning Agent is deleted', () => {
    mockRouteParams = { sessionId: 'session-1', messageId: 'saved-message' };
    mockSessionData = { agentId: 'deleted-agent', id: 'session-1' };
    mockAgentError = DataApiErrorFactory.notFound('Agent', 'deleted-agent');
    mockMessages = [{ display: { id: 'saved-message', role: 'user' } }];

    act(() => {
      renderer = create(<ChatScreen />);
    });

    expect(mockSetParams).not.toHaveBeenCalled();
    expect(mockRouteResolverRendered).toBe(false);
    expect(chatWorkspaceProps).toMatchObject({ sessionId: 'session-1', messages: mockMessages });
    expect(chatInputProps).toBeUndefined();
    expect(cacheService.getPersist('chat.interrupted_session_id')).toBeNull();
  });

  it('isolates a new Draft composer from the established Session composer', () => {
    act(() => {
      renderer = create(<ChatScreen />);
    });
    expect(mockComposerProviderInstance).toBe(1);

    mockRouteParams = { agentId: 'agent-1' };
    mockSessionData = undefined;
    act(() => renderer?.update(<ChatScreen />));

    expect(mockComposerProviderInstance).toBe(2);
  });

  it('keeps the workspace and input mounted when the first send confirms the draft', () => {
    mockRouteParams = { agentId: 'agent-1' };
    act(() => {
      renderer = create(<ChatScreen />);
    });
    const workspace = renderer!.root.findByType(ChatWorkspace);
    const input = renderer!.root.findByType(ChatInput);

    mockDraftHandoff = { agentId: 'agent-1', sessionId: 'session-1' };
    mockRouteParams = mockDraftHandoff;
    mockSessionData = undefined;
    mockSessionIsLoading = true;
    act(() => renderer?.update(<ChatScreen />));
    expect(renderer!.root.findByType(ChatWorkspace)).toBe(workspace);
    expect(renderer!.root.findByType(ChatInput)).toBe(input);

    mockDraftHandoff = undefined;
    mockSessionData = { agentId: 'agent-1', id: 'session-1' };
    mockSessionIsLoading = false;
    act(() => renderer?.update(<ChatScreen />));
    expect(renderer!.root.findByType(ChatWorkspace)).toBe(workspace);
    expect(renderer!.root.findByType(ChatInput)).toBe(input);
    expect(input.props.sessionId).toBe('session-1');
  });

  it('starts a fresh composer session when the route switches Sessions', () => {
    act(() => {
      renderer = create(<ChatScreen />);
    });
    expect(mockComposerProviderInstance).toBe(1);

    mockRouteParams = { agentId: 'agent-1', sessionId: 'session-2' };
    mockSessionData = { agentId: 'agent-1', id: 'session-2' };
    act(() => {
      renderer?.update(<ChatScreen />);
    });

    expect(mockComposerProviderInstance).toBe(2);
    expect(mockComposerProviderMountCount).toBe(2);
  });

  it('mounts the cached draft route immediately without unmounting when params finish syncing', () => {
    mockRouteParams = {};
    cacheService.setPersist('chat.last_agent_id', 'agent-1');
    mockSessionData = undefined;

    act(() => {
      renderer = create(<ChatScreen />);
    });

    expect(mockRouteResolverRendered).toBe(false);

    expect(chatInputProps).toMatchObject({ agentId: 'agent-1', sessionId: undefined });
    expect(mockComposerProviderInstance).toBe(1);

    expect(mockRouteParams.agentId).toBe('agent-1');
    expect(mockComposerProviderInstance).toBe(1);
    expect(mockComposerProviderMountCount).toBe(1);
  });

  it('opens a fresh draft on cold launch after viewing an idle session', () => {
    act(() => {
      renderer = create(<ChatScreen />);
    });
    expect(chatWorkspaceProps).toMatchObject({ sessionId: 'session-1' });
    expect(cacheService.getPersist('chat.last_agent_id')).toBe('agent-1');
    expect(cacheService.getPersist('chat.interrupted_session_id')).toBeNull();

    act(() => renderer?.unmount());
    mockRouteParams = {};
    act(() => {
      renderer = create(<ChatScreen />);
    });

    expect(mockRouteParams).toMatchObject({ agentId: 'agent-1', sessionId: undefined });
    expect(chatInputProps).toMatchObject({ agentId: 'agent-1', sessionId: undefined });
  });

  it.each(['running', 'completed'] as const)(
    'restores a %s background turn without remounting while params sync',
    (backgroundStatus) => {
      mockSessionStatus = 'running';
      act(() => {
        renderer = create(<ChatScreen />);
      });
      changeAppState('background');
      mockSessionStatus = backgroundStatus;
      act(() => renderer?.update(<ChatScreen />));
      expect(cacheService.getPersist('chat.interrupted_session_id')).toBe('session-1');
      act(() => renderer?.unmount());

      AppState.currentState = 'active';
      mockRouteParams = {};
      mockSetParams.mockImplementationOnce(() => undefined);
      act(() => {
        renderer = create(<ChatScreen />);
      });

      expect(mockRouteResolverRendered).toBe(false);
      expect(chatWorkspaceProps).toMatchObject({ sessionId: 'session-1' });
      expect(mockComposerProviderInstance).toBe(2);
      expect(mockRouteParams.sessionId).toBeUndefined();
      expect(cacheService.getPersist('chat.interrupted_session_id')).toBe('session-1');
      expect(mockSetParams).toHaveBeenCalledTimes(1);
      expect(mockSetParams).toHaveBeenCalledWith(
        expect.objectContaining({ sessionId: 'session-1' }),
      );

      mockRouteParams = mockSetParams.mock.calls[0][0];
      act(() => notifyTestStore());
      expect(mockComposerProviderMountCount).toBe(2);
      expect(chatInputProps).toMatchObject({ agentId: 'agent-1', sessionId: 'session-1' });
      expect(cacheService.getPersist('chat.interrupted_session_id')).toBe(
        backgroundStatus === 'running' ? 'session-1' : null,
      );

      mockSessionStatus = 'completed';
      act(() => renderer?.update(<ChatScreen />));
      expect(cacheService.getPersist('chat.interrupted_session_id')).toBeNull();
      expect(mockRouteParams.sessionId).toBe('session-1');
      expect(mockComposerProviderMountCount).toBe(2);

      act(() => renderer?.unmount());
      mockRouteParams = {};
      act(() => {
        renderer = create(<ChatScreen />);
      });
      expect(chatInputProps).toMatchObject({ agentId: 'agent-1', sessionId: undefined });
    },
  );

  it('clears a foreground completion immediately and opens a draft on the next cold launch', () => {
    mockSessionStatus = 'running';
    act(() => {
      renderer = create(<ChatScreen />);
    });
    expect(cacheService.getPersist('chat.interrupted_session_id')).toBe('session-1');

    mockSessionStatus = 'completed';
    act(() => renderer?.update(<ChatScreen />));
    expect(cacheService.getPersist('chat.interrupted_session_id')).toBeNull();
    expect(mockRouteParams.sessionId).toBe('session-1');

    act(() => renderer?.unmount());
    mockRouteParams = {};
    act(() => {
      renderer = create(<ChatScreen />);
    });
    expect(chatInputProps).toMatchObject({ agentId: 'agent-1', sessionId: undefined });
  });

  it('retains a background completion until the user returns to the same chat', () => {
    mockSessionStatus = 'running';
    act(() => {
      renderer = create(<ChatScreen />);
    });

    changeAppState('background');
    mockSessionStatus = 'completed';
    act(() => renderer?.update(<ChatScreen />));
    expect(cacheService.getPersist('chat.interrupted_session_id')).toBe('session-1');

    changeAppState('active');
    expect(cacheService.getPersist('chat.interrupted_session_id')).toBeNull();
    expect(chatWorkspaceProps).toMatchObject({ sessionId: 'session-1' });
    expect(mockComposerProviderMountCount).toBe(1);
  });

  it('clears the interrupted Session when the user switches to a draft', () => {
    mockSessionStatus = 'running';

    act(() => {
      renderer = create(<ChatScreen />);
    });

    expect(cacheService.getPersist('chat.last_agent_id')).toBe('agent-1');
    expect(cacheService.getPersist('chat.interrupted_session_id')).toBe('session-1');

    mockRouteParams = { agentId: 'agent-1' };
    mockSessionData = undefined;
    act(() => {
      renderer?.update(<ChatScreen />);
    });

    expect(cacheService.getPersist('chat.last_agent_id')).toBe('agent-1');
    expect(cacheService.getPersist('chat.interrupted_session_id')).toBeNull();
  });

  it('falls back to ChatRouteResolver when route is empty and no last agent is cached', () => {
    mockRouteParams = {};
    cacheService.setPersist('chat.last_agent_id', null);
    mockSessionData = undefined;

    act(() => {
      renderer = create(<ChatScreen />);
    });

    expect(mockRouteResolverRendered).toBe(true);
    expect(mockSetParams).not.toHaveBeenCalled();
  });

  test.each([0, 32])(
    'leaves the bottom scrim to the transcript when dock clearance is %i',
    (dockClearance) => {
      mockDockClearance = dockClearance;

      act(() => {
        renderer = create(<ChatScreen />);
      });

      expect(dockProps).toBeDefined();
      expect(dockProps?.surface).toBeUndefined();
    },
  );
});
