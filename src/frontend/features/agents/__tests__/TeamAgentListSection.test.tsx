import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { TeamAgent, TeamAgentModule, TeamDirectoryState } from '@/shared/contracts/teamAgent';

import { TeamAgentListSection } from '../TeamAgentListSection';

let mockTeamState: TeamDirectoryState;
let capturedListProps: { data?: readonly TeamAgent[]; extraData?: unknown } = {};

jest.mock('@legendapp/list/react-native', () => ({
  LegendList: (props: { data?: readonly TeamAgent[]; extraData?: unknown }) => {
    capturedListProps = { data: props.data, extraData: props.extraData };
    return null;
  },
}));

jest.mock('@cherrystudio/app-icons/icons/info', () => () => null);
jest.mock('@cherrystudio/ui/components', () => ({
  IdentityList: jest.requireActual('@cherrystudio/ui/components').IdentityList,
  ContentState: { Loading: () => null, Error: () => null, Empty: () => null },
}));
jest.mock('@cherrystudio/ui/utils', () => ({
  cn: (...values: unknown[]) => values.filter(Boolean).join(' '),
}));
jest.mock('@/frontend/components/Avatar', () => ({ AgentAvatar: () => null }));
jest.mock('@/frontend/components/CloudMark', () => ({ CloudMark: () => null }));
jest.mock('react-i18next', () => {
  const translation = { t: (key: string) => key };
  return { useTranslation: () => translation };
});
jest.mock('@/frontend/appShell/conversation/team', () => ({
  TeamAgentDetailSheet: () => null,
  TeamCatalogErrorNotice: () => null,
  useTeamAgentState: () => ({
    state: mockTeamState,
    module: { refresh: async () => {} } as unknown as TeamAgentModule,
  }),
}));

describe('TeamAgentListSection', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    capturedListProps = {};
    mockTeamState = {
      context: { bindingId: 'enterprise', key: 'ctx-1' },
      phase: 'ready',
      agents: [
        { id: 'a1', name: 'Agent 1', canCreateSession: true },
        { id: 'a2', name: 'Agent 2', canCreateSession: true },
      ],
    };
  });

  afterEach(async () => {
    await act(async () => renderer?.unmount());
    renderer = undefined;
  });

  it('keeps LegendList extraData reference stable when a portrait updates without changing lastId', async () => {
    const onSelectAgent = jest.fn();
    const renderList = () => (
      <TeamAgentListSection
        bottomInset={0}
        isFiltering={false}
        onSelectAgent={onSelectAgent}
        query=""
      />
    );

    await act(async () => {
      renderer = create(renderList());
    });
    const firstExtraData = capturedListProps.extraData;
    expect(firstExtraData).toBeDefined();

    mockTeamState = {
      ...mockTeamState,
      agents: [
        {
          id: 'a1',
          name: 'Agent 1',
          canCreateSession: true,
          avatarUri: 'data:image/png;base64,abc',
        },
        mockTeamState.agents[1],
      ],
    };

    await act(async () => {
      renderer!.update(renderList());
    });
    expect(capturedListProps.data?.[0]?.avatarUri).toBe('data:image/png;base64,abc');
    expect(capturedListProps.extraData).toBe(firstExtraData);
  });
});
