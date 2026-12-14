import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { TeamAgent, TeamAgentDetail, TeamAgentModule } from '@/shared/contracts/teamAgent';

import { TeamAgentDetailSheet } from '../TeamAgentDetailSheet';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('@/frontend/components/Avatar', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  return {
    AgentAvatar: (props: Record<string, unknown>) => createElement('AgentAvatar', props),
  };
});

jest.mock('@/frontend/components/CloudMark', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  return {
    CloudMark: (props: Record<string, unknown>) => createElement('CloudMark', props),
  };
});

jest.mock('@cherrystudio/ui/utils', () => ({
  cn: (...values: unknown[]) => values.filter(Boolean).join(' '),
}));

jest.mock('../../../../../../packages/ui/src/components/chip', () => ({
  get Chip() {
    return jest.requireMock('@cherrystudio/ui/components').Chip;
  },
}));

jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  const BottomSheet = ({ children, ...props }: Record<string, unknown>) =>
    createElement('BottomSheet', props, children as ReactNode);
  const ChipLabel = ({ children, ...props }: Record<string, unknown>) =>
    createElement('ChipLabel', props, children as ReactNode);
  const ChipTag = ({ children, ...props }: Record<string, unknown>) =>
    createElement('ChipTag', props, children as ReactNode);
  const Section = Object.assign(
    ({ children, ...props }: Record<string, unknown>) =>
      createElement('Section', props, children as ReactNode),
    {
      Item: ({ description, trailing, ...props }: Record<string, unknown>) =>
        createElement('SectionItem', { ...props, description }, trailing as ReactNode),
    },
  );
  return {
    Profile: jest.requireActual('@cherrystudio/ui/components').Profile,

    Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
    BottomSheet,
    Chip: { Tag: ChipTag, Label: ChipLabel },
    ContentState: {
      Loading: (props: Record<string, unknown>) =>
        createElement('ContentLoading', { ...props, testID: 'detail-loading' }),
      Empty: (props: Record<string, unknown>) =>
        createElement('ContentEmpty', { ...props, testID: 'detail-empty' }),
      Error: (props: Record<string, unknown>) =>
        createElement('ContentError', { ...props, testID: 'detail-error' }),
    },
    Section,
  };
});

function createAgent(overrides: Partial<TeamAgent> = {}): TeamAgent {
  return {
    id: 'agent-1',
    name: 'Cloud Analyst',
    description: 'Handles enterprise data analysis',
    groupName: 'Data Team',
    canCreateSession: true,
    status: 'ready',
    ...overrides,
  };
}

function createModule(
  overrides: {
    readDetail?: TeamAgentModule['readDetail'];
    readPortrait?: TeamAgentModule['readPortrait'];
  } = {},
): TeamAgentModule {
  return {
    readDetail: overrides.readDetail ?? jest.fn(async () => ({ model: '', skills: [], mcp: [] })),
    readPortrait: overrides.readPortrait ?? jest.fn(async () => undefined),
  } as unknown as TeamAgentModule;
}

describe('TeamAgentDetailSheet', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(async () => {
    await act(async () => renderer?.unmount());
    renderer = undefined;
  });

  it('uses an overlay content sheet, 96pt avatar, and spinner-only loading', async () => {
    const pendingDetail = new Promise<TeamAgentDetail>(() => {});
    const readDetail = jest.fn(() => pendingDetail);
    const readPortrait = jest.fn(async () => 'data:image/png;base64,PORTRAIT');
    const module = createModule({ readDetail, readPortrait });
    const agent = createAgent({ portraitKey: '7', status: 'preparing', canCreateSession: false });

    await act(async () => {
      renderer = create(<TeamAgentDetailSheet agent={agent} module={module} onClose={jest.fn()} />);
    });

    const sheet = renderer!.root.findByType('BottomSheet' as never);
    expect(sheet.props.presentation).toBe('overlay');
    expect(sheet.props.size).toBe('content');
    expect(sheet.props.title).toBe('teamAgent.details');

    const avatar = renderer!.root.findByType('AgentAvatar' as never);
    expect(avatar.props.size).toBe(96);
    expect(avatar.props.name).toBe('Cloud Analyst');
    expect(avatar.props.uri).toBe('data:image/png;base64,PORTRAIT');

    const chipLabel = renderer!.root.findByType('ChipLabel' as never);
    expect(chipLabel.props.children).toBe('teamAgent.statusPreparing');

    const loading = renderer!.root.findByProps({ testID: 'detail-loading' });
    expect(loading.props.title).toBeUndefined();
    expect(loading.props.accessibilityLabel).toBe('remoteAgent.loading');
  });

  it('prefers existing agent.avatarUri and hides duplicate group name or ready status', async () => {
    const readDetail = jest.fn(async () => ({
      model: 'claude-sonnet-4',
      skills: [
        { name: 'SQL Query', description: 'Run read-only queries', disabled: false },
        { name: 'Admin Audit', description: '   ', disabled: true },
      ],
      mcp: [
        { name: 'postgres', enabled: true },
        { name: 'jira', enabled: false },
      ],
    }));
    const readPortrait = jest.fn(async () => 'data:image/png;base64,UNUSED');
    const module = createModule({ readDetail, readPortrait });
    const agent = createAgent({
      avatarUri: 'data:image/webp;base64,CACHED',
      groupName: 'Cloud Analyst',
      portraitKey: '3',
    });

    await act(async () => {
      renderer = create(<TeamAgentDetailSheet agent={agent} module={module} onClose={jest.fn()} />);
    });

    expect(readPortrait).not.toHaveBeenCalled();
    expect(renderer!.root.findByType('AgentAvatar' as never).props.uri).toBe(
      'data:image/webp;base64,CACHED',
    );
    expect(renderer!.root.findAllByType('ChipTag' as never)).toHaveLength(0);

    const texts = renderer!.root
      .findAll((node) => (node.type as string) === 'Text')
      .map((node) => node.props.children);
    expect(texts.filter((value) => value === 'Cloud Analyst')).toHaveLength(1);
    expect(texts).toContain('teamAgent.memoryNotice');

    const sections = renderer!.root.findAllByType('Section' as never);
    expect(sections).toHaveLength(3);
    expect(sections[1].props.title).toBe('skills.title');
    expect(sections[2].props.title).toBe('MCP');

    const items = renderer!.root.findAllByType('SectionItem' as never);
    expect(items.map((item) => item.props.label)).toEqual([
      'agent.form.model',
      'SQL Query',
      'Admin Audit',
      'postgres',
      'jira',
    ]);
    expect(items[1].props.description).toBe('Run read-only queries');
    expect(items[2].props.description).toBeUndefined();
  });

  it('renders empty state when model, skills, and mcp are all absent', async () => {
    const module = createModule({
      readDetail: jest.fn(async () => ({ model: '', skills: [], mcp: [] })),
    });

    await act(async () => {
      renderer = create(
        <TeamAgentDetailSheet agent={createAgent()} module={module} onClose={jest.fn()} />,
      );
    });

    expect(renderer!.root.findByProps({ testID: 'detail-empty' }).props.title).toBe(
      'teamAgent.noDetails',
    );
  });

  it('renders error state and retries detail loading on primary action press', async () => {
    const readDetail = jest
      .fn<Promise<TeamAgentDetail>, [string, AbortSignal]>()
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce({ model: 'gpt-4.1', skills: [], mcp: [] });
    const module = createModule({ readDetail });

    await act(async () => {
      renderer = create(
        <TeamAgentDetailSheet agent={createAgent()} module={module} onClose={jest.fn()} />,
      );
    });

    const errorNode = renderer!.root.findByProps({ testID: 'detail-error' });
    expect(errorNode.props.title).toBe('teamAgent.unavailable');
    expect(readDetail).toHaveBeenCalledTimes(1);

    await act(async () => {
      errorNode.props.primaryAction.onPress();
    });

    expect(readDetail).toHaveBeenCalledTimes(2);
    expect(renderer!.root.findAllByProps({ testID: 'detail-error' })).toHaveLength(0);
    expect(renderer!.root.findByType('SectionItem' as never).props.label).toBe('agent.form.model');
  });
});
