import { Button } from '@cherrystudio/ui/components';
import { type ComponentProps, type SetStateAction } from 'react';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { startTeamSessionAndSend } from '@/frontend/appShell/conversation/team';
import { ComposerSurface } from '@/frontend/components/Composer';
import {
  TeamAgentError,
  type TeamAgentModule,
  type TeamChatView,
  type TeamConversation,
} from '@/shared/contracts/teamAgent';

import { TeamComposer } from '../TeamComposer';

const mockConfirm = jest.fn<void, [{ onConfirm(): void }]>();
let mockDraft: string;
const mockSetDraft = (next: SetStateAction<string>) => {
  mockDraft = typeof next === 'function' ? next(mockDraft) : next;
};

jest.mock('@test/cherry-ui/button', () => jest.requireActual('@test/cherry-ui').forward('Button'));

jest.mock('@cherrystudio/ui/components', () => ({
  ComposerNotice: jest.requireActual('@cherrystudio/ui/components').ComposerNotice,
  Button: () => null,
  useAlert: () => ({ alert: { confirm: mockConfirm } }),
  useToast: () => ({ toast: {} }),
}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/frontend/appShell/conversation/team', () => ({
  startTeamSessionAndSend: jest.fn(),
  useTeamComposerDraft: jest.requireActual(
    '@/frontend/appShell/conversation/team/useTeamAgentResources',
  ).useTeamComposerDraft,
}));
jest.mock('@/frontend/components/Composer', () => ({
  ComposerSurface: () => null,
  useComposerState: () => ({ draft: mockDraft }),
  useComposerActions: () => ({ setDraft: mockSetDraft }),
}));
jest.mock('../../components/ChatInput/ChatInputSurface', () => ({ ChatInputSurface: () => null }));

beforeEach(() => {
  mockDraft = 'hello';
  mockConfirm.mockClear();
});

it('blocks sending and session creation while an existing session is loading', async () => {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(
      <TeamComposer
        module={composerProps.module}
        contextKey="account"
        draftKey="draft"
        hasSessionTarget
        state={{ phase: 'loading', view: null, submitting: false }}
        agent={{ id: 'agent', name: 'Agent', canCreateSession: true }}
        onSessionCreated={jest.fn()}
      />,
    );
  });
  try {
    const { canSend, onSend } = renderer.root.findByType(ComposerSurface).props;
    expect(canSend).toBe(false);
    await expect(onSend({ text: 'hello', attachments: [] })).rejects.toMatchObject({
      code: 'unavailable',
    });
    expect(startTeamSessionAndSend).not.toHaveBeenCalled();
  } finally {
    act(() => renderer.unmount());
  }
});

const composerProps = {
  module: {
    getState: () => ({
      context: { bindingId: 'enterprise', key: 'account' },
      phase: 'ready',
      agents: [],
    }),
    readDraft: jest.fn(() => ''),
    writeDraft: jest.fn(),
  } as unknown as TeamAgentModule,
  contextKey: 'account',
  draftKey: 'draft',
  agent: { id: 'agent', name: 'Agent', canCreateSession: true },
  onSessionCreated: jest.fn(),
};

function verifyNotice(props: ComponentProps<typeof TeamComposer>, label: string, hidden?: string) {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<TeamComposer {...props} />);
  });
  try {
    const labels = renderer.root.findAllByType(Text).map((node) => node.props.children);
    expect(labels).toContain(label);
    if (hidden) expect(labels).not.toContain(hidden);
    expect(renderer.root.findByType(ComposerSurface).props.canSend).toBe(false);
  } finally {
    act(() => renderer.unmount());
  }
}

const readonlyView: TeamChatView = {
  messages: [],
  run: null,
  pending: [],
  canSend: false,
  canStop: false,
  canRespond: false,
};

it.each([
  ['channel', 'teamAgent.channelReadOnly'],
  ['agent-not-ready', 'teamAgent.agentNotReady'],
  ['awaiting-response', 'teamAgent.awaitingApproval'],
] as const)('explains why a current %s session is read-only', (readOnlyReason, label) => {
  verifyNotice(
    {
      ...composerProps,
      conversation: {} as TeamConversation,
      hasSessionTarget: true,
      state: { phase: 'current', view: { ...readonlyView, readOnlyReason }, submitting: false },
    },
    label,
  );
});

it('explains why sending from a non-ready agent draft is disabled', () => {
  verifyNotice(
    {
      ...composerProps,
      hasSessionTarget: false,
      agent: { ...composerProps.agent, canCreateSession: false },
      state: { phase: 'loading', view: null, submitting: false },
    },
    'teamAgent.agentNotReady',
  );
});

it('gives uncertain delivery priority over read-only notices', () => {
  verifyNotice(
    {
      ...composerProps,
      conversation: {} as TeamConversation,
      hasSessionTarget: true,
      state: {
        phase: 'current',
        view: { ...readonlyView, readOnlyReason: 'channel' },
        submitting: false,
        unknown: { requestId: 'request', input: 'hello' },
      },
    },
    'teamAgent.unknownTitle',
    'teamAgent.channelReadOnly',
  );
});

it.each(['accepted', 'unknown'] as const)(
  'resends trimmed text and clears the matching draft when delivery is %s',
  async (result) => {
    mockDraft = ' hi ';
    const send = jest.fn(async () => result);
    const unknown = { requestId: 'original', input: 'previous' };
    const props: ComponentProps<typeof TeamComposer> = {
      ...composerProps,
      conversation: { send } as unknown as TeamConversation,
      hasSessionTarget: true,
      state: {
        phase: 'current',
        view: { ...readonlyView, canSend: true },
        submitting: false,
        unknown,
      },
    };
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(<TeamComposer {...props} />);
    });
    try {
      act(() => renderer.root.findByType(Button).props.onPress());
      await act(async () => mockConfirm.mock.lastCall![0].onConfirm());
      expect(send).toHaveBeenCalledWith('hi', true);

      if (result === 'unknown') {
        expect(mockDraft).toBe(' hi ');
        // A submission retained from before trimming may still contain surrounding whitespace.
        act(() =>
          renderer.update(
            <TeamComposer
              {...props}
              state={{
                ...props.state,
                unknown: undefined,
                accepted: { requestId: 'retry', input: ' hi ' },
              }}
            />,
          ),
        );
      }
      expect(mockDraft).toBe('');
    } finally {
      act(() => renderer.unmount());
    }
  },
);

it('uses optimistic send policy, blocks double-send during pendingSubmission or draftSubmitting, and notifies draft lifecycle', async () => {
  const onDraftSendStart = jest.fn();
  const onDraftSendEnd = jest.fn();
  const startMock = jest.mocked(startTeamSessionAndSend);
  startMock.mockResolvedValueOnce({
    session: { agentId: 'agent', sessionId: 's1', canDelete: true },
    status: 'accepted',
  });

  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(
      <TeamComposer
        {...composerProps}
        hasSessionTarget={false}
        state={{ phase: 'loading', view: null, submitting: false }}
        onDraftSendStart={onDraftSendStart}
        onDraftSendEnd={onDraftSendEnd}
      />,
    );
  });
  try {
    const surface = renderer.root.findByType(ComposerSurface);
    expect(surface.props.sendPolicy).toBeUndefined();
    expect(surface.props.canSend).toBe(true);

    await act(async () => {
      await surface.props.onSend({ text: 'hello', attachments: [] });
    });

    expect(onDraftSendStart).toHaveBeenCalledTimes(1);
    const { requestId, input } = onDraftSendStart.mock.calls[0][0];
    expect(input).toBe('hello');
    expect(startMock).toHaveBeenCalledWith(
      expect.objectContaining({
        agentId: 'agent',
        text: 'hello',
        requestId,
      }),
    );
    expect(onDraftSendEnd).toHaveBeenCalledWith(requestId);

    act(() => {
      renderer.update(
        <TeamComposer
          {...composerProps}
          hasSessionTarget={false}
          draftSubmitting
          state={{ phase: 'loading', view: null, submitting: false }}
        />,
      );
    });
    expect(renderer.root.findByType(ComposerSurface).props.canSend).toBe(false);

    act(() => {
      renderer.update(
        <TeamComposer
          {...composerProps}
          conversation={{} as TeamConversation}
          hasSessionTarget
          state={{
            phase: 'current',
            view: { ...readonlyView, canSend: true },
            submitting: false,
            pendingSubmission: { requestId: 'req-1', input: 'hello' },
          }}
        />,
      );
    });
    expect(renderer.root.findByType(ComposerSurface).props.canSend).toBe(false);
  } finally {
    act(() => renderer.unmount());
  }
});

it('restores unsent draft in module when an in-flight send fails after unmount', async () => {
  const sendDeferred = Promise.withResolvers<'accepted' | 'rejected' | 'unknown'>();
  const writeDraft = jest.fn();
  const readDraft = jest.fn(() => '');
  const module = {
    getState: () => ({
      context: { bindingId: 'enterprise', key: 'account' },
      phase: 'ready',
      agents: [],
    }),
    readDraft,
    writeDraft,
  } as unknown as TeamAgentModule;
  const send = jest.fn(() => sendDeferred.promise);

  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(
      <TeamComposer
        {...composerProps}
        module={module}
        conversation={{ send } as unknown as TeamConversation}
        hasSessionTarget
        state={{
          phase: 'current',
          view: { ...readonlyView, canSend: true },
          submitting: false,
        }}
      />,
    );
  });

  const pendingSend = renderer.root
    .findByType(ComposerSurface)
    .props.onSend({ text: 'unsent text', attachments: [] });
  act(() => renderer.unmount());
  writeDraft.mockClear();

  sendDeferred.resolve('rejected');
  await expect(pendingSend).rejects.toMatchObject({ name: 'AbortError' });
  expect(writeDraft).toHaveBeenCalledWith('draft', 'unsent text');
});

it('syncs restored draft to a newly mounted composer on A → B → A return, ignores retired errors, and strips only recovered unknown prefixes', async () => {
  const drafts = new Map<string, string>();
  const listeners = new Map<string, Set<() => void>>();
  const reactiveModule = {
    getState: () => ({
      context: { bindingId: 'enterprise', key: 'account' },
      phase: 'ready',
      agents: [],
    }),
    readDraft: (key: string) => drafts.get(key) ?? '',
    writeDraft: (key: string, text: string) => {
      const previous = drafts.get(key) ?? '';
      if (previous === text) return;
      if (text) drafts.set(key, text);
      else drafts.delete(key);
      for (const listener of listeners.get(key) ?? []) listener();
    },
    subscribeDraft: (key: string, listener: () => void) => {
      const set = listeners.get(key) ?? new Set();
      set.add(listener);
      listeners.set(key, set);
      return () => set.delete(listener);
    },
  } as unknown as TeamAgentModule;

  // 1) Send on A -> unmount A -> remount A (empty) -> old send rejects -> new A receives restored text.
  const firstDeferred = Promise.withResolvers<'accepted' | 'rejected' | 'unknown'>();
  const send = jest.fn(() => firstDeferred.promise);
  mockDraft = '';
  let rendererA1!: ReactTestRenderer;
  act(() => {
    rendererA1 = create(
      <TeamComposer
        {...composerProps}
        module={reactiveModule}
        conversation={{ send } as unknown as TeamConversation}
        hasSessionTarget
        state={{ phase: 'current', view: { ...readonlyView, canSend: true }, submitting: false }}
      />,
    );
  });
  const pending = rendererA1.root
    .findByType(ComposerSurface)
    .props.onSend({ text: 'recover me', attachments: [] });
  act(() => rendererA1.unmount());

  let rendererA2!: ReactTestRenderer;
  act(() => {
    rendererA2 = create(
      <TeamComposer
        {...composerProps}
        module={reactiveModule}
        conversation={{ send } as unknown as TeamConversation}
        hasSessionTarget
        state={{ phase: 'current', view: { ...readonlyView, canSend: true }, submitting: false }}
      />,
    );
  });
  expect(mockDraft).toBe('');

  firstDeferred.resolve('rejected');
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(mockDraft).toBe('recover me');

  // 2) Normal accepted send never clears newly typed identical text.
  mockDraft = 'same';
  act(() => {
    rendererA2.update(
      <TeamComposer
        {...composerProps}
        module={reactiveModule}
        conversation={{ send } as unknown as TeamConversation}
        hasSessionTarget
        state={{
          phase: 'current',
          view: { ...readonlyView, canSend: true },
          submitting: false,
          accepted: { requestId: 'r-normal', input: 'same' },
        }}
      />,
    );
  });
  expect(mockDraft).toBe('same');

  // 3) Unknown send confirmed later strips only restored "A\n" prefix and preserves new "B".
  mockDraft = 'A\nB';
  act(() => {
    rendererA2.update(
      <TeamComposer
        {...composerProps}
        module={reactiveModule}
        conversation={{ send } as unknown as TeamConversation}
        hasSessionTarget
        state={{
          phase: 'current',
          view: { ...readonlyView, canSend: true },
          submitting: false,
          unknown: { requestId: 'r-unk', input: 'A' },
        }}
      />,
    );
  });
  act(() => {
    rendererA2.update(
      <TeamComposer
        {...composerProps}
        module={reactiveModule}
        conversation={{ send } as unknown as TeamConversation}
        hasSessionTarget
        state={{
          phase: 'current',
          view: { ...readonlyView, canSend: true },
          submitting: false,
          unknown: undefined,
          accepted: { requestId: 'r-unk', input: 'A' },
        }}
      />,
    );
  });
  expect(mockDraft).toBe('B');

  // 3b) When runtime subscription already stripped "A\n" from "A\nA", the accepted effect does not double-strip.
  mockDraft = 'A\nA';
  act(() => {
    rendererA2.update(
      <TeamComposer
        {...composerProps}
        module={reactiveModule}
        conversation={{ send } as unknown as TeamConversation}
        hasSessionTarget
        state={{
          phase: 'current',
          view: { ...readonlyView, canSend: true },
          submitting: false,
          unknown: { requestId: 'r-unk-2', input: 'A' },
        }}
      />,
    );
  });
  act(() => {
    reactiveModule.writeDraft('draft', 'A');
    rendererA2.update(
      <TeamComposer
        {...composerProps}
        module={reactiveModule}
        conversation={{ send } as unknown as TeamConversation}
        hasSessionTarget
        state={{
          phase: 'current',
          view: { ...readonlyView, canSend: true },
          submitting: false,
          unknown: undefined,
          accepted: { requestId: 'r-unk-2', input: 'A' },
        }}
      />,
    );
  });
  expect(mockDraft).toBe('A');

  // 3c) Draft -> Session handoff transfers in-flight typing without wiping it via old draftKey subscription.
  mockDraft = 'in-flight typing';
  act(() => {
    rendererA2.update(
      <TeamComposer
        {...composerProps}
        draftKey="draft-origin"
        module={reactiveModule}
        conversation={{ send } as unknown as TeamConversation}
        hasSessionTarget={false}
        state={{ phase: 'current', view: { ...readonlyView, canSend: true }, submitting: false }}
      />,
    );
  });
  expect(drafts.get('draft-origin')).toBe('in-flight typing');
  act(() => {
    rendererA2.update(
      <TeamComposer
        {...composerProps}
        draftKey="session-target"
        module={reactiveModule}
        conversation={{ send } as unknown as TeamConversation}
        hasSessionTarget
        state={{ phase: 'current', view: { ...readonlyView, canSend: true }, submitting: false }}
      />,
    );
  });
  expect(mockDraft).toBe('in-flight typing');
  expect(drafts.get('draft-origin')).toBeUndefined();
  expect(drafts.get('session-target')).toBe('in-flight typing');

  // 4) Unmounted send rejected with retired does NOT resurrect deleted/withdrawn drafts.
  const retiredDeferred = Promise.withResolvers<'accepted' | 'rejected' | 'unknown'>();
  const retiredSend = jest.fn(() => retiredDeferred.promise);
  mockDraft = '';
  drafts.clear();
  act(() => {
    rendererA2.update(
      <TeamComposer
        {...composerProps}
        module={reactiveModule}
        conversation={{ send: retiredSend } as unknown as TeamConversation}
        hasSessionTarget
        state={{ phase: 'current', view: { ...readonlyView, canSend: true }, submitting: false }}
      />,
    );
  });
  const retiredPending = rendererA2.root
    .findByType(ComposerSurface)
    .props.onSend({ text: 'deleted session text', attachments: [] });
  act(() => rendererA2.unmount());
  retiredDeferred.reject(new TeamAgentError('retired'));
  await expect(retiredPending).rejects.toMatchObject({ name: 'AbortError' });
  expect(drafts.get('draft')).toBeUndefined();
});
