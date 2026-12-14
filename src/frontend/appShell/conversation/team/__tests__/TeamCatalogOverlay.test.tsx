import { type ReactNode, useEffect, useState } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { TeamDirectoryState } from '@/shared/contracts/teamAgent';

import type { ConversationSource } from '../../contracts';
import { TeamCatalogOverlayProvider, useOptionalTeamCatalogOverlay } from '../TeamCatalogOverlay';

let mockTeamState: TeamDirectoryState = { context: null, phase: 'disabled', agents: [] };
let mockSourceReady = false;
const mockTeamSource = {
  ref: { kind: 'team', bindingId: 'enterprise' },
  scope: 'team-scope',
  state: {
    getSnapshot: () => ({ availability: { state: 'enabled' } }),
    subscribe: () => () => {},
  },
  catalog: { listAgents: jest.fn(), listSessions: jest.fn() },
  dispose: jest.fn(),
} as unknown as ConversationSource;
const mockSourceState = { availability: { state: 'enabled' as const } };
const mockTarget = {};
let mockAgentsQuery = {
  items: [{ id: 'a1', ref: 'agent:a1', name: 'Agent 1', configuration: 'unknown' as const }],
  isLoading: false,
  isError: false,
  refetch: jest.fn(),
};
let mockSessionsQuery = {
  items: [
    {
      ref: { source: { kind: 'team' as const, bindingId: 'enterprise' }, sessionId: 's1' },
      title: 'Chat',
    },
  ],
};

jest.mock('@/frontend/appShell/navigation/chat', () => ({
  useConversationTarget: () => mockTarget,
}));

jest.mock('../../ConversationSourceBoundary', () => ({
  ConversationSourceBoundary: ({
    children,
    fallback,
  }: {
    children: ReactNode;
    fallback(state: 'loading' | 'error'): ReactNode;
  }) => (mockSourceReady ? children : fallback('loading')),
  useConversationSource: () => mockTeamSource,
  useConversationSourceState: () => mockSourceState,
}));

jest.mock('../../useConversationCatalog', () => ({
  useConversationAgents: () => mockAgentsQuery,
  useConversationSessions: () => mockSessionsQuery,
}));

jest.mock('../useTeamAgentState', () => ({
  useTeamAgentState: () => ({ state: mockTeamState, module: {} }),
}));

describe('TeamCatalogOverlayProvider', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    mockTeamState = { context: null, phase: 'disabled', agents: [] };
    mockSourceReady = false;
  });

  afterEach(async () => {
    await act(async () => renderer?.unmount());
    renderer = undefined;
  });

  it('keeps children mounted across context activation, boundary readiness, context switch, and sign-out', async () => {
    const mounts = jest.fn();
    const unmounts = jest.fn();
    const observed: { current: ReturnType<typeof useOptionalTeamCatalogOverlay> } = {
      current: null,
    };
    let setCounter!: (value: number) => void;
    let currentCounter = 0;

    function StatefulChild() {
      const [count, setCount] = useState(0);
      setCounter = setCount;
      currentCounter = count;
      observed.current = useOptionalTeamCatalogOverlay();
      useEffect(() => {
        mounts();
        return () => {
          unmounts();
        };
      }, []);
      return null;
    }

    const renderTree = () => (
      <TeamCatalogOverlayProvider enabled loadSessions>
        <StatefulChild />
      </TeamCatalogOverlayProvider>
    );

    await act(async () => {
      renderer = create(renderTree());
    });
    expect(mounts).toHaveBeenCalledTimes(1);
    expect(unmounts).not.toHaveBeenCalled();
    expect(observed.current).toBeNull();
    act(() => setCounter(42));
    expect(currentCounter).toBe(42);

    // Enterprise sign-in before source boundary finishes opening.
    mockTeamState = {
      context: { bindingId: 'enterprise', key: 'ctx-1' },
      phase: 'loading',
      agents: [],
    };
    mockSourceReady = false;
    await act(async () => renderer!.update(renderTree()));
    expect(mounts).toHaveBeenCalledTimes(1);
    expect(unmounts).not.toHaveBeenCalled();
    expect(currentCounter).toBe(42);
    expect(observed.current).toBeNull();

    // Source boundary becomes ready.
    mockTeamState = {
      context: { bindingId: 'enterprise', key: 'ctx-1' },
      phase: 'ready',
      agents: [
        {
          id: 'a1',
          name: 'Agent 1',
          canCreateSession: true,
          avatarUri: 'data:image/png;base64,abc',
        },
      ],
    };
    mockSourceReady = true;
    await act(async () => renderer!.update(renderTree()));
    expect(mounts).toHaveBeenCalledTimes(1);
    expect(unmounts).not.toHaveBeenCalled();
    expect(currentCounter).toBe(42);
    expect(observed.current?.agents[0].avatarUri).toBe('data:image/png;base64,abc');
    expect(observed.current?.sessions).toHaveLength(1);

    // Switch enterprise context: child stays mounted, overlay clears until ready.
    mockTeamState = {
      context: { bindingId: 'enterprise', key: 'ctx-2' },
      phase: 'loading',
      agents: [],
    };
    mockSourceReady = false;
    await act(async () => renderer!.update(renderTree()));
    expect(mounts).toHaveBeenCalledTimes(1);
    expect(unmounts).not.toHaveBeenCalled();
    expect(currentCounter).toBe(42);
    expect(observed.current).toBeNull();

    // Sign out completely.
    mockTeamState = { context: null, phase: 'disabled', agents: [] };
    await act(async () => renderer!.update(renderTree()));
    expect(mounts).toHaveBeenCalledTimes(1);
    expect(unmounts).not.toHaveBeenCalled();
    expect(currentCounter).toBe(42);
    expect(observed.current).toBeNull();
  });
});
