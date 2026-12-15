import {
  TeamAgentError,
  teamAgentDraftKey,
  teamDraftKey,
  type TeamAgent,
  type TeamChatView,
  type TeamReply,
  type TeamSession,
  type TeamSessionRef,
  type TeamSubmission,
  type TeamSubmitResult,
} from '@/shared/contracts/teamAgent';

import type { TeamAgentConnection } from '../teamAgentAdapter';
import { TeamAgentRuntime } from '../TeamAgentRuntime';

const target = { agentId: 'agent', sessionId: 'session' };
const idle: TeamChatView = {
  messages: [],
  pending: [],
  run: null,
  canSend: true,
  canStop: false,
  canRespond: false,
};
function fixture(view = idle) {
  const submit = jest.fn(
    async (
      _target: TeamSessionRef,
      _submission: TeamSubmission,
      _signal: AbortSignal,
    ): Promise<TeamSubmitResult> => 'accepted',
  );
  const connection = {
    context: { bindingId: 'enterprise', key: 'a' },
    listAgents: jest.fn(
      async (): Promise<readonly TeamAgent[]> => [
        { id: 'agent', name: 'Agent', canCreateSession: true },
      ],
    ),
    listSessions: async () => [{ ...target, canDelete: true }],
    createSession: jest.fn(
      async (_id: string, _signal: AbortSignal): Promise<TeamSession> => ({
        ...target,
        canDelete: true,
      }),
    ),
    deleteSession: jest.fn(async (_target: TeamSessionRef, _signal: AbortSignal) => {}),
    releaseSession: jest.fn(),
    readDetail: async () => ({ skills: [], mcp: [] }),
    readPortrait: jest.fn(
      async (_id: string, _signal: AbortSignal): Promise<string | undefined> => undefined,
    ),
    readView: jest.fn(
      async (_target: TeamSessionRef, _signal: AbortSignal): Promise<TeamChatView> => view,
    ),
    watch: jest.fn(
      async (
        _target: TeamSessionRef,
        _signal: AbortSignal,
        _snapshot: (view: TeamChatView) => void,
      ): Promise<boolean> => false,
    ),
    submit,
    stop: jest.fn(async (_target: TeamSessionRef, _runId: string, _signal: AbortSignal) => {}),
    respond: jest.fn(
      async (
        _target: TeamSessionRef,
        _pendingId: string,
        _requestId: string,
        _reply: TeamReply,
        _signal: AbortSignal,
      ) => {},
    ),
  } satisfies TeamAgentConnection;
  let current: TeamAgentConnection | null = connection;
  let changed = () => {};
  const runtime = new TeamAgentRuntime([
    {
      current: () => current,
      subscribe: (listener) => {
        changed = listener;
        return () => {};
      },
    },
  ]);
  return {
    runtime,
    connection,
    submit,
    replace(next: TeamAgentConnection | null) {
      current = next;
      changed();
    },
  };
}

it('warms and publishes portraits, and discards results for superseded portrait keys', async () => {
  const { runtime, connection } = fixture();
  const agent = { id: 'agent', name: 'Agent', canCreateSession: true };
  const stale = Promise.withResolvers<string>();
  connection.listAgents.mockResolvedValue([{ ...agent, portraitKey: '1' }]);
  connection.readPortrait.mockReturnValueOnce(stale.promise).mockResolvedValue('new-portrait');

  await runtime.refresh();
  expect(connection.readPortrait).toHaveBeenCalledTimes(1);
  const { signal } = new AbortController();
  const oldRead = runtime.readPortrait(agent.id, signal);
  connection.listAgents.mockResolvedValue([{ ...agent, portraitKey: '2' }]);
  await runtime.refresh();
  await expect(runtime.readPortrait(agent.id, signal)).resolves.toBe('new-portrait');
  expect(runtime.getState().agents[0]).toMatchObject({
    portraitKey: '2',
    avatarUri: 'new-portrait',
  });
  stale.resolve('old-portrait');
  await expect(oldRead).resolves.toBeUndefined();

  await runtime.refresh();
  expect(runtime.getState().agents[0].avatarUri).toBe('new-portrait');
  expect(connection.readPortrait).toHaveBeenCalledTimes(2);
  connection.listAgents.mockResolvedValue([{ ...agent, portraitKey: null }]);
  await runtime.refresh();
  await expect(runtime.readPortrait(agent.id, signal)).resolves.toBeUndefined();
  expect(runtime.getState().agents[0].avatarUri).toBeUndefined();
  expect(connection.readPortrait).toHaveBeenCalledTimes(2);
  runtime.dispose();
});

it('retires pending portraits and never carries an avatar across sign-in generations', async () => {
  const { runtime, connection, replace } = fixture();
  const portrait = Promise.withResolvers<string>();
  connection.listAgents.mockResolvedValue([
    { id: 'agent', name: 'Agent', canCreateSession: true, portraitKey: '1' },
  ]);
  connection.readPortrait.mockReturnValueOnce(portrait.promise).mockResolvedValue('replacement');
  await runtime.refresh();
  const stale = runtime.readPortrait('agent', new AbortController().signal);
  replace({ ...connection, context: { ...connection.context, key: 'b' } });
  expect(connection.readPortrait.mock.calls[0][1].aborted).toBe(true);
  await runtime.refresh();
  portrait.resolve('retired');
  await expect(stale).rejects.toMatchObject({ code: 'retired' });
  expect(runtime.getState()).toMatchObject({
    context: { key: 'b' },
    agents: [{ avatarUri: 'replacement' }],
  });
  runtime.dispose();
});

it('observes only in-memory session statuses and notifies only the changed target', async () => {
  const { runtime, connection } = fixture();
  const values: ReturnType<typeof runtime.getSessionStatus>[] = [];
  const other = jest.fn();
  const unsubscribe = runtime.subscribeSessionStatus(target, () =>
    values.push(runtime.getSessionStatus(target)),
  );
  runtime.subscribeSessionStatus({ ...target, sessionId: 'other' }, other);
  expect(runtime.getSessionStatus(target)).toBeUndefined();
  expect(connection.readView).not.toHaveBeenCalled();
  expect(connection.watch).not.toHaveBeenCalled();

  const conversation = runtime.observe(target);
  const running: TeamChatView = { ...idle, run: { id: 'run', state: 'running' } };
  const pending = { id: 'pending', requestId: 'run', text: 'Reply', kind: 'approval' as const };
  for (const view of [
    running,
    running,
    { ...running, pending: [pending] },
    { ...running, pending: [{ ...pending, kind: 'clarify' as const }] },
    { ...running, run: { id: 'run', state: 'failed' as const } },
  ]) {
    connection.readView.mockResolvedValueOnce(view);
    await conversation.refresh();
  }
  conversation.dispose();
  expect(values).toEqual(['running', 'awaiting-approval', 'awaiting-input', 'failed', undefined]);
  expect(other).not.toHaveBeenCalled();
  expect(connection.watch).not.toHaveBeenCalled();
  unsubscribe();
  runtime.dispose();
});

it.each(['delete', 'replace', 'dispose'] as const)(
  'clears observed status on %s',
  async (action) => {
    const { runtime, replace } = fixture({ ...idle, run: { id: 'run', state: 'running' } });
    const conversation = runtime.observe(target);
    await conversation.refresh();
    const listener = jest.fn(() => expect(runtime.getSessionStatus(target)).toBeUndefined());
    runtime.subscribeSessionStatus(target, listener);
    if (action === 'delete') await runtime.deleteSession(target);
    else if (action === 'replace') replace(null);
    else runtime.dispose();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(conversation.getState().phase).toBe('retired');
    conversation.dispose();
    runtime.dispose();
  },
);

it('retires old content and discards a late snapshot on account replacement', async () => {
  const { runtime, connection, replace } = fixture();
  let finish!: (view: TeamChatView) => void;
  connection.readView.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const conversation = runtime.observe(target);
  const pending = conversation.refresh();
  replace(null);
  finish(idle);
  await expect(pending).rejects.toBeDefined();
  expect(conversation.getState()).toMatchObject({ phase: 'retired', view: null });
  expect(runtime.getState()).toMatchObject({ context: null, agents: [] });
  runtime.dispose();
});

it('settles admitted submission after the page releases observation', async () => {
  const { runtime, submit } = fixture();
  const draftKey = teamDraftKey('a', target);
  runtime.writeDraft(draftKey, 'hello');
  let finish!: (result: TeamSubmitResult) => void;
  submit.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const conversation = runtime.observe(target);
  await conversation.refresh();
  const pending = conversation.send('hello');
  expect(conversation.getState()).toMatchObject({ submitting: true });
  expect(conversation.getState().unknown).toBeUndefined();
  conversation.dispose();
  expect(submit.mock.calls[0][2].aborted).toBe(false);
  finish('accepted');
  await expect(pending).resolves.toBe('accepted');
  expect(runtime.readDraft(draftKey)).toBe('');
  runtime.dispose();
});

it('leaves the draft retryable when submission preflight throws', async () => {
  const { runtime, submit } = fixture();
  const draftKey = teamDraftKey('a', target);
  runtime.writeDraft(draftKey, 'hello');
  submit.mockRejectedValueOnce(new TeamAgentError('offline'));
  const conversation = runtime.observe(target);
  await conversation.refresh();

  await expect(conversation.send('hello')).rejects.toMatchObject({ code: 'offline' });
  expect(conversation.getState().unknown).toBeUndefined();
  expect(conversation.getState().submitting).toBe(false);
  expect(runtime.readDraft(draftKey)).toBe('hello');
  runtime.dispose();
});

it('keeps the original unknown submission if a confirmed retry is rejected or throws', async () => {
  const { runtime, submit } = fixture();
  submit.mockResolvedValueOnce('unknown').mockResolvedValueOnce('rejected');
  const conversation = runtime.observe(target);
  await conversation.refresh();
  await expect(conversation.send('hello')).resolves.toBe('unknown');
  const original = submit.mock.calls[0][1];
  await expect(conversation.send('retry', true)).resolves.toBe('rejected');
  expect(conversation.getState().unknown).toEqual(original);

  submit.mockRejectedValueOnce(new TeamAgentError('offline'));
  await expect(conversation.send('retry', true)).rejects.toMatchObject({ code: 'offline' });
  expect(conversation.getState().unknown).toEqual(original);
  runtime.dispose();
});

it.each(['offline', 'not-visible'] as const)(
  'handles a late %s read failure after a stream snapshot',
  async (code) => {
    const { runtime, connection } = fixture({ ...idle, run: { id: 'run', state: 'running' } });
    const stream = Promise.withResolvers<boolean>();
    connection.watch.mockReturnValueOnce(stream.promise);
    const conversation = runtime.observe(target);
    conversation.setActive(true);
    await conversation.refresh();
    const read = Promise.withResolvers<TeamChatView>();
    connection.readView.mockReturnValueOnce(read.promise);
    const pending = conversation.refresh();
    const latest: TeamChatView = { ...idle, run: { id: 'run', state: 'done' } };
    connection.watch.mock.calls[0][2](latest);
    read.reject(new TeamAgentError(code));
    await expect(pending).rejects.toMatchObject({ code });
    expect(conversation.getState()).toMatchObject(
      code === 'not-visible'
        ? { phase: 'error', failure: 'not-visible', view: null }
        : { phase: 'current', view: latest },
    );
    const [, streamSignal, snapshot] = connection.watch.mock.calls[0];
    expect(streamSignal.aborted).toBe(code === 'not-visible');
    if (code === 'not-visible') {
      snapshot(latest);
      expect(conversation.getState()).toMatchObject({ phase: 'error', view: null });
    }
    runtime.dispose();
    stream.resolve(false);
  },
);

it('keeps uncertain text and requires an explicit duplicate decision before another submit', async () => {
  const { runtime, submit } = fixture();
  submit.mockResolvedValue('unknown');
  const conversation = runtime.observe(target);
  await conversation.refresh();
  await expect(conversation.send('hello')).resolves.toBe('unknown');
  await conversation.refresh();
  await expect(conversation.send('hello')).resolves.toBe('unknown');
  expect(submit).toHaveBeenCalledTimes(1);
  await expect(conversation.send('hello', true)).resolves.toBe('unknown');
  expect(submit).toHaveBeenCalledTimes(2);
  expect(submit.mock.calls[0][1].requestId).not.toBe(submit.mock.calls[1][1].requestId);
  runtime.dispose();
});

it('does not restore an old account draft from a departing page cleanup', () => {
  const { runtime, replace } = fixture();
  const key = JSON.stringify(['a', 'draft']);
  runtime.writeDraft(key, 'private text');
  expect(runtime.readDraft(key)).toBe('private text');
  replace(null);
  runtime.writeDraft(key, 'late cleanup');
  expect(runtime.readDraft(key)).toBe('');
  runtime.dispose();
});

it('clears a withdrawn Agent transcript and its drafts, including unobserved sessions', async () => {
  const { runtime, connection } = fixture();
  const other = { id: 'other', name: 'Other', canCreateSession: true };
  const agents = await connection.listAgents();
  connection.listAgents.mockResolvedValueOnce([...agents, other]);
  await runtime.refresh();
  const conversation = runtime.observe(target);
  await conversation.refresh();
  const withdrawn = [
    teamAgentDraftKey('a', target.agentId),
    teamDraftKey('a', target),
    teamDraftKey('a', { ...target, sessionId: 'unobserved' }),
  ];
  const retained = [
    teamAgentDraftKey('a', other.id),
    teamDraftKey('a', { ...target, agentId: other.id }),
  ];
  for (const key of [...withdrawn, ...retained]) runtime.writeDraft(key, 'draft');
  connection.listAgents.mockResolvedValueOnce([other]);
  await runtime.refresh();
  expect(conversation.getState()).toMatchObject({
    phase: 'error',
    failure: 'not-visible',
    view: null,
  });
  await expect(conversation.send('late input')).rejects.toBeDefined();
  expect(connection.submit).not.toHaveBeenCalled();
  for (const key of withdrawn) expect(runtime.readDraft(key)).toBe('');
  for (const key of retained) expect(runtime.readDraft(key)).toBe('draft');
  runtime.dispose();
});

it('clears only the deleted session draft', async () => {
  const { runtime } = fixture();
  const deleted = teamDraftKey('a', target);
  const retained = teamDraftKey('a', { ...target, sessionId: 'other' });
  runtime.writeDraft(deleted, 'delete');
  runtime.writeDraft(retained, 'keep');
  await runtime.deleteSession(target);
  expect(runtime.readDraft(deleted)).toBe('');
  expect(runtime.readDraft(retained)).toBe('keep');
  runtime.dispose();
});

it('notifies session subscribers only for create, delete and accepted or unknown submits', async () => {
  const { runtime, submit } = fixture();
  const directoryChanged = jest.fn();
  const sessionsChanged = jest.fn();
  runtime.subscribe(directoryChanged);
  runtime.subscribeSessions(sessionsChanged);
  await runtime.refresh();
  expect(directoryChanged).toHaveBeenCalledTimes(1);
  expect(sessionsChanged).not.toHaveBeenCalled();

  await runtime.createSession(target.agentId);
  expect(sessionsChanged).toHaveBeenCalledTimes(1);
  expect(sessionsChanged).toHaveBeenLastCalledWith(target.agentId);
  await runtime.deleteSession(target);
  expect(sessionsChanged).toHaveBeenCalledTimes(2);
  expect(sessionsChanged).toHaveBeenLastCalledWith(target.agentId);
  const conversation = runtime.observe(target);
  await conversation.refresh();
  await conversation.send('accepted');
  expect(sessionsChanged).toHaveBeenCalledTimes(3);
  expect(sessionsChanged).toHaveBeenLastCalledWith(target.agentId);
  submit.mockResolvedValueOnce('unknown');
  await conversation.send('unknown');
  expect(sessionsChanged).toHaveBeenCalledTimes(4);
  expect(sessionsChanged).toHaveBeenLastCalledWith(target.agentId);
  submit.mockResolvedValueOnce('rejected');
  await conversation.send('rejected', true);
  submit.mockRejectedValueOnce(new TeamAgentError('offline'));
  await expect(conversation.send('offline', true)).rejects.toMatchObject({ code: 'offline' });
  expect(sessionsChanged).toHaveBeenCalledTimes(4);
  expect(directoryChanged).toHaveBeenCalledTimes(1);
  runtime.dispose();
});

it.each(['replace', 'dispose'] as const)('aborts all in-flight commands on %s', async (mode) => {
  const { runtime, connection, replace, submit } = fixture({
    ...idle,
    run: { id: 'run', state: 'running' },
    pending: [{ id: 'pending', requestId: 'run', kind: 'approval', text: 'Allow?' }],
    canStop: true,
    canRespond: true,
  });
  const signals: AbortSignal[] = [];
  const waitForAbort = <T>(signal: AbortSignal) => {
    signals.push(signal);
    return new Promise<T>((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  };
  const deleting = Promise.withResolvers<void>();
  connection.createSession.mockImplementation((_id, signal) => waitForAbort(signal));
  connection.deleteSession.mockImplementation((_target, signal) => {
    deleting.resolve();
    return waitForAbort(signal);
  });
  submit.mockImplementation((_target, _submission, signal) => waitForAbort(signal));
  connection.stop.mockImplementation((_target, _run, signal) => waitForAbort(signal));
  connection.respond.mockImplementation((_target, _id, _run, _reply, signal) =>
    waitForAbort(signal),
  );
  await runtime.refresh();
  const conversation = runtime.observe(target);
  await conversation.refresh();
  const settled = Promise.allSettled([
    runtime.createSession(target.agentId),
    runtime.deleteSession(target),
    conversation.send('hello'),
    conversation.stop(),
    conversation.respond('pending', 'run', { decision: 'allow' }),
  ]);
  await deleting.promise;
  expect(signals).toHaveLength(5);
  expect(signals.every((signal) => !signal.aborted)).toBe(true);
  if (mode === 'replace') replace({ ...connection, context: { ...connection.context, key: 'b' } });
  else runtime.dispose();
  expect(signals.every((signal) => signal.aborted)).toBe(true);
  expect((await settled).map(({ status }) => status)).toEqual(Array(5).fill('rejected'));
  runtime.dispose();
});

it('releases observation without sending remote cancellation', async () => {
  const { runtime, connection } = fixture({
    ...idle,
    run: { id: 'server-run', state: 'running' },
    canSend: false,
    canStop: true,
  });
  const conversation = runtime.observe(target);
  conversation.setActive(true);
  await conversation.refresh();
  conversation.setActive(false);
  conversation.dispose();
  expect(connection.stop).not.toHaveBeenCalled();
  runtime.dispose();
});

it('withdraws cached content and drafts when the directory explicitly denies access', async () => {
  const { runtime, connection } = fixture();
  await runtime.refresh();
  const conversation = runtime.observe(target);
  await conversation.refresh();
  const key = teamDraftKey('a', target);
  runtime.writeDraft(key, 'private draft');
  connection.listAgents.mockRejectedValueOnce(new TeamAgentError('not-visible', 403));
  await expect(runtime.refresh()).rejects.toMatchObject({ code: 'not-visible' });
  expect(runtime.getState().agents).toEqual([]);
  expect(conversation.getState()).toMatchObject({ phase: 'error', view: null });
  expect(runtime.readDraft(key)).toBe('');
  runtime.dispose();
});

it('rejects an expired pending request before calling the service', async () => {
  const { runtime, connection } = fixture({ ...idle, canRespond: true });
  const conversation = runtime.observe(target);
  await conversation.refresh();
  await expect(
    conversation.respond('expired', 'old-run', { decision: 'allow' }),
  ).rejects.toMatchObject({ code: 'not-visible' });
  expect(connection.respond).not.toHaveBeenCalled();
  runtime.dispose();
});

it('deduplicates loadOlder calls, retains view on failure, and settles cleanly when retired', async () => {
  const { runtime, connection, replace } = fixture({ ...idle, hasOlderMessages: true });
  const olderView: TeamChatView = {
    ...idle,
    hasOlderMessages: false,
    messages: [{ id: 'old', role: 'user', status: 'success', parts: [], tools: [] }],
  };
  const page = Promise.withResolvers<TeamChatView | null>();
  const loadOlder = jest.fn((_target: TeamSessionRef, _signal: AbortSignal) => page.promise);
  connection.readView.mockResolvedValue({ ...idle, hasOlderMessages: true });
  (connection as TeamAgentConnection).loadOlder = loadOlder;

  const conversation = runtime.observe(target);
  await conversation.refresh();
  const first = conversation.loadOlder();
  const second = conversation.loadOlder();
  expect(loadOlder).toHaveBeenCalledTimes(1);
  expect(conversation.getState().loadingOlder).toBe(true);

  page.resolve(olderView);
  await Promise.all([first, second]);
  expect(conversation.getState()).toMatchObject({ loadingOlder: false, view: olderView });
  await expect(conversation.loadOlder()).resolves.toBeUndefined();
  expect(loadOlder).toHaveBeenCalledTimes(1);

  connection.readView.mockResolvedValueOnce({ ...idle, hasOlderMessages: true });
  await conversation.refresh();
  loadOlder.mockRejectedValueOnce(new TeamAgentError('offline'));
  await expect(conversation.loadOlder()).rejects.toMatchObject({ code: 'offline' });
  expect(conversation.getState()).toMatchObject({
    phase: 'current',
    loadingOlder: false,
    view: { hasOlderMessages: true },
  });

  const pending = Promise.withResolvers<TeamChatView | null>();
  loadOlder.mockImplementationOnce((_target, signal) => {
    signal.addEventListener('abort', () => pending.reject(new TeamAgentError('retired')), {
      once: true,
    });
    return pending.promise;
  });
  const retiredAttempt = conversation.loadOlder();
  replace(null);
  await expect(retiredAttempt).rejects.toMatchObject({ code: 'retired' });
  expect(conversation.getState()).toMatchObject({ phase: 'retired', loadingOlder: false });
  runtime.dispose();
});

it('reads deferred tool part content and aborts cleanly on unsupported or disposal', async () => {
  const { runtime, connection } = fixture();
  const conversation = runtime.observe(target);
  await conversation.refresh();
  const ref = { key: '["10",0]', totalBytes: 12, encoding: 'text' as const };
  await expect(
    conversation.readPartContent(ref, new AbortController().signal),
  ).rejects.toMatchObject({ code: 'unsupported' });

  let observedSignal!: AbortSignal;
  (connection as TeamAgentConnection).readPartContent = jest.fn(async () => 'part body');
  await expect(conversation.readPartContent(ref, new AbortController().signal)).resolves.toBe(
    'part body',
  );

  (connection as TeamAgentConnection).readPartContent = jest.fn((_target, _ref, signal) => {
    observedSignal = signal;
    return new Promise<string>((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  });
  const pending = conversation.readPartContent(ref, new AbortController().signal);
  expect(observedSignal.aborted).toBe(false);
  runtime.dispose();
  expect(observedSignal.aborted).toBe(true);
  await expect(pending).rejects.toBeDefined();
});

it('aborts the active stream when older history is no longer visible', async () => {
  const running: TeamChatView = {
    ...idle,
    hasOlderMessages: true,
    run: { id: 'run', state: 'running' },
  };
  const { runtime, connection } = fixture(running);
  const stream = Promise.withResolvers<boolean>();
  connection.watch.mockReturnValueOnce(stream.promise);
  (connection as TeamAgentConnection).loadOlder = async () => {
    throw new TeamAgentError('not-visible', 403);
  };
  const conversation = runtime.observe(target);
  conversation.setActive(true);
  await conversation.refresh();

  const [, signal, snapshot] = connection.watch.mock.calls[0];
  expect(signal.aborted).toBe(false);
  await expect(conversation.loadOlder()).rejects.toMatchObject({ code: 'not-visible' });
  expect(signal.aborted).toBe(true);
  snapshot(running);
  expect(conversation.getState()).toMatchObject({
    phase: 'error',
    failure: 'not-visible',
    view: null,
    loadingOlder: false,
  });
  stream.resolve(false);
  runtime.dispose();
});

it.each(['complete', 'eof', 'offline'] as const)(
  'keeps the final reply when a settled run is followed by %s',
  async (ending) => {
    jest.useFakeTimers();
    const running: TeamChatView = { ...idle, run: { id: 'run', state: 'running' } };
    const settled: TeamChatView = { ...idle, run: { id: 'run', state: 'done' } };
    const finalView: TeamChatView = {
      ...settled,
      messages: [
        {
          id: 'reply',
          role: 'assistant',
          status: 'success',
          modelName: 'model',
          parts: [],
          tools: [],
        },
      ],
    };
    const { runtime, connection } = fixture(running);
    try {
      connection.readView.mockResolvedValueOnce(running).mockResolvedValue(finalView);
      connection.watch.mockImplementationOnce(async (_target, _signal, snapshot) => {
        snapshot(settled);
        if (ending === 'offline') throw new TeamAgentError('offline');
        if (ending === 'complete') snapshot(finalView);
        return ending === 'complete';
      });
      const conversation = runtime.observe(target);
      conversation.setActive(true);
      await conversation.refresh();
      await jest.advanceTimersByTimeAsync(0);

      expect(conversation.getState()).toMatchObject({ phase: 'current', view: finalView });
      expect(connection.readView).toHaveBeenCalledTimes(ending === 'complete' ? 1 : 2);
      expect(connection.watch).toHaveBeenCalledTimes(1);
    } finally {
      runtime.dispose();
      jest.useRealTimers();
    }
  },
);

it('recovers a missing final event even when a refresh predates the last stream update', async () => {
  jest.useFakeTimers();
  const running: TeamChatView = { ...idle, run: { id: 'run', state: 'running' } };
  const { runtime, connection } = fixture(running);
  try {
    const stream = Promise.withResolvers<boolean>();
    connection.watch.mockReturnValueOnce(stream.promise);
    const conversation = runtime.observe(target);
    conversation.setActive(true);
    await conversation.refresh();

    const stale = Promise.withResolvers<TeamChatView>();
    const settled: TeamChatView = { ...idle, run: { id: 'run', state: 'done' } };
    const finalView: TeamChatView = {
      ...settled,
      messages: [{ id: 'reply', role: 'assistant', status: 'success', parts: [], tools: [] }],
    };
    connection.readView.mockReturnValueOnce(stale.promise).mockResolvedValueOnce(finalView);
    const refreshing = conversation.refresh();
    connection.watch.mock.calls[0][2](settled);
    stream.resolve(false);
    await jest.advanceTimersByTimeAsync(0);
    stale.resolve(running);
    await refreshing;
    await jest.advanceTimersByTimeAsync(0);

    expect(conversation.getState().view).toEqual(finalView);
    expect(connection.watch).toHaveBeenCalledTimes(1);
  } finally {
    runtime.dispose();
    jest.useRealTimers();
  }
});

it('reconciles and reconnects after clean stream endings without publishing an error', async () => {
  jest.useFakeTimers();
  const { runtime, connection } = fixture({ ...idle, run: { id: 'run', state: 'running' } });
  try {
    const hold = Promise.withResolvers<boolean>();
    const timeout = () =>
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 45_000));
    connection.watch
      .mockResolvedValueOnce(false)
      .mockImplementationOnce(timeout)
      .mockImplementationOnce(timeout)
      .mockReturnValueOnce(hold.promise);
    const conversation = runtime.observe(target);
    const phases: string[] = [];
    conversation.subscribe(() => phases.push(conversation.getState().phase));
    conversation.setActive(true);
    await conversation.refresh();

    expect(connection.watch).toHaveBeenCalledTimes(1);
    expect(connection.readView).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1000);
    expect(connection.watch).toHaveBeenCalledTimes(2);
    expect(connection.readView).toHaveBeenCalledTimes(2);

    for (const calls of [3, 4]) {
      await jest.advanceTimersByTimeAsync(45_999);
      expect(connection.watch).toHaveBeenCalledTimes(calls - 1);
      await jest.advanceTimersByTimeAsync(1);
      expect(connection.readView).toHaveBeenCalledTimes(calls);
      expect(connection.watch).toHaveBeenCalledTimes(calls);
    }
    expect(phases).toEqual(Array(4).fill('current'));
    hold.resolve(false);
  } finally {
    runtime.dispose();
    jest.useRealTimers();
  }
});

it.each(['listSessions', 'readDetail', 'readPartContent'] as const)(
  'detaches the caller abort listener when %s completes',
  async (operation) => {
    const { runtime, connection } = fixture();
    (connection as TeamAgentConnection).readPartContent = async () => 'part';
    const conversation = runtime.observe(target);
    const { signal } = new AbortController();
    const add = jest.spyOn(signal, 'addEventListener');
    const remove = jest.spyOn(signal, 'removeEventListener');
    try {
      if (operation === 'readPartContent') {
        await conversation.readPartContent(
          { key: '["10",0]', totalBytes: 4, encoding: 'text' },
          signal,
        );
      } else {
        await runtime[operation](target.agentId, signal);
      }
      expect(add).toHaveBeenCalledTimes(1);
      const [type, listener] = add.mock.calls[0];
      expect(type).toBe('abort');
      expect(remove).toHaveBeenCalledWith('abort', listener);
    } finally {
      runtime.dispose();
      add.mockRestore();
      remove.mockRestore();
    }
  },
);

it('releases a session cache when its last observer leaves unless a submission is uncertain', async () => {
  const { runtime, connection, submit } = fixture();
  const first = runtime.observe(target);
  const last = runtime.observe(target);
  first.dispose();
  expect(connection.releaseSession).not.toHaveBeenCalled();
  last.dispose();
  expect(connection.releaseSession).toHaveBeenCalledTimes(1);
  expect(connection.releaseSession).toHaveBeenCalledWith(target);

  submit.mockResolvedValueOnce('unknown');
  const uncertain = runtime.observe(target);
  await uncertain.refresh();
  await expect(uncertain.send('hello')).resolves.toBe('unknown');
  uncertain.dispose();
  expect(connection.releaseSession).toHaveBeenCalledTimes(1);
  runtime.dispose();
  expect(connection.releaseSession).toHaveBeenCalledTimes(2);
  expect(connection.releaseSession).toHaveBeenLastCalledWith(target);
});

it('does not block listSessions behind pending portrait downloads', async () => {
  const { runtime, connection } = fixture();
  const agents = Array.from({ length: 6 }, (_, index) => ({
    id: `agent-${index}`,
    name: `Agent ${index}`,
    canCreateSession: true,
    portraitKey: `${index + 1}`,
  }));
  const pendingPortraits: PromiseWithResolvers<string | undefined>[] = [];
  connection.listAgents.mockResolvedValue(agents);
  connection.readPortrait.mockImplementation(() => {
    const deferred = Promise.withResolvers<string | undefined>();
    pendingPortraits.push(deferred);
    return deferred.promise;
  });

  await runtime.refresh();
  expect(connection.readPortrait).toHaveBeenCalled();

  const sessions = await runtime.listSessions('agent-0', new AbortController().signal);
  expect(sessions).toEqual([{ ...target, canDelete: true }]);

  for (const deferred of pendingPortraits) deferred.resolve(undefined);
  runtime.dispose();
});

it('preserves unchanged message object references across installView snapshots', async () => {
  const firstMessage = {
    id: 'm1',
    role: 'user' as const,
    status: 'success' as const,
    parts: [{ id: 'm1:0', type: 'text' as const, text: 'Hello', state: 'done' as const }],
    tools: [],
  };
  const { runtime, connection } = fixture({
    ...idle,
    messages: [firstMessage],
  });
  const conversation = runtime.observe(target);
  await conversation.refresh();
  const initialRef = conversation.getState().view?.messages[0];

  connection.readView.mockResolvedValueOnce({
    ...idle,
    messages: [structuredClone(firstMessage)],
  });
  await conversation.refresh();
  expect(conversation.getState().view?.messages[0]).toBe(initialRef);

  connection.readView.mockResolvedValueOnce({
    ...idle,
    messages: [firstMessage],
  });
  await conversation.refresh();
  expect(conversation.getState().view?.messages[0]).toBe(initialRef);
  runtime.dispose();
});

it('seeds a freshly created session only when creation confirms sendability, and skips duplicate read on first setActive', async () => {
  const { runtime, connection } = fixture();
  await runtime.refresh();

  // Without canSendInitial, observe starts in loading so preflight refresh still runs.
  connection.createSession.mockResolvedValueOnce({
    agentId: target.agentId,
    sessionId: 'unconfirmed-session',
    canDelete: false,
  });
  const unconfirmed = await runtime.createSession(target.agentId);
  const unconfirmedConv = runtime.observe(unconfirmed);
  expect(unconfirmedConv.getState()).toMatchObject({ phase: 'loading', view: null });
  unconfirmedConv.dispose();

  connection.createSession.mockResolvedValueOnce({
    ...target,
    canDelete: true,
    canSendInitial: true,
  });
  const created = await runtime.createSession(target.agentId);
  const conversation = runtime.observe(created);
  expect(conversation.getState()).toMatchObject({
    phase: 'current',
    view: { messages: [], run: null, canSend: true },
  });

  const runningView: TeamChatView = {
    messages: [
      {
        id: 'u-1',
        role: 'user',
        requestId: 'req-1',
        status: 'success',
        parts: [{ id: 'u-1:0', type: 'text', text: 'hello', state: 'done' }],
        tools: [],
      },
    ],
    run: { id: 'req-1', state: 'running' },
    pending: [],
    canSend: false,
    canStop: true,
    canRespond: false,
  };
  const postSendRead = Promise.withResolvers<TeamChatView>();
  connection.readView.mockReturnValueOnce(postSendRead.promise);
  const stream = Promise.withResolvers<boolean>();
  connection.watch.mockReturnValueOnce(stream.promise);

  await expect(conversation.send('hello', false, 'req-1')).resolves.toBe('accepted');
  expect(conversation.getState().pendingSubmission).toEqual({
    requestId: 'req-1',
    input: 'hello',
  });
  expect(connection.readView).toHaveBeenCalledTimes(1);

  postSendRead.resolve(runningView);
  await Promise.resolve();
  await Promise.resolve();
  expect(conversation.getState().pendingSubmission).toBeUndefined();

  // Activating the handed-off conversation after the post-send read already settled opens SSE
  // directly without issuing a duplicate GET.
  conversation.setActive(true);
  expect(connection.readView).toHaveBeenCalledTimes(1);
  expect(connection.watch).toHaveBeenCalledTimes(1);

  // Subsequent background → foreground transitions still refresh to catch up missed events.
  conversation.setActive(false);
  connection.readView.mockResolvedValueOnce(runningView);
  conversation.setActive(true);
  expect(connection.readView).toHaveBeenCalledTimes(2);

  stream.resolve(true);
  conversation.dispose();
  runtime.dispose();
});

it('tracks pendingSubmission, avoids matching prior identical turns, and clears on failure or settlement', async () => {
  const priorUser = {
    id: 'u-old',
    role: 'user' as const,
    status: 'success' as const,
    parts: [{ id: 'u-old:0', type: 'text' as const, text: 'hello', state: 'done' as const }],
    tools: [],
  };
  const baseView: TeamChatView = { ...idle, messages: [priorUser] };
  const { runtime, connection, submit } = fixture(baseView);
  const conversation = runtime.observe(target);
  await conversation.refresh();

  const pendingSubmit = Promise.withResolvers<TeamSubmitResult>();
  submit.mockReturnValueOnce(pendingSubmit.promise);
  const sending = conversation.send('hello', false, 'req-2');
  expect(conversation.getState()).toMatchObject({
    submitting: true,
    pendingSubmission: { requestId: 'req-2', input: 'hello' },
  });

  // A read containing only the old identical message must not clear the new pending submission.
  connection.readView.mockResolvedValueOnce(baseView);
  await conversation.refresh();
  expect(conversation.getState().pendingSubmission).toEqual({
    requestId: 'req-2',
    input: 'hello',
  });

  // Accepting supersedes in-flight pre-send reads and keeps pendingSubmission until a new user
  // message or terminal run arrives.
  const postRead = Promise.withResolvers<TeamChatView>();
  connection.readView.mockReturnValueOnce(postRead.promise);
  pendingSubmit.resolve('accepted');
  await expect(sending).resolves.toBe('accepted');
  expect(conversation.getState()).toMatchObject({
    submitting: false,
    pendingSubmission: { requestId: 'req-2', input: 'hello' },
  });

  // Running view without the new user message still retains pendingSubmission.
  postRead.resolve({ ...baseView, run: { id: 'req-2', state: 'running' }, canSend: false });
  await Promise.resolve();
  await Promise.resolve();
  expect(conversation.getState().pendingSubmission).toEqual({
    requestId: 'req-2',
    input: 'hello',
  });

  // Once the new user message arrives (even without requestId), pendingSubmission clears.
  connection.readView.mockResolvedValueOnce({
    ...baseView,
    messages: [
      priorUser,
      {
        id: 'u-new',
        role: 'user',
        status: 'success',
        parts: [{ id: 'u-new:0', type: 'text', text: 'hello', state: 'done' }],
        tools: [],
      },
    ],
    run: { id: 'req-2', state: 'running' },
    canSend: false,
  });
  await conversation.refresh();
  expect(conversation.getState().pendingSubmission).toBeUndefined();

  // Rejected, unknown, and thrown sends immediately clear pendingSubmission.
  connection.readView.mockResolvedValue(idle);
  await conversation.refresh();
  submit.mockResolvedValueOnce('rejected');
  await expect(conversation.send('reject me')).resolves.toBe('rejected');
  expect(conversation.getState().pendingSubmission).toBeUndefined();

  submit.mockResolvedValueOnce('unknown');
  await expect(conversation.send('uncertain')).resolves.toBe('unknown');
  expect(conversation.getState().pendingSubmission).toBeUndefined();

  submit.mockRejectedValueOnce(new TeamAgentError('offline'));
  await expect(conversation.send('retry', true)).rejects.toMatchObject({ code: 'offline' });
  expect(conversation.getState().pendingSubmission).toBeUndefined();

  conversation.dispose();
  runtime.dispose();
});

it('keeps pendingSubmission and post-send read intact during concurrent loadOlder pagination', async () => {
  const existingUser = {
    id: 'u-current',
    role: 'user' as const,
    status: 'success' as const,
    parts: [{ id: 'u-current:0', type: 'text' as const, text: 'other', state: 'done' as const }],
    tools: [],
  };
  const olderSameText = {
    id: 'u-older',
    role: 'user' as const,
    requestId: 'older-req',
    status: 'success' as const,
    parts: [{ id: 'u-older:0', type: 'text' as const, text: 'continue', state: 'done' as const }],
    tools: [],
  };
  const baseView: TeamChatView = {
    ...idle,
    hasOlderMessages: true,
    messages: [existingUser],
  };
  const { runtime, connection, submit } = fixture(baseView);
  const olderPage = Promise.withResolvers<TeamChatView | null>();
  (connection as TeamAgentConnection).loadOlder = jest.fn(() => olderPage.promise);

  const conversation = runtime.observe(target);
  await conversation.refresh();

  const submitDeferred = Promise.withResolvers<TeamSubmitResult>();
  submit.mockReturnValueOnce(submitDeferred.promise);
  const postSendRead = Promise.withResolvers<TeamChatView>();
  connection.readView.mockReturnValueOnce(postSendRead.promise);

  const loadingOlder = conversation.loadOlder();
  const sending = conversation.send('continue', false, 'req-new');

  // Accept send so post-send read is in-flight before loadOlder resolves.
  submitDeferred.resolve('accepted');
  await expect(sending).resolves.toBe('accepted');
  expect(conversation.getState().pendingSubmission).toEqual({
    requestId: 'req-new',
    input: 'continue',
  });

  // Older page resolves with a stale idle run and a prepended message containing the same text.
  olderPage.resolve({
    ...idle,
    hasOlderMessages: false,
    messages: [olderSameText, existingUser],
  });
  await loadingOlder;
  expect(conversation.getState().pendingSubmission).toEqual({
    requestId: 'req-new',
    input: 'continue',
  });

  // The post-send read was not dropped by loadOlder and now settles the running turn.
  postSendRead.resolve({
    ...idle,
    canSend: false,
    canStop: true,
    run: { id: 'req-new', state: 'running' },
    messages: [
      olderSameText,
      existingUser,
      {
        id: 'u-new',
        role: 'user',
        requestId: 'req-new',
        status: 'success',
        parts: [{ id: 'u-new:0', type: 'text', text: 'continue', state: 'done' }],
        tools: [],
      },
    ],
  });
  await Promise.resolve();
  await Promise.resolve();
  expect(conversation.getState().pendingSubmission).toBeUndefined();
  expect(conversation.getState().view?.run).toEqual({ id: 'req-new', state: 'running' });

  conversation.dispose();
  runtime.dispose();
});

it('aborts an in-flight pre-send read when submit is accepted and always refreshes previously activated sessions on resume', async () => {
  const { runtime, connection, submit } = fixture();
  const conversation = runtime.observe(target);
  conversation.setActive(true);
  await conversation.refresh();

  // Start a slow pre-send refresh whose signal must be aborted when send accepts.
  let staleSignal!: AbortSignal;
  const staleRead = Promise.withResolvers<TeamChatView>();
  connection.readView.mockImplementationOnce((_target, signal) => {
    staleSignal = signal;
    return staleRead.promise;
  });
  const staleRefresh = conversation.refresh().catch(() => {});
  expect(staleSignal.aborted).toBe(false);

  // Move to background while sending on this already-activated session.
  conversation.setActive(false);
  const postSendView: TeamChatView = { ...idle, run: { id: 'req-bg', state: 'done' } };
  connection.readView.mockResolvedValueOnce(postSendView);
  submit.mockResolvedValueOnce('accepted');
  await expect(conversation.send('bg send', false, 'req-bg')).resolves.toBe('accepted');
  expect(staleSignal.aborted).toBe(true);
  await Promise.resolve();
  await Promise.resolve();
  staleRead.resolve(idle);
  await staleRefresh;

  // Returning to foreground on a previously activated session MUST still refresh from the server.
  const resumeView: TeamChatView = {
    ...idle,
    messages: [
      {
        id: 'u-other-device',
        role: 'user',
        status: 'success',
        parts: [{ id: 'u-other-device:0', type: 'text', text: 'from desktop', state: 'done' }],
        tools: [],
      },
    ],
  };
  connection.readView.mockResolvedValueOnce(resumeView);
  const callsBeforeResume = connection.readView.mock.calls.length;
  conversation.setActive(true);
  expect(connection.readView).toHaveBeenCalledTimes(callsBeforeResume + 1);
  await Promise.resolve();
  await Promise.resolve();
  expect(conversation.getState().view?.messages.map((m) => m.id)).toEqual(['u-other-device']);

  conversation.dispose();
  runtime.dispose();
});

it('notifies draft subscribers, guards deleted/withdrawn drafts, preserves newly typed text on accept, and strips only restored unknown prefixes', async () => {
  const { runtime, connection, submit } = fixture();
  await runtime.refresh();
  const draftKey = teamDraftKey('a', target);
  const observedDrafts: string[] = [];
  const unsubscribe = runtime.subscribeDraft(draftKey, () => {
    observedDrafts.push(runtime.readDraft(draftKey));
  });

  const conversation = runtime.observe(target);
  await conversation.refresh();

  // Optimistic send: composer cleared draft, user immediately types identical text while in-flight.
  const pendingAccept = Promise.withResolvers<TeamSubmitResult>();
  submit.mockReturnValueOnce(pendingAccept.promise);
  runtime.writeDraft(draftKey, '');
  const sending = conversation.send('same', false, 'req-same');
  runtime.writeDraft(draftKey, 'same');
  pendingAccept.resolve('accepted');
  await expect(sending).resolves.toBe('accepted');
  expect(runtime.readDraft(draftKey)).toBe('same');

  // Unknown send restored ahead of newly typed text ("A\nB"): late confirmation strips only "A\n".
  submit.mockResolvedValueOnce('unknown');
  runtime.writeDraft(draftKey, '');
  await expect(conversation.send('A', false, 'req-unk')).resolves.toBe('unknown');
  runtime.writeDraft(draftKey, 'A\nB');
  connection.readView.mockResolvedValueOnce({
    ...idle,
    run: { id: 'req-unk', state: 'running' },
    canSend: false,
  });
  await conversation.refresh();
  expect(runtime.readDraft(draftKey)).toBe('B');
  expect(observedDrafts.at(-1)).toBe('B');

  // Deleted session rejects late draft resurrection.
  await runtime.deleteSession(target);
  runtime.writeDraft(draftKey, 'resurrected');
  expect(runtime.readDraft(draftKey)).toBe('');

  unsubscribe();
  conversation.dispose();
  runtime.dispose();
});
