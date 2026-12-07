import { AppState, type AppStateStatus } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { createChatComposerHandoff } from '@/frontend/appShell/navigation/chat';
import { cacheService } from '@/frontend/data/CacheService';
import { useFileWorkspace } from '@/frontend/hooks/file';
import type { AgentTurnView } from '@/shared/contracts/agent';
import { DataApiErrorFactory } from '@/shared/data/api/errors';
import type { DraftWorkspaceSelection } from '@/shared/data/cache/cacheSchemas';
import type { FileFolder } from '@/shared/data/types/fileLibrary';

import { ChatScreen } from '../ChatScreen';

const mockShareApi = { get: jest.fn(), patch: jest.fn() };
const mockSetParams = jest.fn((params: typeof mockRouteParams) => {
  mockRouteParams = { ...mockRouteParams, ...params };
  notifyTestStore();
});
const mockQueryClient = { getQueryData: jest.fn(), setQueryData: jest.fn() };
jest.mock('@tanstack/react-query', () => ({
  ...jest.requireActual('@tanstack/react-query'),
  useQueryClient: () => mockQueryClient,
}));
const mockToastShow = jest.fn();
const mockCreateInternalEntry = jest.fn();
const mockDraftWorkspaces = new Map<string, DraftWorkspaceSelection>();
let mockFolderResult: { data?: FileFolder | null; error?: Error };
let mockAgentLoading: boolean;
let mockFocused: boolean;
let mockUseRealComposer: boolean;
let mockSessionFolder: FileFolder | null;
const defaultFolderId = '01900000-0000-7000-8000-000000000001';
jest.mock('@/frontend/data', () => ({
  useApiClient: () => mockShareApi,
  useBackendModule: () => ({
    getTarget: () => null,
    createInternalEntry: mockCreateInternalEntry,
  }),
  useCache: (key: string) => [
    mockDraftWorkspaces.get(key) ?? null,
    (value: DraftWorkspaceSelection) => mockDraftWorkspaces.set(key, value),
  ],
  useQuery: (path: string) => {
    if (path === '/files/folders/:id') {
      return {
        ...mockFolderResult,
        isLoading: mockFolderResult.data === undefined && !mockFolderResult.error,
      };
    }
    if (path === '/files/workspace') return { data: mockSessionFolder };
    if (path === '/agents') return { data: { items: [] } };
    return {};
  },
  useMutation: () => ({ trigger: jest.fn() }),
  usePersistCache: jest.requireActual('@/frontend/data/hooks/useCache').usePersistCache,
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

let chatControlsInput: Record<string, unknown> | undefined;
let chatInputProps: Record<string, unknown> | undefined;
let chatWorkspaceProps: Record<string, unknown> | undefined;
let dockProps: Record<string, unknown> | undefined;
let mockRouteResolverRendered: boolean;
let mockComposerProviderInstance: number | undefined;
let mockComposerProviderMountCount: number;
let mockRouteParams: {
  agentId?: string;
  sessionId?: string;
  messageId?: string;
  composerHandoff?: string;
  workspaceDraftId?: string;
};
let mockSessionData: { agentId: string; id: string } | undefined;
let mockSessionError: Error | undefined;
let mockSessionStatus: AgentTurnView['status'] | undefined;
let mockAgentError: Error | undefined;
let mockSessionIsLoading: boolean;
let mockDockClearance = 0;
let mockLiquidGlass = false;
let mockDraftText = '';
let mockAttachments: unknown[] = [];
let mockIsSelecting = false;
let mockMessages: unknown[] = [];
let mockEditing: unknown = undefined;
const mockSessionRefetch = jest.fn();
const mockDismissInput = jest.fn();
let mockActiveLockCount = 0;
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

jest.mock('heroui-native/utils', () => ({
  cn: (...values: unknown[]) => values.filter(Boolean).join(' '),
}));
jest.mock('@/frontend/appShell/navigationShell/state', () => ({
  ...jest.requireActual('@/frontend/appShell/navigationShell/state'),
  useNavigationDockClearance: () => mockDockClearance,
  useLockTabBarMinimize: (locked: boolean) => {
    const { useEffect } = jest.requireActual<typeof import('react')>('react');
    useEffect(() => {
      if (!locked) return;
      mockActiveLockCount += 1;
      return () => {
        mockActiveLockCount = Math.max(0, mockActiveLockCount - 1);
      };
    }, [locked]);
  },
}));
jest.mock('@/frontend/utils/constants', () => ({
  get isLiquidGlassAvailable() {
    return mockLiquidGlass;
  },
}));

jest.mock('@cherrystudio/ui/components', () => ({
  useToast: () => ({ toast: { show: mockToastShow } }),
  BackgroundPressArea: ({ children, ...props }: { children?: React.ReactNode }) =>
    jest.requireActual('react').createElement('BackgroundPressArea', props, children),
  composerContentGap: 24,
  Composer: { Expansion: ({ children }: { children?: React.ReactNode }) => children },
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
  getComposerExtraBottomOffset: jest.requireActual(
    '@/frontend/components/Composer/utils/composerDockOffset',
  ).getComposerExtraBottomOffset,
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
  useComposerHandoffAppend: jest.requireActual(
    '@/frontend/components/Composer/hooks/useComposerHandoffAppend',
  ).useComposerHandoffAppend,
  ComposerDropArea: ({ children }: { children?: React.ReactNode }) => children,
  ComposerSessionProvider: ({
    children,
    ...props
  }: React.ComponentProps<
    typeof import('@/frontend/components/Composer').ComposerSessionProvider
  >) => {
    const { useState } = jest.requireActual<typeof import('react')>('react');
    const [instance] = useState(() => ++mockComposerProviderMountCount);
    mockComposerProviderInstance = instance;
    if (mockUseRealComposer) {
      const { ComposerSessionProvider } = jest.requireActual(
        '@/frontend/components/Composer/components/ComposerSessionProvider',
      );
      return (
        <ComposerSessionProvider {...props} draftStore={undefined}>
          {children}
        </ComposerSessionProvider>
      );
    }
    return children;
  },
}));

jest.mock('@/frontend/components/McpApp', () => ({
  McpAppConversationProvider: ({ children }: { children?: React.ReactNode }) => children,
}));

jest.mock('@/frontend/components/Composer/hooks/useComposerPresentation', () => ({
  useComposerPresentation: () => ({ state: {}, actions: {} }),
}));
jest.mock('@/frontend/components/Composer/context/ComposerProvider', () => ({
  ...jest.requireActual('@/frontend/components/Composer/context/ComposerProvider'),
  useComposerPresentationActions: () => ({ dismissInput: mockDismissInput }),
  useComposerPresentationState: () => ({ isEditing: true }),
}));

jest.mock('expo-router', () => ({
  useFocusEffect: (callback: () => void) => {
    const { useEffect } = jest.requireActual<typeof import('react')>('react');
    useEffect(callback, [callback]);
  },
  useIsPreview: () => false,
  useIsFocused: () => mockFocused,
  useLocalSearchParams: () => {
    const { useSyncExternalStore } = jest.requireActual<typeof import('react')>('react');
    useSyncExternalStore(subscribeTestStore, getTestStoreVersion);
    return mockRouteParams;
  },
  useNavigation: () => ({ setParams: mockSetParams }),
  useRouter: () => ({ push: jest.fn() }),
}));

jest.mock('@/frontend/appShell/header', () => ({ MainHeader: () => null }));
jest.mock('@/frontend/appShell/sidebar', () => ({ useSidebarPresence: () => 'closed' }));

jest.mock('@/frontend/hooks/agent', () => ({
  useAgentApiById: (agentId: string | undefined) => {
    const agent =
      !mockAgentLoading && agentId === 'agent-1'
        ? {
            id: 'agent-1',
            mode: 'standard',
            defaultWorkspaceFolderId: defaultFolderId,
            updatedAt: '2026-12-07T00:00:00.000Z',
          }
        : undefined;
    return {
      agent,
      error: mockAgentError,
      isLoading: mockAgentLoading,
      query: { data: agent, error: mockAgentError },
    };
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
  composer: { draft: {}, quote: {} },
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
  latestConversationImageResult: jest.requireActual('../runtime/agentImageResult')
    .latestConversationImageResult,
  selectContextUsageSource: jest.requireActual('../runtime/contextUsage').selectContextUsageSource,
  useAgentChatControls: (input: { agentId?: string; composerKey: number; sessionId?: string }) => {
    chatControlsInput = input;
    return mockChatControls;
  },
  useAgentChatDraftHandoff: () => undefined,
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

jest.mock('@/frontend/hooks/file', () => ({
  useFileWorkspace: jest.requireActual('@/frontend/hooks/file/useFileWorkspace').useFileWorkspace,
}));

jest.mock('../components/FileWorkspaceSheet', () => ({ FileWorkspaceSheet: () => null }));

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

jest.mock('../components/ChatWorkspace', () => ({
  AssistantMessageUsage: () => null,
  ChatComposerClearance: ({ children }: { children?: React.ReactNode }) => children,
  ChatDraftState: () => null,
  ChatEmptyState: () => null,
  ChatWorkspace: (props: Record<string, unknown>) => {
    chatWorkspaceProps = props;
    return null;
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
    mockShareApi.patch.mockReset().mockResolvedValue({});
    mockDraftWorkspaces.clear();
    mockFolderResult = {};
    mockAgentLoading = false;
    mockFocused = true;
    mockUseRealComposer = false;
    mockSessionFolder = null;
    chatControlsInput = undefined;
    chatInputProps = undefined;
    chatWorkspaceProps = undefined;
    dockProps = undefined;
    mockRouteResolverRendered = false;
    mockComposerProviderInstance = undefined;
    mockComposerProviderMountCount = 0;
    mockRouteParams = { agentId: 'agent-1', sessionId: 'session-1' };
    cacheService.setPersist('chat.last_agent_id', null);
    cacheService.setPersist('chat.interrupted_session_id', null);
    mockSessionData = { agentId: 'agent-1', id: 'session-1' };
    mockSessionError = undefined;
    mockSessionStatus = undefined;
    mockAgentError = undefined;
    mockSessionIsLoading = false;
    mockDockClearance = 0;
    mockLiquidGlass = false;
    mockDraftText = '';
    mockAttachments = [];
    mockIsSelecting = false;
    mockMessages = [];
    mockEditing = undefined;
    mockActiveLockCount = 0;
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

  it('uses the draft default for the first send while folder metadata is pending', () => {
    mockRouteParams = { agentId: 'agent-1' };
    mockSessionData = undefined;
    act(() => {
      renderer = create(<ChatScreen />);
    });

    expect(chatControlsInput).toMatchObject({ workspaceFolderId: defaultFolderId });
  });

  it('keeps an incoming attachment pending, then imports it into the default before metadata loads', async () => {
    mockAgentLoading = true;
    mockUseRealComposer = true;
    mockCreateInternalEntry.mockImplementation(() => new Promise(() => {}));
    mockRouteParams = {
      agentId: 'agent-1',
      composerHandoff: createChatComposerHandoff({
        draft: 'Shared text',
        attachments: [
          {
            id: 'incoming',
            kind: 'file',
            mediaType: 'application/pdf',
            name: 'incoming.pdf',
            uri: 'file:///incoming.pdf',
          },
        ],
      }),
    };
    mockSessionData = undefined;
    act(() => {
      renderer = create(<ChatScreen />);
    });
    expect(mockCreateInternalEntry).not.toHaveBeenCalled();
    expect(chatControlsInput?.initialAttachments).toBeUndefined();

    mockAgentLoading = false;
    await act(async () => renderer?.update(<ChatScreen />));
    expect(mockCreateInternalEntry).toHaveBeenCalledTimes(1);
    expect(mockCreateInternalEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        folderId: defaultFolderId,
        name: 'incoming.pdf',
      }),
    );
  });

  it('keeps an explicit draft clear across remount and inherits again on a fresh draft', async () => {
    mockRouteParams = {
      agentId: 'agent-1',
      workspaceDraftId: '01900000-0000-7000-8000-000000000003',
    };
    mockSessionData = undefined;
    const select = jest.fn<Promise<void>, [string | null]>();
    function DraftPicker() {
      const workspace = useFileWorkspace({
        workspaceDraftId: '01900000-0000-7000-8000-000000000003',
        defaultFolderId,
      });
      select.mockImplementation(workspace.select);
      return null;
    }
    act(() => {
      renderer = create(
        <>
          <ChatScreen />
          <DraftPicker />
        </>,
      );
    });
    await act(async () => select(null));
    act(() => renderer?.unmount());
    act(() => {
      renderer = create(<ChatScreen />);
    });
    expect(chatControlsInput).toMatchObject({ workspaceFolderId: null });

    mockRouteParams = { agentId: 'agent-1' };
    act(() => renderer?.update(<ChatScreen />));
    expect(chatControlsInput).toMatchObject({ workspaceFolderId: defaultFolderId });
  });

  it.each([null, '01900000-0000-7000-8000-000000000002'])(
    'keeps an existing session binding %s isolated from the Agent default',
    (sessionFolderId) => {
      mockSessionFolder = sessionFolderId ? ({ id: sessionFolderId } as FileFolder) : null;
      function BindingProbe() {
        const workspace = useFileWorkspace({ sessionId: 'session-1', defaultFolderId });
        expect(workspace.folderId).toBe(sessionFolderId);
        return null;
      }
      act(() => {
        renderer = create(
          <>
            <ChatScreen />
            <BindingProbe />
          </>,
        );
      });
      expect(chatControlsInput?.workspaceFolderId).toBeUndefined();
      expect(mockShareApi.patch).not.toHaveBeenCalled();
    },
  );

  it.each([true, false])(
    'clears a deleted default only from a focused draft and only notifies on success (%s)',
    async (succeeds) => {
      mockRouteParams = { agentId: 'agent-1' };
      mockSessionData = undefined;
      mockFocused = false;
      mockFolderResult = { data: null };
      if (!succeeds) mockShareApi.patch.mockRejectedValue(new Error('write failed'));

      function WorkspaceReader() {
        useFileWorkspace({ defaultFolderId });
        return null;
      }
      function Harness() {
        return (
          <>
            <ChatScreen />
            <WorkspaceReader />
          </>
        );
      }
      act(() => {
        renderer = create(<Harness />);
      });
      expect(mockShareApi.patch).not.toHaveBeenCalled();

      mockFocused = true;
      await act(async () => renderer?.update(<Harness />));
      await act(async () => renderer?.update(<Harness />));
      expect(chatControlsInput).toMatchObject({ workspaceFolderId: null });
      expect(mockShareApi.patch).toHaveBeenCalledTimes(1);
      expect(mockShareApi.patch).toHaveBeenCalledWith('/agents/agent-1', {
        body: { defaultWorkspaceFolderId: null },
        query: { expectedUpdatedAt: '2026-12-07T00:00:00.000Z' },
      });
      expect(mockToastShow).toHaveBeenCalledTimes(succeeds ? 1 : 0);
      if (succeeds)
        expect(mockToastShow).toHaveBeenCalledWith({
          label: 'workspace.defaultFolderDeleted',
          variant: 'warning',
        });
    },
  );

  it('keeps a trashed default and preserves it through a failed metadata refresh', () => {
    mockRouteParams = { agentId: 'agent-1' };
    mockSessionData = undefined;
    mockFolderResult = { data: { id: defaultFolderId, deletedAt: 1 } as FileFolder };
    act(() => {
      renderer = create(<ChatScreen />);
    });
    expect(chatControlsInput).toMatchObject({ workspaceFolderId: defaultFolderId });
    mockFolderResult = { data: null, error: new Error('metadata failed') };
    act(() => renderer?.update(<ChatScreen />));
    expect(chatControlsInput).toMatchObject({ workspaceFolderId: defaultFolderId });
    expect(mockShareApi.patch).not.toHaveBeenCalled();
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
      dismissKeyboardOnSend: false,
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

  test.each([
    { dockClearance: 32, glass: true, expectedBackground: undefined },
    { dockClearance: 0, glass: true, expectedBackground: undefined },
    { dockClearance: 32, glass: false, expectedBackground: 'bg-chat-background' },
  ] as const)(
    'passes $expectedBackground to ComposerDock when glass=$glass and dockClearance=$dockClearance',
    ({ dockClearance, glass, expectedBackground }) => {
      mockDockClearance = dockClearance;
      mockLiquidGlass = glass;

      act(() => {
        renderer = create(<ChatScreen />);
      });

      expect(dockProps?.backgroundClassName).toBe(expectedBackground);
    },
  );

  it('locks tab bar minimize when empty, drafting, attaching, selecting, or editing', () => {
    act(() => {
      renderer = create(<ChatScreen />);
    });
    expect(mockActiveLockCount).toBeGreaterThan(0);

    mockMessages = [{ display: { role: 'user' } }];
    act(() => renderer?.update(<ChatScreen />));
    expect(mockActiveLockCount).toBe(0);

    mockDraftText = 'Draft';
    act(() => notifyTestStore());
    expect(mockActiveLockCount).toBeGreaterThan(0);

    mockDraftText = '';
    act(() => notifyTestStore());
    expect(mockActiveLockCount).toBe(0);

    mockAttachments = [{ id: 'a1' }];
    act(() => notifyTestStore());
    expect(mockActiveLockCount).toBeGreaterThan(0);

    mockAttachments = [];
    act(() => notifyTestStore());
    expect(mockActiveLockCount).toBe(0);

    mockIsSelecting = true;
    act(() => notifyTestStore());
    expect(mockActiveLockCount).toBeGreaterThan(0);

    mockIsSelecting = false;
    act(() => notifyTestStore());
    expect(mockActiveLockCount).toBe(0);

    mockEditing = { messageId: 'm1', initialText: 'hi' };
    act(() => renderer?.update(<ChatScreen />));
    expect(mockActiveLockCount).toBeGreaterThan(0);
  });
});
