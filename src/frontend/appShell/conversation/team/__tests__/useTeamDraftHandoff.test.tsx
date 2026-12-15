import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { TeamConversation, TeamConversationState } from '@/shared/contracts/teamAgent';

import { useTeamDraftHandoff } from '../useTeamDraftHandoff';

function createFakeConversation(initial: TeamConversationState) {
  let current = initial;
  const listeners = new Set<() => void>();
  const dispose = jest.fn();
  const conversation: TeamConversation = {
    getState: () => current,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    refresh: jest.fn(async () => {}),
    loadOlder: jest.fn(async () => {}),
    readPartContent: jest.fn(async () => ''),
    setActive: jest.fn(),
    send: jest.fn(async () => 'accepted'),
    stop: jest.fn(async () => {}),
    respond: jest.fn(async () => {}),
    dispose,
  };
  return {
    conversation,
    dispose,
    setState(next: TeamConversationState) {
      current = next;
      for (const listener of listeners) listener();
    },
  };
}

const currentReady: TeamConversationState = {
  phase: 'current',
  view: { messages: [], run: null, pending: [], canSend: true, canStop: false, canRespond: false },
  submitting: false,
};

describe('useTeamDraftHandoff', () => {
  it('disposes a claimed conversation if unmounted before the handoff state commits and refuses handoff after unmount', async () => {
    let api!: ReturnType<typeof useTeamDraftHandoff>;
    function Probe({
      routeKey = 'draft-1',
      targetSessionId,
      agentVisible = true,
    }: {
      routeKey?: string;
      targetSessionId?: string;
      agentVisible?: boolean;
    }) {
      api = useTeamDraftHandoff({
        contextKey: 'ctx-1',
        routeKey,
        targetSessionId,
        hasSession: Boolean(targetSessionId),
        agentVisible,
      });
      return null;
    }

    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<Probe />);
    });

    const first = createFakeConversation(currentReady);
    // Call beginHandoff and unmount inside the same batch before any handoff commit effect runs.
    await act(async () => {
      expect(
        api.beginHandoff({
          contextKey: 'ctx-1',
          originKey: 'draft-1',
          stableKey: api.stableKey,
          sessionId: 's-1',
          session: { agentId: 'a-1', sessionId: 's-1' },
          conversation: first.conversation,
        }),
      ).toBe(true);
      renderer.unmount();
    });
    expect(first.dispose).toHaveBeenCalledTimes(1);

    const late = createFakeConversation(currentReady);
    expect(
      api.beginHandoff({
        contextKey: 'ctx-1',
        originKey: 'draft-1',
        stableKey: 'stable',
        sessionId: 's-2',
        session: { agentId: 'a-1', sessionId: 's-2' },
        conversation: late.conversation,
      }),
    ).toBe(false);
  });

  it('releases a handed-off conversation when its agent is withdrawn or the entry retires, but keeps transient offline errors', async () => {
    let api!: ReturnType<typeof useTeamDraftHandoff>;
    function Probe({
      targetSessionId,
      agentVisible = true,
    }: {
      targetSessionId?: string;
      agentVisible?: boolean;
    }) {
      api = useTeamDraftHandoff({
        contextKey: 'ctx-1',
        routeKey: targetSessionId ?? 'draft-1',
        targetSessionId,
        hasSession: Boolean(targetSessionId),
        agentVisible,
      });
      return null;
    }

    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<Probe />);
    });

    const first = createFakeConversation(currentReady);
    await act(async () => {
      api.beginHandoff({
        contextKey: 'ctx-1',
        originKey: 'draft-1',
        stableKey: api.stableKey,
        sessionId: 's-1',
        session: { agentId: 'a-1', sessionId: 's-1' },
        conversation: first.conversation,
      });
    });
    await act(async () => {
      renderer.update(<Probe targetSessionId="s-1" agentVisible />);
    });
    expect(api.activeHandoff?.conversation).toBe(first.conversation);

    // Transient offline error keeps the handoff active for retry.
    await act(async () => {
      first.setState({ ...currentReady, phase: 'error', failure: 'offline' });
    });
    expect(api.activeHandoff?.conversation).toBe(first.conversation);
    expect(first.dispose).not.toHaveBeenCalled();

    // Agent temporarily withdrawn releases the dead handoff so re-appearance observes fresh.
    await act(async () => {
      renderer.update(<Probe targetSessionId="s-1" agentVisible={false} />);
    });
    expect(api.activeHandoff).toBeUndefined();
    expect(first.dispose).toHaveBeenCalledTimes(1);

    await act(async () => {
      renderer.update(<Probe targetSessionId="s-1" agentVisible />);
    });
    expect(api.activeHandoff).toBeUndefined();

    // Permanent retirement via runtime subscription also drops and disposes the handoff.
    const second = createFakeConversation(currentReady);
    await act(async () => {
      renderer.update(<Probe targetSessionId={undefined} agentVisible />);
    });
    await act(async () => {
      api.beginHandoff({
        contextKey: 'ctx-1',
        originKey: 'draft-1',
        stableKey: api.stableKey,
        sessionId: 's-2',
        session: { agentId: 'a-1', sessionId: 's-2' },
        conversation: second.conversation,
      });
    });
    await act(async () => {
      renderer.update(<Probe targetSessionId="s-2" agentVisible />);
    });
    expect(api.activeHandoff?.conversation).toBe(second.conversation);

    await act(async () => {
      second.setState({ phase: 'retired', view: null, submitting: false });
    });
    expect(api.activeHandoff).toBeUndefined();
    expect(second.dispose).toHaveBeenCalledTimes(1);

    await act(async () => renderer.unmount());
  });
});
