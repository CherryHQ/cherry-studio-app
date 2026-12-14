import { View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { AccountState } from '@/shared/contracts/account';
import type { TeamDirectoryState } from '@/shared/contracts/teamAgent';

import { useTeamAgentState } from '../useTeamAgentState';

let mockAccountState: AccountState;
const accountListeners = new Set<() => void>();
const mockAccount = {
  getState: () => mockAccountState,
  subscribe: (listener: () => void) => {
    accountListeners.add(listener);
    return () => accountListeners.delete(listener);
  },
};

let mockTeamState: TeamDirectoryState;
const teamListeners = new Set<() => void>();
let accessedTeamKeys: string[] = [];
let mockTeamActiveListeners = 0;

const teamTarget = {
  getState: () => mockTeamState,
  subscribe: (listener: () => void) => {
    mockTeamActiveListeners++;
    teamListeners.add(listener);
    return () => {
      mockTeamActiveListeners--;
      teamListeners.delete(listener);
    };
  },
};

const mockTeamProxy = new Proxy(teamTarget, {
  get(target, prop) {
    accessedTeamKeys.push(String(prop));
    return Reflect.get(target, prop);
  },
});

jest.mock('@/frontend/data', () => ({
  useBackendModule: (key: 'account' | 'teamAgent') =>
    key === 'account' ? mockAccount : mockTeamProxy,
}));

function setAccount(next: Partial<AccountState>) {
  mockAccountState = { ...mockAccountState, ...next };
  for (const listener of accountListeners) listener();
}

function setTeam(next: Partial<TeamDirectoryState>) {
  mockTeamState = { ...mockTeamState, ...next };
  for (const listener of teamListeners) listener();
}

let probeRenders = 0;
function Probe() {
  probeRenders++;
  const { state } = useTeamAgentState();
  return <View testID="probe" accessibilityLabel={JSON.stringify(state)} />;
}

function readState(renderer: ReactTestRenderer): TeamDirectoryState {
  const label = renderer.root.findByProps({ testID: 'probe' }).props.accessibilityLabel as string;
  return JSON.parse(label) as TeamDirectoryState;
}

describe('useTeamAgentState', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    probeRenders = 0;
    accountListeners.clear();
    teamListeners.clear();
    accessedTeamKeys = [];
    mockTeamActiveListeners = 0;
    mockAccountState = {
      isSignedIn: false,
      isEnterprise: false,
      isRestoringSession: false,
      isRestoringCommunitySession: false,
      needsSignIn: false,
      hasPrompted: true,
      isBusy: false,
    };
    mockTeamState = {
      context: { bindingId: 'enterprise', key: 'ctx-1' },
      phase: 'ready',
      agents: [{ id: 'a1', name: 'Researcher', status: 'ready', canCreateSession: true }],
    };
  });

  afterEach(async () => {
    await act(async () => renderer?.unmount());
    renderer = undefined;
  });

  it('keeps teamAgent untouched when not in an enterprise profile and subscribes once signed in as enterprise', async () => {
    await act(async () => {
      renderer = create(<Probe />);
    });

    expect(accessedTeamKeys).toEqual([]);
    expect(mockTeamActiveListeners).toBe(0);
    expect(readState(renderer!)).toEqual({ context: null, phase: 'disabled', agents: [] });

    await act(async () => setAccount({ isSignedIn: true, name: 'Community User' }));
    expect(accessedTeamKeys).toEqual([]);
    expect(mockTeamActiveListeners).toBe(0);

    await act(async () => setAccount({ isEnterprise: true, organizationName: 'Acme' }));
    expect(accessedTeamKeys.length).toBeGreaterThan(0);
    expect(mockTeamActiveListeners).toBe(1);
    expect(readState(renderer!)).toEqual(mockTeamState);

    await act(async () => setTeam({ phase: 'loading' }));
    expect(readState(renderer!).phase).toBe('loading');

    await act(async () => setAccount({ isEnterprise: false, isSignedIn: false }));
    expect(mockTeamActiveListeners).toBe(0);
    expect(readState(renderer!)).toEqual({ context: null, phase: 'disabled', agents: [] });
  });

  it('ignores non-isEnterprise account state updates without re-rendering consumers', async () => {
    await act(async () => {
      renderer = create(<Probe />);
    });
    const baselineRenders = probeRenders;

    await act(async () => setAccount({ isSignedIn: true, name: 'Community', isBusy: true }));
    expect(probeRenders).toBe(baselineRenders);

    await act(async () => setAccount({ isEnterprise: true, organizationName: 'Acme' }));
    const enterpriseRenders = probeRenders;
    expect(enterpriseRenders).toBeGreaterThan(baselineRenders);

    await act(async () => setAccount({ organizationName: 'Acme Corp', isBusy: false }));
    expect(probeRenders).toBe(enterpriseRenders);
  });
});
