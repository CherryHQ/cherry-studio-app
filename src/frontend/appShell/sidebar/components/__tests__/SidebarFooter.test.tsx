import SquarePenIcon from '@cherrystudio/app-icons/icons/square-pen';
import { AvatarTrigger, Surface } from '@cherrystudio/ui/components';
import { type ComponentProps, createContext, type ReactNode } from 'react';
import { StyleSheet, Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import {
  ConversationSourceBoundary,
  useConversationAgents,
} from '@/frontend/appShell/conversation';
import { useAgentSession } from '@/frontend/hooks/agent';

import type { SidebarPresence } from '../../hooks/useSidebarPresence';
import { SidebarFooter } from '../SidebarFooter';
import { SidebarProfileButton } from '../SidebarProfileButton';

const mockDestinationContext = createContext<string | undefined>(undefined);
const mockPresenceContext = createContext<SidebarPresence>('open');
const mockSourceLoadingContext = createContext(false);
const mockOpenSettings = jest.fn();
const mockStartNewConversation = jest.fn();
const mockPrepareAccountNavigation = jest.fn();
const mockRouterPush = jest.fn();

let mockShellLayout: { shellMode: 'compact-dock' | 'vertical-rail' | 'wide-rail' } | undefined;
let mockChatSource: {
  source: 'local' | 'remote' | 'team';
  remoteTarget: {
    connectionId: string | undefined;
    agentId: string | undefined;
  };
  teamTarget?: {
    bindingId?: string;
    agentId?: string;
    sessionId?: string;
  };
} = {
  source: 'local',
  remoteTarget: {
    connectionId: undefined,
    agentId: undefined,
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
let mockAgentsState = { hasNextPage: false, isPending: false, isError: false };
let lastProfileProps: { disabled?: boolean } | undefined;

jest.mock('@cherrystudio/app-icons/icons/settings', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/trash-2', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/square-pen', () => () => null);
jest.mock('@test/cherry-ui/surface', () =>
  jest.requireActual('@test/cherry-ui').forward('Surface'),
);
jest.mock('@cherrystudio/ui/components', () => ({
  AvatarTrigger: jest.requireActual('@cherrystudio/ui/components').AvatarTrigger,
  Drawer: jest.requireActual('@cherrystudio/ui/components').Drawer,
  Surface: ({ children }: { children: ReactNode }) => children,
  Spinner: () => null,
}));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockRouterPush }) }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('react-native-gesture-handler', () => ({
  GestureDetector: ({ children }: { children?: ReactNode }) => children,
  Pressable: 'GesturePressable',
  useTapGesture: (config: unknown) => config,
}));
jest.mock('react-native-reanimated', () => ({
  ...jest.requireActual('react-native-reanimated/mock'),
  __esModule: true,
  default: {
    ...jest.requireActual('react-native-reanimated/mock').default,
    View: jest.requireActual('react-native').View,
  },
  useAnimatedStyle: (style: () => object) => style(),
}));
jest.mock('uniwind', () => ({
  withUniwind: (component: unknown) => component,
  useUniwind: () => ({ theme: 'dark' }),
  useCSSVariable: (tokens: string[]) => tokens.map(() => 'black'),
  useResolveClassNames: () => ({}),
}));
jest.mock('@/frontend/appShell/conversation', () => ({
  ConversationSourceBoundary: jest.fn(function MockConversationSourceBoundary({
    children,
    fallback,
  }: ComponentProps<typeof ConversationSourceBoundary>) {
    const { use } = jest.requireActual<typeof import('react')>('react');
    return use(mockSourceLoadingContext) ? fallback('loading') : children;
  }),
  useConversationAgents: jest.fn(() => ({ items: mockAgents, ...mockAgentsState })),
}));
jest.mock('@/frontend/appShell/conversation/team', () => ({
  teamSessionRef: jest.requireActual('@/frontend/appShell/conversation/team/teamReferences')
    .teamSessionRef,
}));
jest.mock('@/frontend/appShell/navigation/chat', () => ({
  useChatSource: () => mockChatSource,
  useConversationTarget: () => ({ agentId: undefined, sessionId: 'session-1' }),
}));
jest.mock('@/frontend/appShell/navigationShell/state', () => ({
  useOptionalNavigationShellLayout: () => mockShellLayout,
}));
jest.mock('@/frontend/data', () => ({ usePersistCache: () => [mockLastAgentId] }));
jest.mock('@/frontend/hooks/agent', () => ({
  useAgentSession: jest.fn(() => ({ data: undefined })),
}));
jest.mock('../../context', () => ({
  useSidebarActions: () => ({
    openSettings: mockOpenSettings,
    prepareAccountNavigation: mockPrepareAccountNavigation,
    startNewConversation: mockStartNewConversation,
  }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, left: 0, bottom: 0, right: 0 }),
}));
jest.mock('../../hooks/useSidebarDestination', () => ({
  useSidebarDestination: () =>
    jest.requireActual<typeof import('react')>('react').use(mockDestinationContext),
}));
jest.mock('../../hooks/useSidebarPresence', () => ({
  useSidebarPresence: () =>
    jest.requireActual<typeof import('react')>('react').use(mockPresenceContext),
}));
jest.mock('../../SidebarSelectionProvider', () => ({
  useSidebarSelection: () => mockSelection,
  useSidebarSelectionSnapshot: (select: (state: typeof mockSelectionSnapshot) => unknown) =>
    select(mockSelectionSnapshot),
}));
jest.mock('../SidebarProfileButton', () => ({
  SidebarProfileButton: (props: { disabled?: boolean }) => {
    lastProfileProps = props;
    return null;
  },
}));

describe('SidebarFooter', () => {
  let renderer: ReactTestRenderer;
  const footer = <SidebarFooter covered={false} onDockHeightChange={jest.fn()} />;
  const atDestination = (
    destination?: string,
    presence: SidebarPresence = 'open',
    sourceLoading = false,
  ) => (
    <mockDestinationContext.Provider value={destination}>
      <mockPresenceContext.Provider value={presence}>
        <mockSourceLoadingContext.Provider value={sourceLoading}>
          {footer}
        </mockSourceLoadingContext.Provider>
      </mockPresenceContext.Provider>
    </mockDestinationContext.Provider>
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
    mockAgentsState = { hasNextPage: false, isPending: false, isError: false };
    lastProfileProps = undefined;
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

  it('groups settings with the account, keeps new chat separate and reflects the selected destination', () => {
    mockSelectionSnapshot = { isSelecting: false, isDeleting: false, selectedIds: new Set() };
    act(() => {
      renderer = create(atDestination());
    });

    const capsule = renderer.root.findByType(AvatarTrigger.Capsule);
    const settingsBtn = () =>
      capsule.findByProps({ testID: 'sidebar-settings', accessibilityRole: 'button' });
    expect(capsule.findByType(SidebarProfileButton)).toBeTruthy();
    expect(capsule.findAllByProps({ testID: 'sidebar-new-chat' })).toHaveLength(0);
    expect(capsule.findAllByType(Surface)).toHaveLength(0);
    expect(settingsBtn().props.accessibilityState.selected).toBe(false);
    act(() => settingsBtn().props.onPress());
    expect(mockOpenSettings).toHaveBeenCalledTimes(1);
    expect(mockStartNewConversation).not.toHaveBeenCalled();

    act(() => renderer.update(atDestination('settings')));

    expect(settingsBtn().props.accessibilityState.selected).toBe(true);
    expect(
      renderer.root.findAllByProps({ testID: 'sidebar-cancel-selection' }, { deep: false }),
    ).toHaveLength(0);
  });

  it('protects the account group locally over a photo without covering the space to new chat', () => {
    mockSelectionSnapshot = { isSelecting: false, isDeleting: false, selectedIds: new Set() };
    act(() => {
      renderer = create(<SidebarFooter covered={false} overPhoto onDockHeightChange={jest.fn()} />);
    });
    const capsule = renderer.root.findByType(AvatarTrigger.Capsule);
    const surface = capsule.findByType(Surface);
    expect(surface.props).toMatchObject({ interactive: true, shape: 'pill', tone: 'chrome' });
    expect(surface.findByType(SidebarProfileButton)).toBeTruthy();
    expect(surface.findByProps({ testID: 'sidebar-settings' })).toBeTruthy();
    expect(surface.findAllByProps({ testID: 'sidebar-new-chat' })).toHaveLength(0);
  });

  it('starts a new local conversation from the separately labeled new-chat pill', () => {
    mockSelectionSnapshot = { isSelecting: false, isDeleting: false, selectedIds: new Set() };
    act(() => {
      renderer = create(atDestination());
    });

    const newChat = renderer.root.findByProps({ testID: 'sidebar-new-chat' });
    expect(newChat.parent?.props).toMatchObject({
      interactive: true,
      shape: 'pill',
      tone: 'chrome',
    });
    expect(newChat.findByType(SquarePenIcon)).toBeTruthy();
    expect(newChat.findByType(Text).props.children).toBe('navigation.newChatShort');
    expect(newChat.props.accessibilityLabel).toBe('navigation.newChatShort');
    act(() => newChat.props.onPress());
    expect(mockStartNewConversation).toHaveBeenCalledWith({
      agentId: 'agent-default',
      source: { kind: 'local' },
    });
  });

  it.each(['open', 'persistent'] as const)(
    'loads the new-chat source when %s and retains it across close and reopen',
    (presence) => {
      mockSelectionSnapshot = { isSelecting: false, isDeleting: false, selectedIds: new Set() };
      act(() => {
        renderer = create(atDestination(undefined, 'closed'));
      });

      expect(renderer.root.findAllByType(ConversationSourceBoundary)).toHaveLength(0);
      expect(ConversationSourceBoundary).not.toHaveBeenCalled();
      expect(useAgentSession).not.toHaveBeenCalled();
      expect(useConversationAgents).not.toHaveBeenCalled();
      const newChat = () => renderer.root.findByProps({ testID: 'sidebar-new-chat' });
      expect(newChat().props.disabled).toBe(true);
      expect(newChat().findByType(Text).props.children).toBe('navigation.newChatShort');
      expect(
        StyleSheet.flatten(
          newChat()
            .findByType('GesturePressable' as never)
            .props.style({ pressed: false }),
        ),
      ).toMatchObject({
        opacity: 0.4,
      });

      act(() => renderer.update(atDestination(undefined, presence, true)));
      const boundary = renderer.root.findByType(ConversationSourceBoundary);
      expect(boundary.props.source).toEqual({ kind: 'local' });
      expect(newChat().props.disabled).toBe(true);
      expect(useConversationAgents).not.toHaveBeenCalled();
      expect(useAgentSession).not.toHaveBeenCalled();

      act(() => renderer.update(atDestination(undefined, presence)));
      expect(useConversationAgents).toHaveBeenLastCalledWith(true);
      expect(useAgentSession).toHaveBeenLastCalledWith('session-1');
      expect(newChat().props.disabled).toBe(false);

      act(() => renderer.update(atDestination(undefined, 'closed')));
      expect(renderer.root.findByType(ConversationSourceBoundary)).toBe(boundary);
      expect(useConversationAgents).toHaveBeenLastCalledWith(false);
      expect(useAgentSession).toHaveBeenLastCalledWith(undefined);
      expect(newChat().props.disabled).toBe(true);

      act(() => renderer.update(atDestination(undefined, presence)));
      expect(renderer.root.findByType(ConversationSourceBoundary)).toBe(boundary);
      expect(useConversationAgents).toHaveBeenLastCalledWith(true);
      expect(useAgentSession).toHaveBeenLastCalledWith('session-1');
      expect(newChat().props.disabled).toBe(false);
    },
  );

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
    act(() => renderer.update(<SidebarFooter covered={false} onDockHeightChange={jest.fn()} />));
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

  it('ignores unconfirmed lastAgentId while paginated agents load and disables new-chat on agent error', () => {
    mockSelectionSnapshot = { isSelecting: false, isDeleting: false, selectedIds: new Set() };
    mockLastAgentId = 'agent-deleted';
    mockAgents = [{ id: 'agent-existing' }];
    mockAgentsState = { hasNextPage: true, isPending: false, isError: false };
    act(() => {
      renderer = create(atDestination());
    });

    const newChat = () => renderer.root.findByProps({ testID: 'sidebar-new-chat' });
    act(() => newChat().props.onPress());
    expect(mockStartNewConversation).toHaveBeenCalledWith({
      agentId: 'agent-existing',
      source: { kind: 'local' },
    });

    mockAgents = [];
    mockAgentsState = { hasNextPage: false, isPending: false, isError: true };
    act(() =>
      renderer.update(
        <SidebarFooter accountMenuCovered={false} covered onDockHeightChange={jest.fn()} />,
      ),
    );
    expect(lastProfileProps?.disabled).toBe(false);
    expect(renderer.root.findByProps({ testID: 'sidebar-settings' }).props.disabled).toBe(true);
    expect(newChat().props.disabled).toBe(true);
    act(() => newChat().props.onPress());
    expect(mockRouterPush).not.toHaveBeenCalled();
  });

  it('falls back to a loaded remote agent when remoteTarget agentId is absent from loaded items', () => {
    mockSelectionSnapshot = { isSelecting: false, isDeleting: false, selectedIds: new Set() };
    mockChatSource = {
      source: 'remote',
      remoteTarget: { connectionId: 'pc-1', agentId: 'agent-stale' },
    };
    mockAgents = [{ id: 'agent-remote-active' }];
    act(() => {
      renderer = create(atDestination());
    });

    act(() => renderer.root.findByProps({ testID: 'sidebar-new-chat' }).props.onPress());
    expect(mockStartNewConversation).toHaveBeenCalledWith({
      agentId: 'agent-remote-active',
      source: { kind: 'desktop', connectionId: 'pc-1' },
    });
  });

  it('starts a new team conversation with the resolved team session agent or fallback', () => {
    mockSelectionSnapshot = { isSelecting: false, isDeleting: false, selectedIds: new Set() };
    mockChatSource = {
      source: 'team',
      remoteTarget: { connectionId: undefined, agentId: undefined },
      teamTarget: {
        bindingId: 'binding-1',
        sessionId: JSON.stringify(['team-agent-2', 'session-9']),
      },
    };
    mockAgents = [{ id: 'team-agent-1' }, { id: 'team-agent-2' }];
    act(() => {
      renderer = create(atDestination());
    });

    const boundary = renderer.root.findByType(ConversationSourceBoundary);
    expect(boundary.props.source).toEqual({ kind: 'team', bindingId: 'binding-1' });
    act(() => renderer.root.findByProps({ testID: 'sidebar-new-chat' }).props.onPress());
    expect(mockStartNewConversation).toHaveBeenCalledWith({
      agentId: 'team-agent-2',
      source: { kind: 'team', bindingId: 'binding-1' },
    });

    mockChatSource = {
      source: 'team',
      remoteTarget: { connectionId: undefined, agentId: undefined },
      teamTarget: { bindingId: 'binding-1', agentId: 'deleted-team-agent' },
    };
    act(() => renderer.update(<SidebarFooter covered={false} onDockHeightChange={jest.fn()} />));
    act(() => renderer.root.findByProps({ testID: 'sidebar-new-chat' }).props.onPress());
    expect(mockStartNewConversation).toHaveBeenLastCalledWith({
      agentId: 'team-agent-1',
      source: { kind: 'team', bindingId: 'binding-1' },
    });
  });
});
