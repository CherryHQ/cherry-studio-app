import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type {
  TeamAgentModule,
  TeamConversation,
  TeamConversationState,
  TeamSessionRef,
} from '@/shared/contracts/teamAgent';

import { useTeamConversation } from '../useTeamConversation';

jest.mock('expo-router', () => ({
  useIsFocused: () => true,
}));

jest.mock('react-native', () => ({
  AppState: {
    currentState: 'active',
    addEventListener: () => ({ remove: jest.fn() }),
  },
}));

describe('useTeamConversation', () => {
  it('adopts a handed-off conversation synchronously without re-observing or disposing it', async () => {
    const state: TeamConversationState = {
      phase: 'current',
      view: {
        messages: [],
        run: null,
        pending: [],
        canSend: true,
        canStop: false,
        canRespond: false,
      },
      submitting: false,
      pendingSubmission: { requestId: 'req-1', input: 'hello' },
    };
    const handoff: TeamConversation = {
      getState: () => state,
      subscribe: () => () => {},
      refresh: jest.fn(async () => {}),
      loadOlder: jest.fn(async () => {}),
      readPartContent: jest.fn(async () => ''),
      setActive: jest.fn(),
      send: jest.fn(async () => 'accepted'),
      stop: jest.fn(async () => {}),
      respond: jest.fn(async () => {}),
      dispose: jest.fn(),
    };
    const module = {
      getState: () => ({
        context: { bindingId: 'enterprise', key: 'ctx-1' },
        phase: 'ready' as const,
        agents: [],
      }),
      observe: jest.fn(),
      refresh: jest.fn(async () => {}),
    } as unknown as TeamAgentModule;

    let observed: ReturnType<typeof useTeamConversation> | undefined;
    const target: TeamSessionRef = { agentId: 'a1', sessionId: 's1' };
    function Probe({ passedHandoff }: { passedHandoff?: TeamConversation }) {
      observed = useTeamConversation(module, 'stable-key', 'ctx-1', target, passedHandoff);
      return null;
    }

    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<Probe passedHandoff={handoff} />);
    });

    expect(observed?.conversation).toBe(handoff);
    expect(observed?.state).toBe(state);
    expect(module.observe).not.toHaveBeenCalled();
    expect(handoff.setActive).toHaveBeenCalledWith(true);

    await act(async () => {
      renderer.unmount();
    });

    expect(handoff.setActive).toHaveBeenCalledWith(false);
    expect(handoff.dispose).not.toHaveBeenCalled();
  });
});
