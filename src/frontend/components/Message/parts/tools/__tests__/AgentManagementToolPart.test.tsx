import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { AgentManagementToolPart } from '../AgentManagementToolPart';
import type { ToolMessagePart, ToolPartDetailProps } from '../toolPartState';

const mockPush = jest.fn();
const mockChatHref = jest.fn((target: unknown) => ({ mockChatTarget: target }));
const mockUseAgentApiById = jest.fn();

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, params?: { name?: string }) => (params?.name ? `${key}:${params.name}` : key),
  }),
}));

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush }),
}));

jest.mock('@cherrystudio/app-icons/icons/check', () => {
  const { createElement } = jest.requireActual('react');
  return (props: object) => createElement('CheckIcon', props);
});

jest.mock('@cherrystudio/app-icons/icons/chevron-right', () => {
  const { createElement } = jest.requireActual('react');
  return (props: object) => createElement('ChevronRightIcon', props);
});

jest.mock('@test/cherry-ui/button', () => jest.requireActual('@test/cherry-ui').forward('Button'));
jest.mock('@test/cherry-ui/background-press', () =>
  jest.requireActual('@test/cherry-ui').forward('BackgroundPressExclusion'),
);

jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  const Button = Object.assign((props: object) => createElement('Button', props), {
    Label: (props: object) => createElement('ButtonLabel', props),
  });
  return {
    TaskCard: jest.requireActual('@cherrystudio/ui/components').TaskCard,

    Glyph: jest.requireActual('@cherrystudio/ui/components').Glyph,

    Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
    BackgroundPressExclusion: (props: object) => createElement('BackgroundPressExclusion', props),
    Button,
  };
});

jest.mock('@/frontend/appShell/navigation/chat', () => ({
  chatHref: (target: unknown) => mockChatHref(target),
}));

jest.mock('@/frontend/components/Avatar', () => {
  const { createElement } = jest.requireActual('react');
  return {
    AgentAvatar: (props: object) => createElement('AgentAvatar', props),
  };
});

jest.mock('@/frontend/hooks/agent', () => ({
  useAgentApiById: (...args: unknown[]) => mockUseAgentApiById(...args),
}));

jest.mock('../GenericToolPart', () => {
  const { createElement } = jest.requireActual('react');
  return {
    GenericToolPart: (props: object) => createElement('GenericToolPart', props),
  };
});

const AGENT_ID = '00000000-0000-4000-8000-000000000001';
const UPDATED_AT = '2026-09-22T00:00:00.000Z';

function makeAgentOutput(overrides: Record<string, unknown> = {}) {
  return {
    status: 'created',
    agent: {
      id: AGENT_ID,
      name: 'Writer',
      instructions: 'Write clearly.',
      mode: 'standard',
      model: 'openai::gpt-4o',
      modelName: 'GPT-4o',
      toolApprovalMode: 'auto',
      updatedAt: UPDATED_AT,
      ...overrides,
    },
  };
}

function makePart(overrides: Record<string, unknown> = {}): ToolMessagePart {
  return {
    type: 'dynamic-tool',
    toolName: 'agent_create',
    toolCallId: 'call-1',
    state: 'output-available',
    input: { name: 'Writer' },
    output: makeAgentOutput(),
    ...overrides,
  } as ToolMessagePart;
}

describe('AgentManagementToolPart', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
    mockUseAgentApiById.mockReturnValue({ agent: undefined });
  });

  afterEach(() => {
    const mounted = renderer;
    renderer = undefined;
    if (mounted) {
      act(() => mounted.unmount());
    }
  });

  function renderPart(props: Partial<ToolPartDetailProps> = {}) {
    const resolved: ToolPartDetailProps = { part: makePart(), ...props };
    act(() => {
      renderer = create(<AgentManagementToolPart {...resolved} />);
    });
    return renderer!.root;
  }

  it.each([
    ['streaming input', makePart({ output: undefined, state: 'input-streaming' })],
    ['pending input', makePart({ output: undefined, state: 'input-available' })],
    ['malformed output', makePart({ output: { status: 'created', agent: { id: 'bad' } } })],
  ])('falls back to GenericToolPart with detail props for %s', (_label, part) => {
    const root = renderPart({
      messageId: 'msg-1',
      part,
      partId: 'part-1',
      sessionId: 'session-1',
    });

    const fallback = root.findByType('GenericToolPart');
    expect(fallback.props).toEqual({
      messageId: 'msg-1',
      part,
      partId: 'part-1',
      sessionId: 'session-1',
    });
    expect(root.findAllByProps({ testID: 'agent-tool-card' })).toHaveLength(0);
    expect(mockUseAgentApiById).not.toHaveBeenCalled();
  });

  it('shows the mode without putting the saved prompt into the conversation card', () => {
    const root = renderPart({
      part: makePart({
        output: makeAgentOutput({ mode: 'minimal', instructions: 'private-canary' }),
      }),
    });
    const texts = root.findAllByType(Text).map((node) => node.props.children);
    expect(texts).toEqual([
      'Writer',
      'chat.agentTool.created',
      'GPT-4o · agent.mode.minimal.label',
    ]);
  });

  it('renders the created summary card with Edit and Chat actions', () => {
    const root = renderPart({
      part: makePart({
        output: makeAgentOutput({
          instructions: '## Role\nUse **clear** prose with `examples`.',
        }),
      }),
    });

    expect(root.findAllByType('GenericToolPart')).toHaveLength(0);
    const exclusion = root.findByType('BackgroundPressExclusion');
    expect(exclusion.findAllByProps({ testID: 'agent-tool-card' })).not.toHaveLength(0);
    expect(root.findByType('CheckIcon')).toBeDefined();
    expect(root.findByType('AgentAvatar').props).toMatchObject({
      avatar: undefined,
      name: 'Writer',
      size: 36,
      uri: undefined,
    });
    expect(mockUseAgentApiById).toHaveBeenCalledWith(AGENT_ID, { retry: false });

    const texts = root.findAllByType(Text).map((node) => node.props.children);
    expect(texts).toEqual(['Writer', 'chat.agentTool.created', 'GPT-4o']);

    const editButton = root.findByProps({ testID: 'agent-tool-edit-button' });
    const chatButton = root.findByProps({ testID: 'agent-tool-chat-button' });
    expect(editButton.props.variant).toBe('ghost');
    expect(editButton.findByType('ButtonLabel').props.children).toBe('common.edit');
    expect(chatButton.props.variant).toBe('default');
    expect(chatButton.props.accessibilityLabel).toBe('chat.agentTool.chatWithAgent:Writer');
    expect(chatButton.findByType('ButtonLabel').props.children).toBe('chat.agentTool.chat');

    editButton.props.onPress();
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/agents/[agentId]/edit',
      params: { agentId: AGENT_ID },
    });

    chatButton.props.onPress();
    expect(mockChatHref).toHaveBeenCalledWith({ kind: 'draft', agentId: AGENT_ID });
    expect(mockPush).toHaveBeenLastCalledWith({
      mockChatTarget: { kind: 'draft', agentId: AGENT_ID },
    });
  });

  it('renders an updated card without instructions or model using the Edit outline CTA', () => {
    const root = renderPart({
      part: makePart({
        toolName: 'agent_update',
        output: {
          status: 'updated',
          agent: {
            id: AGENT_ID,
            name: 'Draft Agent',
            instructions: '   \n\t  ',
            mode: 'standard',
            model: null,
            modelName: null,
            toolApprovalMode: 'auto',
            updatedAt: UPDATED_AT,
          },
        },
      }),
    });

    const texts = root.findAllByType(Text).map((node) => node.props.children);
    expect(texts).toEqual(['Draft Agent', 'chat.agentTool.updated', 'agent.model.none']);
    expect(root.findAllByProps({ testID: 'agent-tool-chat-button' })).toHaveLength(0);

    const editButton = root.findByProps({ testID: 'agent-tool-edit-button' });
    expect(editButton.props.variant).toBe('secondary');
    expect(editButton.findByType('ButtonLabel').props.children).toBe('agent.edit.title');
    expect(editButton.findByType('ChevronRightIcon')).toBeDefined();

    editButton.props.onPress();
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/agents/[agentId]/edit',
      params: { agentId: AGENT_ID },
    });
  });

  it('falls back to the parsed model id when model is set without a display name', () => {
    const root = renderPart({
      part: makePart({
        output: makeAgentOutput({
          model: 'openai::gpt-4o',
          modelName: '   ',
        }),
      }),
    });

    const texts = root.findAllByType(Text).map((node) => node.props.children);
    expect(texts).toEqual(['Writer', 'chat.agentTool.created', 'gpt-4o']);
    expect(root.findByProps({ testID: 'agent-tool-chat-button' })).toBeDefined();
  });

  it('enriches the 36pt avatar from the live agent query when available', () => {
    mockUseAgentApiById.mockReturnValue({
      agent: {
        avatar: 'builtin:deepseek',
        avatarUri: 'file:///avatars/writer.png',
      },
    });

    const root = renderPart();

    expect(root.findByType('AgentAvatar').props).toEqual({
      avatar: 'builtin:deepseek',
      name: 'Writer',
      size: 36,
      uri: 'file:///avatars/writer.png',
    });
  });
});
