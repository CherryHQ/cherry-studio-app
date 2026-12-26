import { BottomSheet } from '@cherrystudio/ui/components';
import { Pressable } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { NavigationShellContext } from '@/frontend/appShell/navigationShell/state';
import { AgentPickerSheet } from '@/frontend/components/AgentPicker';
import type { Agent } from '@/shared/data/types/agent';

import { MainHeader } from '..';
import { MainHeaderAgentLabel, useMainHeaderAgent } from '../MainHeaderAgentLabel';

const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockSetParams = jest.fn();
const mockScreenSetParams = jest.fn();
const mockStartNewChat = jest.fn();
const mockOpenLocal = jest.fn();
const mockOpenTeam = jest.fn();
const mockCreateHandoff = jest.fn((_value: unknown) => 'blank-composer');
let mockAgent: Agent | undefined;
let mockAgentId: string | undefined;
let mockLastAgentId: string | null = null;
let mockSessionAgentId: string | undefined;
let mockSessionId: string | undefined;
let mockScreenFocused = true;
let mockSidebarPresence: 'persistent' | 'open' | 'closed' = 'closed';
let mockAgentAvatarMounts = 0;
const mockUseIsFocused = jest.fn(() => mockScreenFocused);
const mockUseOptionalSidebarPresence = jest.fn(() => mockSidebarPresence);
let mockChatSource: {
  source: 'local' | 'remote' | 'team';
  openLocal: jest.Mock;
  openTeam: jest.Mock;
} | null = null;
let mockTeamOverlay: {
  agents: {
    id: string;
    name: string;
    groupName?: string;
    source: { kind: 'team'; bindingId: string };
    configuration: 'unknown';
  }[];
  isAgentsLoading?: boolean;
} | null = null;
const mockUseConversationAgents = jest.fn((_enabled?: boolean) => ({
  items: mockAgent ? [mockAgent, { id: 'agent-2', name: 'Cherry' }] : [],
  isLoading: false,
  isError: false,
  refetch: jest.fn(),
}));

jest.mock('expo-router', () => ({
  useIsFocused: () => mockUseIsFocused(),
  useLocalSearchParams: () => ({
    agentId: mockAgentId,
    sessionId: mockSessionId,
  }),
  useNavigation: () => ({ setParams: mockScreenSetParams }),
  useRouter: () => ({ push: mockPush, replace: mockReplace, setParams: mockSetParams }),
}));

jest.mock('@/frontend/appShell/sidebar', () => ({
  useOptionalSidebarPresence: () => mockUseOptionalSidebarPresence(),
}));

jest.mock('@/frontend/components/AgentEditor', () => ({
  AgentEditor: (props: object) => {
    const { createElement } = jest.requireActual('react');
    return createElement('AgentEditor', props);
  },
}));

jest.mock('@/frontend/components/Avatar', () => {
  const { createElement, useEffect } = jest.requireActual('react');
  return {
    AgentAvatar: ({
      accessibilityLabel,
      animated,
      badge,
      cherryState,
      onPress,
      testID,
      variant,
    }: {
      accessibilityLabel?: string;
      animated?: boolean;
      badge?: React.ReactNode;
      cherryState?: string;
      onPress?: () => void;
      testID?: string;
      variant?: string;
    }) => {
      useEffect(() => {
        mockAgentAvatarMounts += 1;
      }, []);
      return createElement(
        'AgentAvatar',
        {
          accessibilityLabel,
          accessibilityRole: onPress ? 'button' : 'image',
          animated,
          cherryState,
          onPress,
          testID,
          variant,
        },
        badge,
      );
    },
  };
});

jest.mock('@/frontend/appShell/navigation/chat', () => ({
  chatHref: (target: { agentId?: string }) => ({
    pathname: '/',
    params: { agentId: target.agentId },
  }),
  chatReturnToHref: jest.requireActual('@/frontend/appShell/navigation/chat/chatRoute')
    .chatReturnToHref,
  teamChatHref: (target: { bindingId: string; agentId?: string }) => ({
    pathname: '/team',
    params: target,
  }),
  chatRouteParams: (target: {
    agentId: string;
    kind: string;
    sessionId?: string;
    composerHandoff?: string;
  }) => ({
    agentId: target.agentId,
    ...(target.composerHandoff ? { composerHandoff: target.composerHandoff } : {}),
    sessionId: target.kind === 'session' ? target.sessionId : undefined,
  }),
  parseChatRoute: (params: { agentId?: string; sessionId?: string }) =>
    params.sessionId
      ? {
          status: 'ready',
          target: { kind: 'session', sessionId: params.sessionId },
        }
      : params.agentId
        ? { status: 'ready', target: { agentId: params.agentId, kind: 'draft' } }
        : { status: 'empty' },
  createChatComposerHandoff: (value: unknown) => mockCreateHandoff(value),
  useOptionalChatSource: () => mockChatSource,
  createNewConversationHref: jest.requireActual(
    '@/frontend/appShell/navigation/chat/conversationRoute',
  ).createNewConversationHref,
  useStartNewChat: () => mockStartNewChat,
}));

jest.mock('@/frontend/appShell/conversation', () => ({
  ConversationSourceBoundary: ({ children }: { children: React.ReactNode }) => children,
  useConversationAgents: (enabled?: boolean) => mockUseConversationAgents(enabled),
}));

jest.mock('@/frontend/data', () => ({
  usePersistCache: () => [mockLastAgentId, jest.fn()] as const,
}));

jest.mock('@/frontend/appShell/conversation/team', () => ({
  TeamCatalogOverlayProvider: ({ children }: { children: React.ReactNode }) => children,
  useOptionalTeamCatalogOverlay: () => mockTeamOverlay,
}));

jest.mock('@/frontend/hooks/agent', () => ({
  useAgentsApi: () => ({ agents: mockAgent ? [mockAgent] : [], isLoading: false }),
  useAgentApiById: (agentId: string | undefined) => ({
    agent: agentId === mockAgent?.id ? mockAgent : undefined,
  }),
  useAgentSession: () => ({
    data: mockSessionAgentId ? { agentId: mockSessionAgentId } : undefined,
  }),
}));

jest.mock('../MainHeaderView', () => ({
  MainHeaderView: ({
    agent,
    onAgentPress,
    onAgentSwitch,
  }: {
    agent?: Agent;
    onAgentPress?: () => void;
    onAgentSwitch?: () => void;
  }) => {
    const { MainHeaderAgentLabel } = jest.requireActual('../MainHeaderAgentLabel');
    const { Pressable } = jest.requireActual('react-native');
    return agent ? (
      <>
        <MainHeaderAgentLabel agent={agent} onPress={onAgentPress} />
        {onAgentSwitch ? (
          <Pressable testID="main-header-agent-switch" onPress={onAgentSwitch} />
        ) : null}
      </>
    ) : null;
  },
}));

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

jest.mock('react-native-reanimated', () => jest.requireActual('react-native-reanimated/mock'));

jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  const Button = Object.assign((props: object) => createElement('Button', props), {
    Label: ({ children }: { children: React.ReactNode }) => children,
  });
  return {
    AvatarNamePill: Object.assign((props: object) => createElement('AvatarNamePill', props), {
      Stack: ({ avatar, children }: { avatar: React.ReactNode; children?: React.ReactNode }) =>
        createElement('AvatarNamePillStack', {}, avatar, children),
    }),
    Glyph: jest.requireActual('@cherrystudio/ui/components').Glyph,

    Toolbar: jest.requireActual('@cherrystudio/ui/components').Toolbar,

    IdentityChoice: jest.requireActual('@cherrystudio/ui/components').IdentityChoice,

    Picker: jest.requireActual('@cherrystudio/ui/components').Picker,

    Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
    BottomSheet: ({
      open,
      children,
      footer,
    }: {
      open: boolean;
      children: React.ReactNode;
      footer: React.ReactNode;
    }) =>
      open ? (
        <>
          {children}
          {footer}
        </>
      ) : null,
    Button,
    ContentState: {
      Loading: () => null,
      Error: () => null,
      Empty: (props: object) => createElement('ContentStateEmpty', props),
    },
    SearchField: (props: object) => createElement('SearchField', props),
    TactilePressable: jest.requireActual('react-native').Pressable,
  };
});

function Harness() {
  const { agent } = useMainHeaderAgent();

  return agent ? <MainHeaderAgentLabel agent={agent} /> : null;
}

function NewSessionHarness() {
  const { openNewSession } = useMainHeaderAgent();

  return <Pressable onPress={openNewSession} testID="new-session-button" />;
}

function makeAgent(): Agent {
  return { id: 'agent-1', name: 'Peanut' } as Agent;
}

describe('MainHeaderAgentLabel', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
    mockAgent = makeAgent();
    mockAgentId = 'agent-1';
    mockLastAgentId = null;
    mockSessionAgentId = 'agent-1';
    mockSessionId = 'session-1';
    mockScreenFocused = true;
    mockSidebarPresence = 'closed';
    mockChatSource = null;
    mockTeamOverlay = null;
  });

  afterEach(async () => {
    await act(async () => renderer?.unmount());
    renderer = undefined;
  });

  it('uses the route Agent mirror and name pill before a Session exists', async () => {
    mockAgentId = 'agent-1';
    mockSessionAgentId = undefined;
    mockSessionId = undefined;

    await act(async () => {
      renderer = create(<Harness />);
    });

    const label = renderer?.root.findByProps({
      testID: 'current-agent-label',
      accessibilityRole: 'image',
    });
    expect(label?.props.accessibilityLabel).toBe('Peanut');
    expect(label?.props.accessibilityRole).toBe('image');
    expect(label?.props.variant).toBe('mirror');
    expect(label?.props.onPress).toBeUndefined();
    expect(label?.children).toEqual([]);

    const pill = renderer?.root.findByProps({ testID: 'current-agent-name-pill' });
    expect(pill?.props.name).toBe('Peanut');
    expect(pill?.props.accessibilityLabel).toBe('Peanut');
    expect(pill?.props.onPress).toBeUndefined();
  });

  it('edits the current Agent directly from its name', async () => {
    await act(async () => {
      renderer = create(<MainHeader blurTarget={{ current: null }} />);
    });
    await act(async () =>
      renderer!.root.findByProps({ testID: 'current-agent-label' }).props.onPress(),
    );
    expect(renderer!.root.findByType('AgentEditor').props).toMatchObject({
      agentId: 'agent-1',
      presentation: 'sheet',
    });
    expect(renderer!.root.findAllByProps({ accessibilityRole: 'radio' })).toHaveLength(0);
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('preserves the current session for sign-in from the Agent editor', async () => {
    mockSessionId = 'session / 1';
    await act(async () => {
      renderer = create(<MainHeader blurTarget={{ current: null }} />);
    });
    await act(async () =>
      renderer!.root.findByProps({ testID: 'current-agent-label' }).props.onPress(),
    );
    expect(renderer!.root.findByType('AgentEditor').props.loginReturnTo).toBe(
      '/?sessionId=session%20%2F%201',
    );
  });

  it.each([
    ['agent-1', 'Peanut'],
    ['agent-2', 'Cherry'],
  ])('selects %s through the separate switch button in wide-rail mode', async (agentId, name) => {
    await act(async () => {
      renderer = create(
        <NavigationShellContext value={{ shellMode: 'wide-rail' } as never}>
          <MainHeader blurTarget={{ current: null }} />
        </NavigationShellContext>,
      );
    });
    await act(async () =>
      renderer!.root.findByProps({ testID: 'main-header-agent-switch' }).props.onPress(),
    );
    await act(async () =>
      renderer!.root
        .findByProps({ accessibilityRole: 'radio', accessibilityLabel: name })
        .props.onPress(),
    );
    if (agentId === 'agent-1') expect(mockSetParams).not.toHaveBeenCalled();
    else expect(mockSetParams).toHaveBeenCalledWith({ agentId, sessionId: undefined });
    expect(renderer!.root.findAllByProps({ accessibilityRole: 'radio' })).toHaveLength(0);
  });

  it('starts reading the picker catalog only on open and keeps the sheet through deferred create', async () => {
    await act(async () => {
      renderer = create(
        <NavigationShellContext value={{ shellMode: 'wide-rail' } as never}>
          <MainHeader blurTarget={{ current: null }} />
        </NavigationShellContext>,
      );
    });
    const root = renderer!.root;
    expect(root.findAllByType(AgentPickerSheet)).toHaveLength(0);
    expect(mockUseConversationAgents).not.toHaveBeenCalled();

    await act(async () => root.findByProps({ testID: 'main-header-agent-switch' }).props.onPress());
    expect(mockUseConversationAgents).toHaveBeenLastCalledWith(true);
    await act(async () => root.findByType('Button').props.onPress());
    expect(root.findByType(AgentPickerSheet).props.open).toBe(false);
    expect(mockUseConversationAgents).toHaveBeenLastCalledWith(false);
    expect(mockPush).not.toHaveBeenCalled();

    await act(async () => root.findByType(BottomSheet).props.onClosed());
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/agents/new',
      params: { startChat: 'true' },
    });
    expect(root.findAllByType(AgentPickerSheet)).toHaveLength(0);
  });

  it('omits the agent switch trigger outside wide-rail mode', async () => {
    await act(async () => {
      renderer = create(
        <NavigationShellContext value={{ shellMode: 'compact-dock' } as never}>
          <MainHeader blurTarget={{ current: null }} />
        </NavigationShellContext>,
      );
    });
    const switchNodes = renderer!.root.findAllByProps({ testID: 'main-header-agent-switch' });
    expect(switchNodes).toHaveLength(0);
    expect(mockUseConversationAgents).not.toHaveBeenCalled();
  });

  it('falls back to cached last_agent_id while route params are still empty on cold start', async () => {
    mockAgentId = undefined;
    mockSessionId = undefined;
    mockSessionAgentId = undefined;
    mockLastAgentId = 'agent-1';

    await act(async () => {
      renderer = create(<Harness />);
    });

    const label = renderer?.root.findByProps({ testID: 'current-agent-label' });
    expect(label?.props.accessibilityLabel).toBe('Peanut');
  });

  it('shows CloudMark and accessible suffix on MainHeaderAgentLabel when isCloud is true', async () => {
    await act(async () => {
      renderer = create(<MainHeaderAgentLabel agent={{ name: 'Peanut', isCloud: true }} />);
    });
    const label = renderer!.root.findByProps({ testID: 'current-agent-label' });
    expect(label.props.accessibilityLabel).toBe('Peanut, teamAgent.cloudExecution');
    expect(
      renderer!.root.findAllByProps({ testID: 'cloud-execution-mark' }, { deep: false }),
    ).toHaveLength(1);
  });

  it('pauses MainHeaderAgentLabel mirror animation when idle, unfocused, or covered by the drawer', async () => {
    mockScreenFocused = true;
    mockSidebarPresence = 'closed';

    await act(async () => {
      renderer = create(<MainHeaderAgentLabel agent={{ name: 'Peanut' }} />);
    });
    expect(renderer!.root.findByProps({ testID: 'current-agent-label' }).props.animated).toBe(
      false,
    );

    await act(async () => {
      renderer!.update(
        <MainHeaderAgentLabel agent={{ name: 'Peanut' }} agentActivity="thinking" />,
      );
    });
    expect(renderer!.root.findByProps({ testID: 'current-agent-label' }).props.animated).toBe(true);

    mockSidebarPresence = 'open';
    await act(async () => {
      renderer!.update(
        <MainHeaderAgentLabel agent={{ name: 'Peanut' }} agentActivity="thinking" />,
      );
    });
    expect(renderer!.root.findByProps({ testID: 'current-agent-label' }).props.animated).toBe(
      false,
    );

    mockSidebarPresence = 'persistent';
    await act(async () => {
      renderer!.update(
        <MainHeaderAgentLabel agent={{ name: 'Peanut' }} agentActivity="thinking" />,
      );
    });
    expect(renderer!.root.findByProps({ testID: 'current-agent-label' }).props.animated).toBe(true);

    mockSidebarPresence = 'closed';
    mockScreenFocused = false;
    await act(async () => {
      renderer!.update(
        <MainHeaderAgentLabel agent={{ name: 'Peanut' }} agentActivity="thinking" />,
      );
    });
    expect(renderer!.root.findByProps({ testID: 'current-agent-label' }).props.animated).toBe(
      false,
    );

    mockScreenFocused = true;
    await act(async () => {
      renderer!.update(
        <MainHeaderAgentLabel agent={{ name: 'Peanut' }} agentActivity="thinking" />,
      );
    });
    expect(renderer!.root.findByProps({ testID: 'current-agent-label' }).props.animated).toBe(true);
  });

  it('keeps AgentAvatar mounted across idle and active transitions without idle focus subscriptions', async () => {
    mockScreenFocused = true;
    mockSidebarPresence = 'closed';
    mockAgentAvatarMounts = 0;
    mockUseIsFocused.mockClear();
    mockUseOptionalSidebarPresence.mockClear();

    await act(async () => {
      renderer = create(<MainHeaderAgentLabel agent={{ name: 'Peanut' }} agentActivity="idle" />);
    });
    expect(mockAgentAvatarMounts).toBe(1);
    expect(mockUseIsFocused).not.toHaveBeenCalled();
    expect(mockUseOptionalSidebarPresence).not.toHaveBeenCalled();
    expect(renderer!.root.findByProps({ testID: 'current-agent-label' }).props.animated).toBe(
      false,
    );

    await act(async () => {
      renderer!.update(
        <MainHeaderAgentLabel agent={{ name: 'Peanut' }} agentActivity="thinking" />,
      );
    });
    expect(mockAgentAvatarMounts).toBe(1);
    expect(mockUseIsFocused).toHaveBeenCalled();
    expect(mockUseOptionalSidebarPresence).toHaveBeenCalled();
    expect(renderer!.root.findByProps({ testID: 'current-agent-label' }).props.animated).toBe(true);

    await act(async () => {
      renderer!.update(<MainHeaderAgentLabel agent={{ name: 'Peanut' }} agentActivity="idle" />);
    });
    expect(mockAgentAvatarMounts).toBe(1);
    expect(renderer!.root.findByProps({ testID: 'current-agent-label' }).props.animated).toBe(
      false,
    );
  });

  it('merges team agents with search, hides edit actions on cloud rows, distinguishes matching IDs by source, and switches to team chat', async () => {
    mockChatSource = { source: 'local', openLocal: mockOpenLocal, openTeam: mockOpenTeam };
    mockTeamOverlay = {
      agents: [
        {
          id: 'agent-1',
          name: 'Cloud Twin',
          groupName: 'Research',
          source: { kind: 'team', bindingId: 'binding-1' },
          configuration: 'unknown',
        },
      ],
    };

    await act(async () => {
      renderer = create(
        <NavigationShellContext value={{ shellMode: 'wide-rail' } as never}>
          <MainHeader blurTarget={{ current: null }} />
        </NavigationShellContext>,
      );
    });
    await act(async () =>
      renderer!.root.findByProps({ testID: 'main-header-agent-switch' }).props.onPress(),
    );

    const searchField = renderer!.root.findByProps({ testID: 'main-header-agent-picker-search' });
    expect(searchField).toBeDefined();

    const options = renderer!.root.findAllByProps({ accessibilityRole: 'radio' }, { deep: false });
    const localOption = options.find((node) => node.props.accessibilityLabel === 'Peanut');
    const cloudOption = options.find(
      (node) => node.props.accessibilityLabel === 'Cloud Twin, teamAgent.cloudExecution',
    );
    expect(localOption?.props.accessibilityState.checked).toBe(true);
    expect(cloudOption?.props.accessibilityState.checked).toBe(false);
    expect(
      renderer!.root.findAllByProps({ accessibilityLabel: 'common.edit: Peanut' }, { deep: false }),
    ).toHaveLength(1);
    expect(
      renderer!.root.findAllByProps(
        { accessibilityLabel: 'common.edit: Cloud Twin' },
        { deep: false },
      ),
    ).toHaveLength(0);
    expect(
      renderer!.root.findAllByProps({ testID: 'cloud-execution-mark' }, { deep: false }),
    ).toHaveLength(1);

    await act(async () => searchField.props.onChangeText('no-match'));
    expect(renderer!.root.findByType('ContentStateEmpty').props.title).toBe('agent.list.noResults');

    await act(async () => searchField.props.onChangeText('Research'));
    const filteredOptions = renderer!.root.findAllByProps(
      { accessibilityRole: 'radio' },
      { deep: false },
    );
    expect(filteredOptions).toHaveLength(1);
    await act(async () => filteredOptions[0].props.onPress());

    expect(mockOpenTeam).toHaveBeenCalledWith({ bindingId: 'binding-1', agentId: 'agent-1' });
  });

  it('selects from a remote catalog without local edit/create actions or a false missing-model label', async () => {
    const onSelect = jest.fn();
    const onClose = jest.fn();
    const fetchNextPage = jest.fn();
    const catalog = {
      items: [
        { id: 'remote', ref: 'remote-ref', name: 'Remote', emoji: '🤖', configuration: 'unknown' },
      ],
      hasNextPage: true,
      fetchNextPage,
    } as unknown as React.ComponentProps<typeof AgentPickerSheet>['catalog'];
    await act(async () => {
      renderer = create(
        <AgentPickerSheet
          catalog={catalog}
          currentAgentId="remote"
          open
          onClose={onClose}
          onSelect={onSelect}
        />,
      );
    });
    const option = renderer!.root.findByProps({ accessibilityRole: 'radio' });
    expect(option.props.accessibilityState.checked).toBe(true);
    expect(
      renderer!.root.findAllByProps({ accessibilityLabel: 'common.edit: Remote' }),
    ).toHaveLength(0);
    expect(JSON.stringify(renderer!.toJSON())).not.toContain('agent.model.none');
    // Only the pagination button exists; remote management is not invented.
    await act(async () => renderer!.root.findByType('Button').props.onPress());
    expect(fetchNextPage).toHaveBeenCalledTimes(1);
    await act(async () => option.props.onPress());
    expect(onSelect).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mockSetParams).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('waits for the Session entity to resolve its Agent', async () => {
    mockSessionAgentId = undefined;

    await act(async () => {
      renderer = create(<Harness />);
    });

    expect(renderer?.root.findAllByProps({ testID: 'current-agent-label' })).toHaveLength(0);
  });

  it.each(['session-1', undefined])(
    'starts a blank composer from %s with the current Agent',
    async (sessionId) => {
      mockSessionId = sessionId;
      await act(async () => {
        renderer = create(<NewSessionHarness />);
      });

      const button = renderer?.root.findByProps({ testID: 'new-session-button' });
      await act(async () => button?.props.onPress());

      expect(mockCreateHandoff).toHaveBeenCalledWith({ attachments: [], draft: '' });
      expect(mockSetParams).not.toHaveBeenCalled();
      expect(mockScreenSetParams).toHaveBeenCalledWith(
        expect.objectContaining({
          agentId: 'agent-1',
          composerHandoff: 'blank-composer',
          draftId: expect.any(String),
          sessionId: undefined,
          sshDraftId: undefined,
        }),
      );
    },
  );

  it('falls back to another available Agent when the Session Agent was deleted', async () => {
    mockAgent = undefined;

    await act(async () => {
      renderer = create(<NewSessionHarness />);
    });

    const button = renderer?.root.findByProps({ testID: 'new-session-button' });
    await act(async () => button?.props.onPress());

    expect(mockSetParams).not.toHaveBeenCalled();
    expect(mockScreenSetParams).not.toHaveBeenCalled();
    expect(mockStartNewChat).toHaveBeenCalledTimes(1);
  });
});
