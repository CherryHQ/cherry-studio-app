import type {
  TeamConversation,
  TeamConversationState,
  TeamMessage,
} from '@/shared/contracts/teamAgent';

import { createTeamConversationProjector } from '../teamConversationView';

it('namespaces server IDs and keeps file-like remote tools inside the readonly projection', () => {
  const message: TeamMessage = {
    id: 'message',
    role: 'assistant',
    status: 'success',
    parts: [{ type: 'tool', id: 'call' }],
    tools: [
      {
        id: 'call',
        name: 'read_file',
        state: 'completed',
        input: '/private/path',
        output: 'remote output',
      },
    ],
  };
  const state = {
    phase: 'current' as const,
    submitting: false,
    view: {
      messages: [message],
      run: null,
      pending: [],
      canSend: true,
      canStop: false,
      canRespond: false,
    },
  };
  const first = createTeamConversationProjector('account/session-a')(
    state,
    {} as TeamConversation,
    'agent',
    '',
  );
  const second = createTeamConversationProjector('account/session-b')(
    state,
    {} as TeamConversation,
    'agent',
    '',
  );
  expect(first.liveMessages[0].key).not.toBe(second.liveMessages[0].key);
  expect(first.liveMessages[0].display.data.parts?.[0]).toMatchObject({
    toolName: 'team_tool',
    input: undefined,
  });
  expect(first.liveMessages[0].tools).toMatchObject([
    {
      title: 'read_file',
      input: { kind: 'inline', value: { kind: 'json', value: '/private/path' } },
    },
  ]);
  expect(first.liveMessages[0].actions).toEqual({});
});

it('keeps attachment placeholders in order and projects localized or fallback text', () => {
  const state: TeamConversationState = {
    phase: 'current',
    submitting: false,
    view: {
      messages: [
        {
          id: 'm1',
          role: 'assistant',
          status: 'success',
          tools: [],
          parts: [
            { id: 'm1:0', type: 'text', text: 'See the report.', state: 'done' },
            { id: 'm1:1', type: 'attachment-placeholder', kind: 'image' },
            { id: 'm1:2', type: 'attachment-placeholder', kind: 'file', name: 'report.csv' },
            { id: 'm1:3', type: 'attachment-placeholder', kind: 'artifact' },
          ],
        },
      ],
      run: null,
      pending: [],
      canSend: true,
      canStop: false,
      canRespond: false,
    },
  };
  const conversation = {} as TeamConversation;
  const fallback = createTeamConversationProjector('session');
  const localized = createTeamConversationProjector('session', ({ kind, name }) => name ?? kind);
  const part = (text: string) => ({ type: 'text', text, state: 'done' });
  const project = (formatter: typeof fallback) =>
    formatter(state, conversation, 'agent', '').liveMessages[0].display.data;
  expect(project(fallback)).toMatchObject({
    parts: [
      part('See the report.'),
      part('[Image — view on web]'),
      part('[File: report.csv — view on web]'),
      part('[Artifact — view on web]'),
    ],
    partKeys: [0, 1, 2, 3].map((index) => JSON.stringify(['session', `m1:${index}`])),
  });
  expect(project(localized).parts).toEqual([
    part('See the report.'),
    part('image'),
    part('report.csv'),
    part('artifact'),
  ]);
});

it.each([
  ['approval', 'awaiting-approval', 'decision'],
  ['clarify', 'awaiting-input', 'question'],
] as const)(
  'surfaces pending %s to respond only when authorized',
  async (kind, execution, interaction) => {
    const state: TeamConversationState = {
      phase: 'current',
      submitting: false,
      view: {
        messages: [],
        run: { id: 'run', state: 'running' },
        pending: [{ id: 'pending', requestId: 'run', kind, text: 'Reply' }],
        canSend: false,
        canStop: false,
        canRespond: false,
      },
    };
    const respond = jest.fn(async () => {});
    const conversation = { respond } as unknown as TeamConversation;
    const project = createTeamConversationProjector('session');
    const readonly = project(state, conversation, 'agent', '');
    expect(readonly.executions[0].state).toBe(execution);
    expect(readonly.interactions).toEqual([]);

    const writable = project(
      { ...state, view: { ...state.view!, canRespond: true } },
      conversation,
      'agent',
      '',
    );
    expect(writable.interactions).toMatchObject([{ id: 'pending', kind: interaction }]);
    await writable.interactions[0].respond!.execute(
      kind === 'approval'
        ? { kind: 'approve' }
        : { kind: 'answer', answers: { question: 'answer' } },
    );
    expect(respond).toHaveBeenCalledWith(
      'pending',
      'run',
      kind === 'approval' ? { decision: 'allow' } : { text: 'answer' },
    );
  },
);

it('projects inputRef and outputRef as deferred reads isolated per conversation instance', async () => {
  const inputRef = { key: '["12","0"]', totalBytes: 64, encoding: 'json' as const };
  const outputRef = { key: '["12","1"]', totalBytes: 128, encoding: 'text' as const };
  const message: TeamMessage = {
    id: 'm-deferred',
    role: 'assistant',
    status: 'success',
    parts: [{ type: 'tool', id: 'call-1' }],
    tools: [
      {
        id: 'call-1',
        name: 'bash',
        state: 'completed',
        input: '',
        inputRef,
        output: '',
        outputRef,
      },
    ],
  };
  const state: TeamConversationState = {
    phase: 'current',
    submitting: false,
    view: {
      messages: [message],
      run: null,
      pending: [],
      canSend: true,
      canStop: false,
      canRespond: false,
    },
  };
  const readA = jest.fn(async () => '{"cmd":"ls"}');
  const readB = jest.fn(async () => '{"cmd":"pwd"}');
  const convA = { readPartContent: readA } as unknown as TeamConversation;
  const convB = { readPartContent: readB } as unknown as TeamConversation;
  const project = createTeamConversationProjector('session');

  const snapA = project(state, convA, 'agent', '');
  const snapB = project(state, convB, 'agent', '');
  const toolA = snapA.liveMessages[0].tools?.[0];
  const toolB = snapB.liveMessages[0].tools?.[0];
  expect(toolA).not.toBe(toolB);
  const inputA = toolA?.input;
  const inputB = toolB?.input;
  expect(inputA?.kind).toBe('deferred');
  expect(toolA?.output?.kind).toBe('deferred');
  if (inputA?.kind !== 'deferred' || inputB?.kind !== 'deferred') {
    throw new Error('expected deferred');
  }

  const controller = new AbortController();
  await expect(inputA.read(controller.signal)).resolves.toEqual({
    kind: 'text',
    text: '{"cmd":"ls"}',
    complete: true,
  });
  await expect(inputB.read(controller.signal)).resolves.toEqual({
    kind: 'text',
    text: '{"cmd":"pwd"}',
    complete: true,
  });
  expect(readA).toHaveBeenCalledWith(inputRef, controller.signal);
  expect(readB).toHaveBeenCalledWith(inputRef, controller.signal);
});

it('projects modelName onto display and reuses projected ConversationMessage for unchanged TeamMessage', () => {
  const history: TeamMessage = {
    id: 'm-history',
    role: 'assistant',
    status: 'success',
    modelName: 'claude-sonnet',
    parts: [{ id: 'p0', type: 'text', text: 'Done', state: 'done' }],
    tools: [],
  };
  const streaming: TeamMessage = {
    id: 'm-live',
    role: 'assistant',
    status: 'streaming',
    parts: [{ id: 'p1', type: 'text', text: 'Hel', state: 'streaming' }],
    tools: [],
  };
  const conversation = {} as TeamConversation;
  const project = createTeamConversationProjector('session');

  const first = project(
    {
      phase: 'current',
      submitting: false,
      view: {
        messages: [history, streaming],
        run: { id: 'run', state: 'running' },
        pending: [],
        canSend: false,
        canStop: true,
        canRespond: false,
      },
    },
    conversation,
    'agent',
    '',
  );
  const second = project(
    {
      phase: 'current',
      submitting: false,
      view: {
        messages: [
          history,
          {
            ...streaming,
            parts: [{ id: 'p1', type: 'text', text: 'Hello', state: 'streaming' }],
          },
        ],
        run: { id: 'run', state: 'running' },
        pending: [],
        canSend: false,
        canStop: true,
        canRespond: false,
      },
    },
    conversation,
    'agent',
    '',
  );

  expect(first.liveMessages[0].display.modelName).toBe('claude-sonnet');
  expect(second.liveMessages[0]).toBe(first.liveMessages[0]);
  expect(second.liveMessages[1]).not.toBe(first.liveMessages[1]);
});

it('synthesizes a stable pending assistant placeholder while running after a user message', () => {
  const user: TeamMessage = {
    id: 'u1',
    role: 'user',
    status: 'success',
    parts: [{ id: 'u1:0', type: 'text', text: 'Hi', state: 'done' }],
    tools: [],
  };
  const conversation = {} as TeamConversation;
  const project = createTeamConversationProjector('session');
  const runningState: TeamConversationState = {
    phase: 'current',
    submitting: false,
    view: {
      messages: [user],
      run: { id: 'run-1', state: 'running' },
      pending: [],
      canSend: false,
      canStop: true,
      canRespond: false,
    },
  };

  const first = project(runningState, conversation, 'agent', 'Agent', { isNewSession: true });
  const second = project(runningState, conversation, 'agent', 'Agent', { isNewSession: true });

  expect(first.hasHistoryBeforeExecution).toBe(false);
  expect(first.liveMessages).toHaveLength(2);
  expect(first.liveMessages[1]).toMatchObject({
    key: JSON.stringify(['session', 'pending-assistant:run-1']),
    state: 'streaming',
    display: { role: 'assistant', status: 'pending', data: { parts: [] } },
  });
  expect(second.liveMessages[1]).toBe(first.liveMessages[1]);

  // Do not duplicate the placeholder while an optimistic pendingSubmission is still displayed.
  const withPendingSubmission = project(
    { ...runningState, pendingSubmission: { requestId: 'run-1', input: 'Hi' } },
    conversation,
    'agent',
    'Agent',
  );
  expect(withPendingSubmission.liveMessages).toHaveLength(1);
  expect(withPendingSubmission.isSubmitting).toBe(true);

  // Do not show a waiting-for-response placeholder when waiting on user approval/clarification.
  const awaitingApproval = project(
    {
      ...runningState,
      view: {
        ...runningState.view!,
        pending: [{ id: 'p1', requestId: 'run-1', kind: 'approval', text: 'Allow?' }],
      },
    },
    conversation,
    'agent',
    'Agent',
  );
  expect(awaitingApproval.liveMessages).toHaveLength(1);

  // Hermes can emit [u0, a1 (streaming), queued-<reqId> (user)]: never synthesize a duplicate
  // pending assistant row when a streaming assistant is already present.
  const hermesQueued = project(
    {
      ...runningState,
      view: {
        ...runningState.view!,
        messages: [
          user,
          {
            id: 'a1',
            role: 'assistant',
            status: 'streaming',
            parts: [{ id: 'a1:0', type: 'text', text: 'Hello', state: 'streaming' }],
            tools: [],
          },
          {
            id: 'queued-req-2',
            role: 'user',
            requestId: 'req-2',
            status: 'success',
            parts: [{ id: 'q:0', type: 'text', text: 'Next question', state: 'done' }],
            tools: [],
          },
        ],
      },
    },
    conversation,
    'agent',
    'Agent',
  );
  expect(hermesQueued.liveMessages).toHaveLength(3);
  expect(hermesQueued.liveMessages.map((m) => m.display.role)).toEqual([
    'user',
    'assistant',
    'user',
  ]);
});
