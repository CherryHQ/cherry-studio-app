import { Surface } from '@cherrystudio/ui/components';
import { createContext, type ReactNode } from 'react';
import { Pressable } from 'react-native-gesture-handler';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { SidebarFooter } from '../SidebarFooter';
import { SidebarProfileButton } from '../SidebarProfileButton';

const mockDestinationContext = createContext<string | undefined>(undefined);
const mockOpenSettings = jest.fn();
const mockStartNewConversation = jest.fn();
const mockPrepareAccountNavigation = jest.fn();
const mockRouterPush = jest.fn();

let mockShellLayout: { shellMode: 'compact-dock' | 'vertical-rail' | 'wide-rail' } | undefined;
let mockChatSource = {
  source: 'local' as 'local' | 'remote',
  remoteTarget: {
    connectionId: undefined as string | undefined,
    agentId: undefined as string | undefined,
  },
};
let mockSelectionSnapshot = {
  isSelecting: true,
  isDeleting: false,
  selectedIds: new Set(['s1']),
};
const mockSelection = { progress: { get: () => 1 }, exit: jest.fn(), requestDelete: jest.fn() };
let mockLastAgentId: string | undefined;
let mockAgents: { id: string }[] = [{ id: 'agent-default' }];

jest.mock('@cherrystudio/app-icons/icons/settings', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/trash-2', () => () => null);
jest.mock('../../../icons/NewConversationIcon', () => () => null);
jest.mock('@cherrystudio/ui/components', () => ({
  Surface: ({ children }: { children: ReactNode }) => children,
  Spinner: () => null,
}));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: () => null }));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockRouterPush }) }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('react-native-gesture-handler', () => ({ Pressable: jest.fn(() => null) }));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: jest.requireActual('react-native').View },
  useAnimatedStyle: (style: () => object) => style(),
}));
jest.mock('uniwind', () => ({
  useUniwind: () => ({ theme: 'dark' }),
  useResolveClassNames: () => ({}),
}));
jest.mock('@/frontend/appShell/conversation', () => ({
  ConversationSourceBoundary: ({ children }: { children: ReactNode }) => children,
  useConversationAgents: () => ({ items: mockAgents }),
}));
jest.mock('@/frontend/appShell/navigation/chat', () => ({
  useChatSource: () => mockChatSource,
  useConversationTarget: () => ({ agentId: undefined, sessionId: undefined }),
}));
jest.mock('@/frontend/appShell/navigationShell/state', () => ({
  useOptionalNavigationShellLayout: () => mockShellLayout,
}));
jest.mock('@/frontend/data', () => ({ usePersistCache: () => [mockLastAgentId] }));
jest.mock('@/frontend/hooks/agent', () => ({ useAgentSession: () => ({ data: undefined }) }));
jest.mock('@/frontend/hooks/useThemeColor', () => ({ useThemeColor: () => 'black' }));
jest.mock('../../context', () => ({
  useSidebarActions: () => ({
    openSettings: mockOpenSettings,
    prepareAccountNavigation: mockPrepareAccountNavigation,
    startNewConversation: mockStartNewConversation,
  }),
}));
jest.mock('../../hooks/useDockMetrics', () => ({
  useDockMetrics: () => ({ bottomPadding: 0, insetEnd: 0, insetStart: 0 }),
}));
jest.mock('../../hooks/useSidebarDestination', () => ({
  useSidebarDestination: () =>
    jest.requireActual<typeof import('react')>('react').use(mockDestinationContext),
}));
jest.mock('../../SidebarSelectionProvider', () => ({
  useSidebarSelection: () => mockSelection,
  useSidebarSelectionSnapshot: (select: (state: typeof mockSelectionSnapshot) => unknown) =>
    select(mockSelectionSnapshot),
}));
jest.mock('../SidebarProfileButton', () => ({ SidebarProfileButton: () => null }));

describe('SidebarFooter', () => {
  let renderer: ReactTestRenderer;
  const footer = <SidebarFooter covered={false} dockHeight={44} onDockHeightChange={jest.fn()} />;
  const atDestination = (destination?: string) => (
    <mockDestinationContext.Provider value={destination}>{footer}</mockDestinationContext.Provider>
  );

  beforeEach(() => {
    jest.clearAllMocks();
    mockShellLayout = undefined;
    mockChatSource = {
      source: 'local',
      remoteTarget: { connectionId: undefined, agentId: undefined },
    };
    mockSelectionSnapshot = { isSelecting: true, isDeleting: false, selectedIds: new Set(['s1']) };
    mockLastAgentId = undefined;
    mockAgents = [{ id: 'agent-default' }];
  });

  afterEach(() => {
    act(() => renderer?.unmount());
  });

  it.each([
    ['sidebar-cancel-selection', 'pill'],
    ['sidebar-delete-selected', 'circle'],
  ])('wraps %s in an interactive %s Surface during selection mode', (testID, shape) => {
    act(() => {
      renderer = create(atDestination());
    });
    const surfaces = renderer.root.findAllByType(Surface);
    const pressable = renderer.root.findByProps({ testID });
    const surface = surfaces.find((entry) => entry.findAllByProps({ testID }).length > 0);

    expect(surface?.props.interactive).toBe(true);
    expect(surface?.props.shape).toBe(shape);
    expect(pressable).toBeTruthy();
  });

  it('updates settings button selection when destination changes without re-rendering selection controls', () => {
    mockSelectionSnapshot = { isSelecting: false, isDeleting: false, selectedIds: new Set() };
    act(() => {
      renderer = create(atDestination());
    });

    const settingsBtn = () => renderer.root.findByProps({ testID: 'sidebar-settings' });
    expect(settingsBtn().props.accessibilityState.selected).toBe(false);
    jest.mocked(Pressable).mockClear();

    act(() => renderer.update(atDestination('settings')));

    expect(settingsBtn().props.accessibilityState.selected).toBe(true);
    expect(renderer.root.findAllByProps({ testID: 'sidebar-cancel-selection' })).toHaveLength(1);
    expect(renderer.root.findByType(SidebarProfileButton)).toBeTruthy();
  });

  it('starts a new local conversation from the circular new-chat button', () => {
    mockSelectionSnapshot = { isSelecting: false, isDeleting: false, selectedIds: new Set() };
    act(() => {
      renderer = create(atDestination());
    });

    const newChat = renderer.root.findByProps({ testID: 'sidebar-new-chat' });
    act(() => newChat.props.onPress());
    expect(mockStartNewConversation).toHaveBeenCalledWith({
      agentId: 'agent-default',
      source: { kind: 'local' },
    });
  });

  it('ignores deleted lastAgentId and falls back to an existing agent or /agents when empty', () => {
    mockSelectionSnapshot = { isSelecting: false, isDeleting: false, selectedIds: new Set() };
    mockLastAgentId = 'agent-deleted';
    mockAgents = [{ id: 'agent-existing' }];
    act(() => {
      renderer = create(atDestination());
    });

    act(() => renderer.root.findByProps({ testID: 'sidebar-new-chat' }).props.onPress());
    expect(mockStartNewConversation).toHaveBeenCalledWith({
      agentId: 'agent-existing',
      source: { kind: 'local' },
    });

    mockAgents = [];
    act(() =>
      renderer.update(
        <SidebarFooter covered={false} dockHeight={44} onDockHeightChange={jest.fn()} />,
      ),
    );
    act(() => renderer.root.findByProps({ testID: 'sidebar-new-chat' }).props.onPress());
    expect(mockPrepareAccountNavigation).toHaveBeenCalledTimes(1);
    expect(mockRouterPush).toHaveBeenCalledWith('/agents');
  });

  it('renders only the new-chat button in wide-rail mode so WideNavRail owns settings and avatar', () => {
    mockShellLayout = { shellMode: 'wide-rail' };
    mockSelectionSnapshot = { isSelecting: false, isDeleting: false, selectedIds: new Set() };
    act(() => {
      renderer = create(atDestination());
    });

    expect(renderer.root.findAllByType(SidebarProfileButton)).toHaveLength(0);
    expect(renderer.root.findAllByProps({ testID: 'sidebar-settings' })).toHaveLength(0);
    expect(renderer.root.findByProps({ testID: 'sidebar-new-chat' })).toBeTruthy();
  });
});
