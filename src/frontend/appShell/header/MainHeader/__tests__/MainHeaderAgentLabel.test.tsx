import { BottomSheet } from '@cherrystudio/ui/components';
import { Pressable } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { NavigationShellContext } from '@/frontend/appShell/navigationShell/state';
import { AgentPickerSheet } from '@/frontend/components/AgentPicker';
import type { Agent } from '@/shared/data/types/agent';

import { MainHeader } from '../MainHeader';
import { MainHeaderAgentLabel, useMainHeaderAgent } from '../MainHeaderAgentLabel';

const mockPush = jest.fn();
const mockSetParams = jest.fn();
const mockStartNewChat = jest.fn();
const mockCreateHandoff = jest.fn((_value: unknown) => 'blank-composer');
let mockAgent: Agent | undefined;
let mockAgentId: string | undefined;
let mockLastAgentId: string | null = null;
let mockSessionAgentId: string | undefined;
let mockSessionId: string | undefined;
const mockUseConversationAgents = jest.fn((_enabled?: boolean) => ({
  items: mockAgent ? [mockAgent, { id: 'agent-2', name: 'Cherry' }] : [],
  isLoading: false,
}));

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({
    agentId: mockAgentId,
    sessionId: mockSessionId,
  }),
  useRouter: () => ({ push: mockPush, setParams: mockSetParams }),
}));

jest.mock('@/frontend/components/AgentEditor', () => ({
  AgentEditor: (props: object) => {
    const { createElement } = jest.requireActual('react');
    return createElement('AgentEditor', props);
  },
}));

jest.mock('@/frontend/components/Avatar', () => ({
  AgentAvatar: () => null,
}));

jest.mock('@/frontend/appShell/navigation/chat', () => ({
  chatReturnToHref: jest.requireActual('@/frontend/appShell/navigation/chat/chatRoute')
    .chatReturnToHref,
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
  useStartNewChat: () => mockStartNewChat,
}));

jest.mock('@/frontend/appShell/conversation', () => ({
  ConversationSourceBoundary: ({ children }: { children: React.ReactNode }) => children,
  useConversationAgents: (enabled?: boolean) => mockUseConversationAgents(enabled),
}));

jest.mock('@/frontend/data', () => ({
  usePersistCache: () => [mockLastAgentId, jest.fn()] as const,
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

jest.mock('../MainHeaderView/MainHeaderView', () => ({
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

jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  const Button = Object.assign((props: object) => createElement('Button', props), {
    Label: ({ children }: { children: React.ReactNode }) => children,
  });
  return {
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
    ContentState: { Loading: () => null, Error: () => null, Empty: () => null },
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
  });

  afterEach(async () => {
    await act(async () => renderer?.unmount());
    renderer = undefined;
  });

  it('uses the route Agent before a Session exists', async () => {
    mockAgentId = 'agent-1';
    mockSessionAgentId = undefined;
    mockSessionId = undefined;

    await act(async () => {
      renderer = create(<Harness />);
    });

    const label = renderer?.root.findByProps({ testID: 'current-agent-label' });
    expect(label?.props.accessibilityLabel).toBe('Peanut');
    expect(label?.props.accessibilityRole).toBe('text');
    expect(label?.props.onPress).toBeUndefined();
  });

  it('opens the Agent picker on narrow mobile layouts and edits via full-screen route after closing', async () => {
    await act(async () => {
      renderer = create(
        <NavigationShellContext value={{ shellMode: 'compact-dock' } as never}>
          <MainHeader blurTarget={{ current: null }} />
        </NavigationShellContext>,
      );
    });
    const root = renderer!.root;
    await act(async () => root.findByProps({ testID: 'current-agent-label' }).props.onPress());

    expect(root.findByType(AgentPickerSheet).props.open).toBe(true);
    expect(root.findAllByType('AgentEditor')).toHaveLength(0);

    // 1-tap switching to another agent updates chat route params.
    await act(async () =>
      root
        .findByProps({ accessibilityRole: 'radio', accessibilityLabel: 'Cherry' })
        .props.onPress(),
    );
    expect(mockSetParams).toHaveBeenCalledWith({ agentId: 'agent-2', sessionId: undefined });
    expect(root.findByType(AgentPickerSheet).props.open).toBe(false);

    // Reopen and tap edit on the current agent: closes sheet before pushing full-screen edit route.
    await act(async () => root.findByType(BottomSheet).props.onClosed());
    await act(async () => root.findByProps({ testID: 'current-agent-label' }).props.onPress());
    await act(async () =>
      root.findByProps({ accessibilityLabel: 'common.edit: Peanut' }).props.onPress(),
    );
    expect(root.findByType(AgentPickerSheet).props.open).toBe(false);
    expect(mockPush).not.toHaveBeenCalled();

    await act(async () => root.findByType(BottomSheet).props.onClosed());
    expect(mockPush).toHaveBeenCalledWith({
      params: { agentId: 'agent-1' },
      pathname: '/agents/[agentId]/edit',
    });
    expect(root.findAllByType('AgentEditor')).toHaveLength(0);
  });

  it('edits the current Agent directly from its name in wide-rail mode', async () => {
    await act(async () => {
      renderer = create(
        <NavigationShellContext value={{ shellMode: 'wide-rail' } as never}>
          <MainHeader blurTarget={{ current: null }} />
        </NavigationShellContext>,
      );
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

  it('preserves the current session for sign-in from the Agent editor in wide-rail mode', async () => {
    mockSessionId = 'session / 1';
    await act(async () => {
      renderer = create(
        <NavigationShellContext value={{ shellMode: 'wide-rail' } as never}>
          <MainHeader blurTarget={{ current: null }} />
        </NavigationShellContext>,
      );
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
      expect(mockSetParams).toHaveBeenCalledWith({
        agentId: 'agent-1',
        composerHandoff: 'blank-composer',
        sessionId: undefined,
      });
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
    expect(mockStartNewChat).toHaveBeenCalledTimes(1);
  });
});
