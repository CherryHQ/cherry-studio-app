import type { InteractionForm } from '@/shared/contracts/interaction';
import type {
  RemoteAgentSource,
  RemoteSessionSnapshot,
  RemoteSourceState,
} from '@/shared/contracts/remoteAgent';
import { FileEntryIdSchema } from '@/shared/data/types/file';

import { createConversationReferences } from '../../conversationState';
import { remoteInput } from '../createRemoteConversationSession';
import { createRemoteConversationSource } from '../createRemoteConversationSource';
import type { DraftId, MessageRef } from '../remoteContracts';

const signal = () => new AbortController().signal;
const session = {
  id: 's',
  agentId: 'a',
  workspaceId: 'w',
  title: 'Conversation',
  updatedAt: '2026-09-22T00:00:00.000Z',
  historyVersion: '1',
};
const message = (id: string) => ({
  id,
  version: '1',
  role: 'assistant' as const,
  state: 'success' as const,
  parts: [
    {
      id: `${id}:text`,
      kind: 'text' as const,
      text: id,
      complete: true,
      state: 'completed' as const,
    },
  ],
});
function fixture(scope = 'scope', binding = 'binding') {
  let state: RemoteSourceState = { status: 'ready' };
  const states = new Set<() => void>();
  const operationListeners = new Set<() => void>();
  let observer: ((value: RemoteSessionSnapshot) => void) | undefined;
  const unobserve = jest.fn();
  const remote: RemoteAgentSource = {
    scope,
    draftScope: binding,
    getState: () => state,
    getDispatch: () => undefined,
    subscribeState: (listener) => {
      states.add(listener);
      return () => {
        states.delete(listener);
      };
    },
    listAgents: jest.fn(async () => ({ items: [{ id: 'a', name: 'Agent', emoji: '🧑🏽‍💻' }] })),
    listModels: jest.fn(async () => ({ items: [] })),
    listWorkspaces: jest.fn(async () => ({ items: [{ id: 'w', name: 'Workspace' }] })),
    listSessions: jest.fn(async () => ({ items: [session] })),
    tasks: {
      list: jest.fn(async () => ({ items: [] })),
      listSessions: jest.fn(async () => ({ items: [session] })),
      listRuns: jest.fn(async () => ({ items: [] })),
    },
    peekSession: jest.fn(() => undefined),
    subscribeReads: jest.fn(() => () => undefined),
    readSession: jest.fn(async () => session),
    observe: jest.fn((_id, listener) => {
      observer = listener;
      return unobserve;
    }),
    history: jest.fn(async (_id, _version, cursor) =>
      cursor
        ? { items: [message('m1')] }
        : { items: [message('m3'), message('m2')], next: 'older' },
    ),
    historyIndex: jest.fn(async (_id, _version, cursor, _signal, previews) =>
      cursor
        ? {
            items: [
              { id: 'm1', role: 'user' as const, preview: previews ? 'Older prompt' : undefined },
            ],
          }
        : {
            items: [
              { id: 'm3', role: 'user' as const, preview: previews ? 'Recent prompt' : undefined },
              { id: 'm2', role: 'assistant' as const },
            ],
            next: 'older',
            userTurnCount: 2,
          },
    ),
    readResource: jest.fn(async () => ({ kind: 'text' as const, text: '{"input":true}' })),
    start: jest.fn(async (input) => ({
      ...input,
      id: 'start',
      status: 'pending' as const,
      sessionId: 'created',
    })),
    send: jest.fn(async () => ({
      id: 'send',
      kind: 'send' as const,
      status: 'pending' as const,
      sessionId: 's',
    })),
    cancel: jest.fn(async () => ({
      id: 'cancel',
      kind: 'cancel' as const,
      status: 'applied' as const,
    })),
    respond: jest.fn(async () => ({
      id: 'respond',
      kind: 'respond' as const,
      status: 'applied' as const,
    })),
    getCommands: () => [],
    getStarts: () => [],
    subscribeOperations: (listener) => {
      operationListeners.add(listener);
      return () => {
        operationListeners.delete(listener);
      };
    },
    discard: jest.fn(),
    release: jest.fn(),
    dispose: jest.fn(),
  };
  const source = createRemoteConversationSource('pc', remote);
  const snapshot: RemoteSessionSnapshot = {
    session,
    current: true,
    messages: [],
    executions: [],
    interactions: [],
    sendTarget: 'idle-1',
  };
  return {
    source,
    remote,
    snapshot,
    unobserve,
    publish: (value = snapshot) => observer?.(value),
    publishOperations: () => {
      for (const listener of operationListeners) listener();
    },
    setState: (next: RemoteSourceState) => {
      state = next;
      for (const listener of states) listener();
    },
  };
}
const address = { source: { kind: 'desktop' as const, connectionId: 'pc' }, sessionId: 's' };

it('independently admits send and cancel when the desktop provides both targets', async () => {
  const test = fixture();
  const request = signal();
  const handle = await test.source.openSession(address, request);
  expect(test.remote.readSession).toHaveBeenCalledWith(address.sessionId, request);
  const release = handle.activate();
  const input = { parts: [{ type: 'text' as const, text: 'Explain this result' }] };
  const executions = [{ id: 'run', state: 'running' as const, cancelTarget: 'cancel-run' }];
  test.publish({
    ...test.snapshot,
    executions,
    sendTarget: undefined,
  });
  const busy = handle.state.getSnapshot().actions.send!;
  expect(busy.availability).toEqual({ state: 'disabled', reason: 'busy' });
  expect(handle.state.getSnapshot().executions[0]?.cancel?.availability.state).toBe('enabled');
  await expect(busy.execute(input)).resolves.toMatchObject({ state: 'rejected' });
  expect(test.remote.send).not.toHaveBeenCalled();
  test.publish({ ...test.snapshot, executions, sendTarget: 'task-session-idle' });
  const ready = handle.state.getSnapshot();
  const send = ready.actions.send!;
  expect(ready.executions[0]?.cancel?.availability.state).toBe('enabled');
  expect(send.availability.state).toBe('enabled');
  await expect(send.execute(input)).resolves.toMatchObject({ state: 'pending' });
  expect(test.remote.send).toHaveBeenCalledWith(
    'task-session-idle',
    'Explain this result',
    undefined,
  );
  expect(test.remote.start).not.toHaveBeenCalled();
  release();
  handle.dispose();
  test.source.dispose();
});

it('exposes a deferred Desktop form and forwards its dynamic response to the bound interaction', async () => {
  const test = fixture();
  const form: InteractionForm = {
    version: 1,
    formType: 'approval',
    title: 'Allow access?',
    actions: [{ id: 'once', label: 'Allow once', tone: 'primary', submitMode: 'always' }],
  };
  jest.mocked(test.remote.readResource).mockResolvedValue({ kind: 'interaction-form', form });
  const handle = await test.source.openSession(address, signal());
  const release = handle.activate();
  test.publish({
    ...test.snapshot,
    interactions: [
      {
        id: 'interaction',
        executionId: 'run',
        title: 'Access request',
        kind: 'decision',
        toolName: 'desktop_configure',
        hasForm: true,
        state: 'pending',
        input: 'scoped-form-resource',
        respondTarget: 'bound-target',
      },
    ],
  });
  const interaction = handle.state.getSnapshot().interactions[0];
  expect(interaction).toMatchObject({ hasForm: true, toolName: 'desktop_configure' });
  expect(test.remote.readResource).not.toHaveBeenCalled();
  if (interaction.input.kind !== 'deferred') throw new Error('Expected a deferred form');
  await expect(interaction.input.read(signal())).resolves.toEqual({
    kind: 'interaction-form',
    form,
  });
  expect(test.remote.readResource).toHaveBeenCalledWith('scoped-form-resource', expect.anything());
  const response = { kind: 'submit' as const, actionId: 'once', values: { reason: 'Reviewed' } };
  await expect(interaction.respond!.execute(response)).resolves.toMatchObject({ state: 'applied' });
  expect(test.remote.respond).toHaveBeenCalledWith('bound-target', response);
  release();
  handle.dispose();
  test.source.dispose();
});

it('keeps task-run cursors scoped to their task and separate from task-session cursors', async () => {
  const test = fixture();
  const run = {
    id: 'run-1',
    status: 'completed' as const,
    scheduledAt: '2026-12-17T08:00:00.000Z',
    summary: 'Done',
  };
  jest.mocked(test.remote.tasks.listRuns).mockResolvedValue({ items: [run], next: 'run-next' });
  const page = await test.source.tasks.listRuns('task', undefined, signal());
  expect(page.items).toEqual([run]);
  await expect(test.source.tasks.listRuns('other-task', page.next, signal())).rejects.toMatchObject(
    { failure: { code: 'invalid-input' } },
  );
  await expect(test.source.tasks.listSessions('task', page.next, signal())).rejects.toMatchObject({
    failure: { code: 'invalid-input' },
  });
  expect(test.remote.tasks.listRuns).toHaveBeenCalledTimes(1);
  test.source.dispose();
});

it('keeps task-session cursors scoped to their task and separate from ordinary conversation cursors', async () => {
  const test = fixture();
  jest.mocked(test.remote.tasks.listSessions).mockResolvedValue({ items: [session], next: 'next' });
  const page = await test.source.tasks.listSessions('task', undefined, signal());
  expect(page.items[0]).toMatchObject({ ref: address, title: session.title });
  await expect(
    test.source.tasks.listSessions('other-task', page.next, signal()),
  ).rejects.toMatchObject({ failure: { code: 'invalid-input' } });
  await expect(test.source.catalog.listSessions({}, page.next, signal())).rejects.toMatchObject({
    failure: { code: 'invalid-input' },
  });
  expect(test.remote.tasks.listSessions).toHaveBeenCalledTimes(1);
  test.source.dispose();
});

it('rejects task catalog reads after its frontend source is disposed', async () => {
  const test = fixture();
  const tasks = test.source.tasks;
  test.source.dispose();
  await expect(tasks.list(undefined, signal())).rejects.toMatchObject({
    failure: { code: 'retired' },
  });
  await expect(tasks.listSessions('task', undefined, signal())).rejects.toMatchObject({
    failure: { code: 'retired' },
  });
  expect(test.remote.tasks.list).not.toHaveBeenCalled();
  expect(test.remote.tasks.listSessions).not.toHaveBeenCalled();
});

it('opens without observing, disables send until synchronized, and releases observation without cancelling execution', async () => {
  const test = fixture();
  const session = await test.source.openSession(address, signal());
  expect(test.remote.observe).not.toHaveBeenCalled();
  expect(session.state.getSnapshot().actions.send?.availability).toEqual({
    state: 'disabled',
    reason: 'synchronizing',
  });
  const release = session.activate();
  test.publish();
  expect(session.state.getSnapshot().actions.send?.availability.state).toBe('enabled');
  const result = await session.state
    .getSnapshot()
    .actions.send!.execute({ parts: [{ type: 'text', text: 'hello' }] });
  expect(result.state).toBe('pending');
  release();
  expect(test.unobserve).toHaveBeenCalledTimes(1);
  expect(test.remote.cancel).not.toHaveBeenCalled();
  test.source.dispose();
});

it('rejects retired callbacks and local-only input before crossing the remote boundary', async () => {
  const test = fixture();
  const session = await test.source.openSession(address, signal());
  session.activate();
  test.publish();
  const send = session.state.getSnapshot().actions.send!;
  const unsupported = await send.execute({
    parts: [{ type: 'text', text: 'hello' }],
    reasoningEffort: 'high',
  });
  expect(unsupported).toMatchObject({ state: 'rejected', failure: { code: 'unsupported' } });
  expect(test.remote.send).not.toHaveBeenCalled();
  test.source.dispose();
  await expect(send.execute({ parts: [{ type: 'text', text: 'hello' }] })).resolves.toMatchObject({
    state: 'rejected',
    failure: { code: 'retired' },
  });
});

it('pins a history window and prepares a complete chronological selection before export', async () => {
  const test = fixture();
  const session = await test.source.openSession(address, signal());
  const window = await session.history.openLatest(signal());
  expect(window.initial.items.map((item) => item.key)).toEqual(['m2', 'm3']);
  const older = await window.read(window.initial.older!, signal());
  const prepared = await session.history.prepareSelection(
    [window.initial.items[1].key, older.items[0].key],
    signal(),
  );
  expect(prepared.messages.map((item) => item.id)).toEqual(['m1', 'm3']);
  expect(jest.mocked(test.remote.history).mock.calls.every((call) => call[1] === '1')).toBe(true);
  test.setState({ status: 'offline' });
  expect(prepared.messages[0].parts[0]).toMatchObject({ text: 'm1' });
  window.dispose();
  await expect(window.read(window.initial.older!, signal())).rejects.toMatchObject({
    failure: { code: 'cancelled' },
  });
  test.source.dispose();
});

it('reads one directory page at a time and jumps using its position without loading newer bodies', async () => {
  const test = fixture();
  const session = await test.source.openSession(address, signal());
  const first = await session.history.readTurns!(undefined, signal());
  expect(first.items.map((item) => item.preview)).toEqual(['Recent prompt']);
  expect(first.totalCount).toBe(2);
  expect(test.remote.historyIndex).toHaveBeenCalledTimes(1);
  const older = await session.history.readTurns!(first.next, signal());
  expect(older.items.map((item) => item.preview)).toEqual(['Older prompt']);
  expect(older.totalCount).toBeUndefined();
  expect(test.remote.history).not.toHaveBeenCalled();
  const messageRef = createConversationReferences(
    session.scope,
    address.sessionId,
  ).issue<MessageRef>('message', 'm1');
  const window = await session.history.openAround!(messageRef, signal(), older.items[0].position);
  expect(window.initial.items.map((item) => item.key)).toEqual(['m1']);
  expect(window.initial.older).toBeUndefined();
  expect(test.remote.historyIndex).toHaveBeenCalledTimes(2);
  expect(test.remote.history).toHaveBeenCalledWith('s', '1', 'older', expect.anything());
  expect(test.remote.history).toHaveBeenCalledTimes(1);
  const newer = await window.read(window.initial.newer!, signal());
  expect(newer.items.map((item) => item.key)).toEqual(['m2', 'm3']);
  expect(newer.newer).toBeUndefined();
  expect(test.remote.history).toHaveBeenCalledTimes(2);
  window.dispose();
  test.source.dispose();
});

it('keeps rows for unchanged live views and history revisions so only changed messages re-render', async () => {
  const test = fixture();
  const session = await test.source.openSession(address, signal());
  session.activate();
  const settled = message('settled');
  const streaming = message('streaming');
  test.publish({ ...test.snapshot, messages: [settled, streaming] });
  const [first, growing] = session.state.getSnapshot().liveMessages;
  test.publish({ ...test.snapshot, messages: [settled, { ...streaming, parts: [] }] });
  expect(session.state.getSnapshot().liveMessages[0]).toBe(first);
  expect(session.state.getSnapshot().liveMessages[1]).not.toBe(growing);

  // A newer history version re-reads every page; unchanged revisions keep their rows.
  const before = await session.history.openLatest(signal());
  const after = await session.history.openLatest(signal());
  expect(after.initial.items).toEqual(before.initial.items);
  after.initial.items.forEach((item, index) => expect(item).toBe(before.initial.items[index]));
  jest.mocked(test.remote.history).mockResolvedValueOnce({
    items: [{ ...message('m3'), version: '2' }, message('m2')],
  });
  const revised = await session.history.openLatest(signal());
  expect(revised.initial.items[0]).toBe(before.initial.items[0]);
  expect(revised.initial.items[1]).not.toBe(before.initial.items[1]);
  test.source.dispose();
});

it('keeps an unsettled failure row while later snapshots repeat its execution', async () => {
  const test = fixture();
  const session = await test.source.openSession(address, signal());
  session.activate();
  const execution = {
    id: 'e',
    state: 'failed' as const,
    messageId: 'answer',
    failure: {
      message: 'Subscription required',
      retryable: false,
      failure: {
        version: 1 as const,
        reasonCode: 'permission' as const,
        source: { layer: 'provider' as const },
      },
    },
  };
  test.publish({ ...test.snapshot, executions: [execution] });
  const first = session.state.getSnapshot().executions[0].terminal?.message;
  expect(first).toMatchObject({ key: 'answer', state: 'error' });
  test.publish({ ...test.snapshot, messages: [message('other')], executions: [{ ...execution }] });
  expect(session.state.getSnapshot().executions[0].terminal?.message).toBe(first);
  test.source.dispose();
});

it('rejects cursors from a different scope', async () => {
  const left = fixture('left');
  const right = fixture('right');
  const a = await left.source.openSession(address, signal());
  const b = await right.source.openSession(address, signal());
  const windowA = await a.history.openLatest(signal());
  const windowB = await b.history.openLatest(signal());
  expect(() => windowB.read(windowA.initial.older!, signal())).toThrow('invalid-input');
  left.source.dispose();
  right.source.dispose();
});

it('binds workspaces to the selected Agent and never invents a default workspace for first send', async () => {
  const test = fixture();
  const agents = await test.source.catalog.listAgents(undefined, signal());
  const agent = agents.items[0].ref;
  const draft = await test.source.catalog.prepareDraft(
    { agent, draftId: 'draft' as DraftId },
    signal(),
  );
  expect(draft.state.getSnapshot().start.availability).toEqual({
    state: 'disabled',
    reason: 'workspace-required',
  });
  const workspaces = await test.source.catalog.listWorkspaces!(agent, undefined, signal());
  expect(test.remote.listWorkspaces).toHaveBeenCalledWith('a', undefined, expect.any(AbortSignal));
  const ready = await test.source.catalog.prepareDraft(
    { agent, workspace: workspaces.items[0].ref, draftId: 'draft-2' as DraftId },
    signal(),
  );
  await expect(
    ready.state.getSnapshot().start.execute({ parts: [{ type: 'text', text: 'hello' }] }),
  ).resolves.toMatchObject({ state: 'pending' });
  expect(test.remote.start).toHaveBeenCalledWith({
    draftId: 'draft-2',
    agentId: 'a',
    workspace: { kind: 'registered', id: 'w' },
    text: 'hello',
  });
  test.source.dispose();
});

it('stages the selected model and submits to the target retained by preupload after reopening', async () => {
  const test = fixture();
  test.remote.stageAttachments = jest.fn();
  const capabilities = {
    status: 'ready' as const,
    sessionModelSelection: true,
    preupload: true,
    attachments: true,
  };
  test.setState(capabilities);
  const { catalog } = test.source;
  const agent = (await catalog.listAgents(undefined, signal())).items[0].ref;
  const workspace = (await catalog.listWorkspaces!(agent, undefined, signal())).items[0].ref;
  const model = {
    providerId: 'provider',
    modelId: 'chosen',
    name: 'Display',
    providerName: 'Provider',
  };
  const id = 'draft' as DraftId;
  const draft = await catalog.prepareDraft({ agent, workspace, draftId: id, model }, signal());
  const target = {
    agentId: 'a',
    workspace: { kind: 'registered' as const, id: 'w' },
    model: { providerId: 'provider', modelId: 'chosen' },
  };
  const file = {
    fileEntryId: FileEntryIdSchema.parse('12345678-1234-4234-8234-123456789abc'),
    name: 'image.png',
    mediaType: 'image/png',
  };
  draft.state.getSnapshot().attachmentPreparation!.stage([file]);
  expect(test.remote.stageAttachments).toHaveBeenCalledWith('draft:draft', target, [file]);
  test.setState({ ...capabilities, sessionModelSelection: false });
  expect(draft.state.getSnapshot().start.availability).toEqual({
    state: 'disabled',
    reason: 'model-unavailable',
  });
  expect(draft.state.getSnapshot().attachmentPreparation).toBeUndefined();
  draft.dispose();
  test.setState({
    ...capabilities,
    attachmentDrafts: [
      {
        key: 'draft:draft',
        id: 'selection',
        draftTarget: target,
        sessionId: 'precreated',
        items: [{ ...file, attachmentId: 'f', sent: 1, total: 1, state: 'ready' }],
      },
    ],
  });
  const reopened = await catalog.prepareDraft({ agent, draftId: id }, signal());
  await reopened.state.getSnapshot().start.execute({
    parts: [
      { type: 'text', text: 'first' },
      {
        type: 'file',
        fileEntryId: file.fileEntryId,
        filename: file.name,
        mediaType: file.mediaType,
      },
    ],
  });
  expect(test.remote.start).toHaveBeenCalledWith({
    ...target,
    draftId: id,
    text: 'first',
    attachments: [file],
  });
  test.source.dispose();
});

it('offers a default-only fallback after a staged create is reconciled on an older desktop', async () => {
  const test = fixture();
  const agent = (await test.source.catalog.listAgents(undefined, signal())).items[0].ref;
  const model = { providerId: 'p', modelId: 'm' };
  const target = { agentId: 'a', workspace: { kind: 'system' as const }, model };
  const file = {
    fileEntryId: FileEntryIdSchema.parse('12345678-1234-4234-8234-123456789abc'),
    name: 'a.png',
    mediaType: 'image/png',
  };
  const staged = {
    key: 'draft:d',
    id: 'selection',
    draftTarget: target,
    items: [{ ...file, attachmentId: 'f', total: 2, sent: 0, state: 'failed' as const }],
  };
  const state = {
    status: 'ready' as const,
    attachments: true,
    preupload: true,
    sessionModelSelection: false,
  };
  test.remote.stageAttachments = jest.fn();
  test.setState({ ...state, attachmentDrafts: [staged] });
  const draft = await test.source.catalog.prepareDraft(
    { agent, model, draftId: 'd' as DraftId },
    signal(),
  );
  expect(draft.state.getSnapshot().attachmentPreparation?.reviseModel).toBeUndefined();
  expect(draft.state.getSnapshot().start.availability).toEqual({
    state: 'disabled',
    reason: 'synchronizing',
  });
  test.setState({ ...state, attachmentDrafts: [{ ...staged, canReviseModel: true }] });
  const recovered = draft.state.getSnapshot();
  expect(recovered.start.availability).toEqual({ state: 'disabled', reason: 'model-unavailable' });
  recovered.attachmentPreparation!.reviseModel!(undefined);
  expect(test.remote.stageAttachments).toHaveBeenCalledWith(
    'draft:d',
    { agentId: 'a', workspace: target.workspace },
    [file],
  );
  test.source.dispose();
});

it.each(['rejected', 'interrupted'] as const)(
  'offers an explicit default-only resend for a %s model-bearing first send after downgrade',
  async (status) => {
    const test = fixture();
    test.remote.getStarts = () => [
      {
        draftId: 'a',
        id: 'old',
        agentId: 'original',
        workspaceId: 'work',
        text: 'first',
        status,
        model: { providerId: 'p', modelId: 'm' },
        error: 'UPGRADE_REQUIRED',
      },
    ];
    test.setState({ status: 'ready', sessionModelSelection: false });
    const agent = (await test.source.catalog.listAgents(undefined, signal())).items[0].ref;
    const draft = await test.source.catalog.prepareDraft(
      { agent, draftId: 'b' as DraftId },
      signal(),
    );
    const fallback = draft.state.getSnapshot().undelivered!.resendWithModel!;
    expect(fallback.defaultOnly).toBe(true);
    expect(test.remote.start).not.toHaveBeenCalled();
    await fallback.execute(undefined);
    expect(test.remote.start).toHaveBeenCalledWith({
      agentId: 'original',
      workspace: { kind: 'registered', id: 'work' },
      text: 'first',
      draftId: 'b',
      replaceStartId: 'old',
    });
    expect(test.remote.listModels).not.toHaveBeenCalled();
    test.source.dispose();
  },
);

it('keeps a submitted draft busy and hands a created Session to its route', async () => {
  const test = fixture();
  const agent = (await test.source.catalog.listAgents(undefined, signal())).items[0].ref;
  const workspace = (await test.source.catalog.listWorkspaces!(agent, undefined, signal())).items[0]
    .ref;
  for (const status of ['pending', 'rejected'] as const) {
    test.remote.getStarts = () => [
      {
        id: 'start',
        draftId: 'draft',
        agentId: 'a',
        workspaceId: 'w',
        text: 'original',
        status,
        sessionId: 'created',
      },
    ];
    const draft = await test.source.catalog.prepareDraft(
      { agent, workspace, draftId: 'draft' as DraftId },
      signal(),
    );
    const state = draft.state.getSnapshot();
    expect(state.start.availability).toEqual({ state: 'disabled', reason: 'busy' });
    // A first send rejected after its Session exists belongs to that Session, not the draft.
    expect(state.undelivered).toBeUndefined();
    expect(test.source.hasSubmission('draft' as DraftId)).toBe(true);
    if (status === 'pending') expect(state.created).toBeUndefined();
    else {
      expect(state.created?.conversation).toEqual({
        source: test.source.ref,
        sessionId: 'created',
      });
      expect(state.created!.inputDraftId).toBeUndefined();
      state.created!.release();
      expect(test.remote.release).toHaveBeenCalledWith('start');
    }
    draft.dispose();
  }
  expect(test.remote.start).not.toHaveBeenCalled();
  test.source.dispose();
});

it.each(['TARGET_UNAVAILABLE', 'MODEL_UNAVAILABLE'])(
  'resends an adopted %s failure to the original target',
  async (error) => {
    const test = fixture('read-generation');
    const orphan = {
      id: 'orphan',
      draftId: 'old-draft',
      agentId: 'other-agent',
      workspaceId: 'other-workspace',
      text: 'Retained input',
      status: 'rejected' as const,
      error,
    };
    test.remote.getStarts = () => [orphan];
    const source = createRemoteConversationSource('desktop', test.remote);
    expect(source.draftScope).toBe('binding');
    expect(source.scope).toBe('read-generation');
    const agent = (await source.catalog.listAgents(undefined, signal())).items[0].ref;
    const workspace = (await source.catalog.listWorkspaces!(agent, undefined, signal())).items[0]
      .ref;
    const draft = await source.catalog.prepareDraft(
      { agent, workspace, draftId: 'new-draft' as DraftId },
      signal(),
    );
    const undelivered = draft.state.getSnapshot().undelivered!;
    expect(undelivered).toMatchObject({
      state: 'rejected',
      input: { parts: [{ type: 'text', text: 'Retained input' }] },
    });
    const replacement = { providerId: 'provider', modelId: 'replacement' };
    if (error === 'MODEL_UNAVAILABLE') {
      const action = undelivered.resendWithModel!;
      await source.catalog.listModels(action.agent, '', undefined, signal());
      expect(test.remote.listModels).toHaveBeenCalledWith(
        'other-agent',
        '',
        undefined,
        expect.anything(),
      );
      await expect(action.execute(replacement)).resolves.toMatchObject({ state: 'pending' });
    } else {
      await expect(undelivered.resend.execute(undefined)).resolves.toMatchObject({
        state: 'pending',
      });
    }
    // It resends to the Agent and workspace it was written for, not the draft's current selection.
    expect(test.remote.start).toHaveBeenCalledWith({
      draftId: 'new-draft',
      replaceStartId: 'orphan',
      agentId: 'other-agent',
      workspace: { kind: 'registered', id: 'other-workspace' },
      text: 'Retained input',
      ...(error === 'MODEL_UNAVAILABLE' && { model: replacement }),
    });
    test.remote.getStarts = () => [
      {
        ...orphan,
        id: 'replacement',
        draftId: 'new-draft',
        inputDraftId: 'old-draft',
        status: 'applied',
        sessionId: 'adopted-session',
      },
    ];
    test.publishOperations();
    expect(draft.state.getSnapshot().created).toMatchObject({
      conversation: { source: source.ref, sessionId: 'adopted-session' },
      inputDraftId: 'old-draft',
      agentId: 'other-agent',
    });
    expect(test.remote.discard).not.toHaveBeenCalled();
    draft.dispose();
    source.dispose();
    test.source.dispose();
  },
);

it('announces a Session created by a start to catalog readers', async () => {
  const test = fixture();
  const changed = jest.fn();
  test.source.catalog.subscribe!(changed);
  const start = {
    id: 'start',
    draftId: 'draft',
    agentId: 'a',
    workspaceId: 'w',
    text: 'hello',
    status: 'pending' as const,
  };
  test.remote.getStarts = () => [start];
  test.publishOperations();
  expect(changed).not.toHaveBeenCalled();
  test.remote.getStarts = () => [{ ...start, sessionId: 'created' }];
  test.publishOperations();
  test.publishOperations();
  expect(changed).toHaveBeenCalledTimes(1);
  expect(changed).toHaveBeenCalledWith('sessions');
  test.source.dispose();
});

it('offers a system workspace only when advertised and sends an explicit selection', async () => {
  const test = fixture();
  const agent = (await test.source.catalog.listAgents(undefined, signal())).items[0].ref;
  expect(
    (await test.source.catalog.listWorkspaces!(agent, undefined, signal())).items.some(
      (item) => item.kind === 'system',
    ),
  ).toBe(false);
  test.remote.listWorkspaces = async () => ({ items: [], systemWorkspace: true });
  const workspace = (await test.source.catalog.listWorkspaces!(agent, undefined, signal()))
    .items[0];
  expect(workspace.kind).toBe('system');
  expect(workspace).not.toHaveProperty('id');
  const draft = await test.source.catalog.prepareDraft(
    { agent, workspace: workspace.ref, draftId: 'system' as DraftId },
    signal(),
  );
  await draft.state.getSnapshot().start!.execute({ parts: [{ type: 'text', text: 'hello' }] });
  expect(test.remote.start).toHaveBeenCalledWith({
    agentId: 'a',
    draftId: 'system',
    workspace: { kind: 'system' },
    text: 'hello',
  });
  test.source.dispose();
});

test('listing sessions does not observe history or expose unsupported row actions', async () => {
  const { source, remote } = fixture();
  const page = await source.catalog.listSessions({}, undefined, signal());
  expect(page.items).toMatchObject([{ agentId: 'a', title: 'Conversation' }]);
  expect(remote.observe).not.toHaveBeenCalled();
  expect(source.catalog.previewSession?.(page.items[0]!.ref)).toBeUndefined();
  source.dispose();
});

test('metadata refs survive reconnect within a grant but never cross a replacement grant', async () => {
  const first = fixture('old');
  const catalog = await first.source.catalog.listAgents(undefined, signal());
  expect(catalog.items[0]).toMatchObject({ emoji: '🧑🏽‍💻' });
  first.source.dispose();
  const replacement = fixture('new');
  await expect(
    replacement.source.catalog.listSessions({ agent: catalog.items[0].ref }, undefined, signal()),
  ).resolves.toMatchObject({ items: [{ agentId: 'a' }] });
  const other = fixture('new-grant', 'other-binding');
  await expect(
    other.source.catalog.listSessions({ agent: catalog.items[0].ref }, undefined, signal()),
  ).rejects.toMatchObject({ failure: { code: 'invalid-input' } });
  replacement.source.dispose();
  other.source.dispose();
});

it('keeps a rejected send as the Session undelivered message with its explanation', async () => {
  const test = fixture();
  const command = {
    id: 'send',
    kind: 'send' as const,
    status: 'rejected' as const,
    sessionId: 's',
    text: 'hello',
    error: 'TARGET_UNAVAILABLE',
    errorMessage: 'Agent has no model configured',
  };
  test.remote.send = jest.fn(async () => command);
  test.remote.getCommands = () => [command];
  const handle = await test.source.openSession(address, signal());
  handle.activate();
  test.publish();
  const failure = {
    code: 'agent-model-required',
    detail: { code: 'TARGET_UNAVAILABLE', message: 'Agent has no model configured' },
  };
  expect(
    await handle.state
      .getSnapshot()
      .actions.send!.execute({ parts: [{ type: 'text', text: 'hello' }] }),
  ).toMatchObject({ state: 'rejected', failure, operationId: expect.any(String) });
  expect(handle.state.getSnapshot().undelivered).toMatchObject({
    state: 'rejected',
    failure,
    input: { parts: [{ type: 'text', text: 'hello' }] },
  });
  expect(test.remote.discard).not.toHaveBeenCalled();
  handle.dispose();
  test.source.dispose();
});

it('resends an undelivered message through the current send target, or discards it', async () => {
  const test = fixture();
  test.remote.getCommands = () => [
    { id: 'send', kind: 'send', status: 'interrupted', sessionId: 's', text: 'hello' },
    { id: 'other', kind: 'send', status: 'rejected', sessionId: 'o', text: 'elsewhere' },
  ];
  const handle = await test.source.openSession(address, signal());
  expect(handle.state.getSnapshot().undelivered?.resend.availability).toEqual({
    state: 'disabled',
    reason: 'synchronizing',
  });
  handle.activate();
  test.publish();
  const undelivered = handle.state.getSnapshot().undelivered!;
  expect(undelivered).toMatchObject({
    state: 'interrupted',
    input: { parts: [{ text: 'hello' }] },
  });
  await expect(undelivered.resend.execute(undefined)).resolves.toMatchObject({ state: 'pending' });
  expect(test.remote.send).toHaveBeenCalledWith('idle-1', 'hello', undefined);
  undelivered.discard();
  expect(test.remote.discard).toHaveBeenCalledWith('send');
  // A later send supersedes it in the journal; the Session shows only its latest send.
  test.remote.getCommands = () => [
    { id: 'send', kind: 'send', status: 'interrupted', sessionId: 's', text: 'hello' },
    { id: 'next', kind: 'send', status: 'pending', sessionId: 's', text: 'next' },
  ];
  test.publishOperations();
  expect(handle.state.getSnapshot().undelivered).toBeUndefined();
  handle.dispose();
  test.source.dispose();
});

it('keeps a rejected first send as the draft undelivered message and allows it to be resent', async () => {
  const test = fixture();
  const rejected = {
    id: 'start',
    draftId: 'draft',
    agentId: 'a',
    workspaceId: 'w',
    text: 'hello',
    status: 'rejected' as const,
    error: 'TARGET_UNAVAILABLE',
  };
  test.remote.start = jest.fn(async () => {
    test.remote.getStarts = () => [rejected];
    test.publishOperations();
    return rejected;
  });
  const agent = (await test.source.catalog.listAgents(undefined, signal())).items[0].ref;
  const workspace = (await test.source.catalog.listWorkspaces!(agent, undefined, signal())).items[0]
    .ref;
  const draft = await test.source.catalog.prepareDraft(
    { agent, workspace, draftId: 'draft' as DraftId },
    signal(),
  );
  await expect(
    draft.state.getSnapshot().start.execute({ parts: [{ type: 'text', text: 'hello' }] }),
  ).resolves.toMatchObject({
    state: 'rejected',
    failure: { code: 'target-unavailable' },
    operationId: expect.any(String),
  });
  const state = draft.state.getSnapshot();
  expect(state.undelivered).toMatchObject({
    state: 'rejected',
    input: { parts: [{ text: 'hello' }] },
  });
  expect(state.start.availability.state).toBe('enabled');
  expect(test.remote.discard).not.toHaveBeenCalled();
  draft.dispose();
  test.source.dispose();
});

test('shows the current remote agent model and distinguishes missing configuration from older hosts', async () => {
  const test = fixture();
  const avatar = { mediaType: 'image/png' as const, lightDigest: 'a'.repeat(64) };
  jest.mocked(test.remote.listAgents).mockResolvedValueOnce({
    items: [
      {
        id: 'configured',
        name: 'Agent',
        avatar,
        model: { modelId: 'model', providerId: 'desktop', name: 'Current model' },
      },
      { id: 'empty', name: 'Agent', model: null },
      { id: 'legacy', name: 'Agent' },
    ],
  });
  const catalog = await test.source.catalog.listAgents(undefined, signal());
  expect(catalog.items).toMatchObject([
    {
      id: 'configured',
      remoteAvatar: avatar,
      modelName: 'Current model',
      modelIdentity: { providerId: 'desktop', modelId: 'model' },
      configuration: 'available',
    },
    { id: 'empty', configuration: 'unavailable' },
    { id: 'legacy', configuration: 'unknown' },
  ]);
  expect(catalog.items[2]?.remoteAvatar).toBeUndefined();
  test.source.dispose();
});

it('opens a cached session before any RPC and keeps cached history separate from current actions', async () => {
  const test = fixture();
  const preview = {
    session,
    history: {
      items: [message('cached')],
      version: '1',
      readAt: 1,
      hasOlderMessages: false,
      complete: true,
    },
  };
  jest.mocked(test.remote.peekSession).mockReturnValue(preview);
  jest.mocked(test.remote.readSession).mockImplementation(() => new Promise(() => {}));
  const handle = await test.source.openSession(
    { source: { kind: 'desktop', connectionId: 'pc' }, sessionId: 's' },
    signal(),
  );
  expect(test.remote.readSession).not.toHaveBeenCalled();
  expect(handle.history.peekLatest?.()?.items[0].display.id).toBe('cached');
  expect(handle.state.getSnapshot().freshness.state).toBe('cached');
  expect(handle.state.getSnapshot().actions.send?.availability).toMatchObject({
    state: 'disabled',
    reason: 'synchronizing',
  });
  handle.dispose();
  test.source.dispose();
});

it.each(['offline', 'suspended'] as const)(
  'reopens cached history after %s recovery with the same epoch and revision',
  async (status) => {
    const test = fixture();
    test.setState({ status });
    jest.mocked(test.remote.peekSession).mockReturnValue({
      epoch: 'first',
      session,
      history: {
        items: [message('cached')],
        version: '1',
        readAt: 1,
        hasOlderMessages: true,
        complete: true,
      },
    });
    jest
      .mocked(test.remote.readSession)
      .mockRejectedValueOnce(
        Object.assign(new Error('unreachable'), { name: 'DesktopUnreachableError' }),
      );
    const handle = await test.source.openSession(address, signal());
    const release = handle.activate();
    const initial = handle.state.getSnapshot().historyVersion;
    await expect(handle.history.openLatest(signal())).rejects.toMatchObject({
      failure: { code: 'offline' },
    });

    test.setState({ status: 'ready' });
    test.publish({ ...test.snapshot, historyEpoch: 'first' });
    const recovered = handle.state.getSnapshot().historyVersion;
    expect(recovered).not.toBe(initial);
    const window = await handle.history.openLatest(signal());
    expect(window.initial.items.map((item) => item.key)).toEqual(['m2', 'm3']);
    const older = await window.read(window.initial.older!, signal());
    expect(older.items.map((item) => item.key)).toEqual(['m1']);

    test.setState({ status: 'ready' });
    test.publish({ ...test.snapshot, historyEpoch: 'first' });
    expect(handle.state.getSnapshot().historyVersion).toBe(recovered);
    window.dispose();
    release();
    handle.dispose();
    test.source.dispose();
  },
);

it('revalidates history after an epoch reset even when its persisted revision is unchanged', async () => {
  const test = fixture();
  const handle = await test.source.openSession(address, signal());
  const release = handle.activate();
  test.publish({ ...test.snapshot, historyEpoch: 'first' });
  const initial = handle.state.getSnapshot().historyVersion;
  test.publish({ ...test.snapshot, historyEpoch: 'first', current: false });
  expect(handle.state.getSnapshot().historyVersion).toBe(initial);
  test.publish({ ...test.snapshot, historyEpoch: 'second', current: false });
  expect(handle.state.getSnapshot().historyVersion).not.toBe(initial);
  expect(handle.state.getSnapshot().actions.send?.availability.state).toBe('disabled');
  release();
  handle.dispose();
  test.source.dispose();
});

test('remote input explicitly rejects injected quote and orphan author metadata', () => {
  const fields = {
    quotes: [
      { id: 'q', sourceMessageId: '00000000-0000-7000-8000-000000000001', text: 'Snapshot' },
    ] as [{ id: string; sourceMessageId: string; text: string }],
    quoteAuthor: { role: 'assistant' as const },
  };
  expect(() => remoteInput({ parts: [{ type: 'text', text: 'Request', ...fields }] })).toThrow();
  expect(() =>
    remoteInput({ parts: [{ type: 'text', text: 'Request', quoteAuthor: fields.quoteAuthor }] }),
  ).toThrow();
});

test('remote input rejects local SSH display metadata instead of silently dropping it', () => {
  expect(() =>
    remoteInput({
      parts: [
        {
          type: 'text',
          text: 'SSH · guoxu',
          sshReferences: [{ type: 'ssh', label: 'SSH · guoxu', offset: 0 }],
        },
      ],
    }),
  ).toThrow();
});

const citationToolMessage = (id: string, output: string) => ({
  ...message(id),
  parts: [
    {
      id: `${id}:tool`,
      kind: 'tool' as const,
      callId: `${id}:call`,
      name: 'mcp__cherry-tools__web_search',
      state: 'completed' as const,
      output,
    },
  ],
});

it('finds earlier tool sources independently of the visible window and excludes later results', async () => {
  const test = fixture();
  jest
    .mocked(test.remote.history)
    .mockResolvedValueOnce({
      items: [citationToolMessage('later', 'later-output'), message('answer')],
      next: 'older',
    })
    .mockResolvedValueOnce({ items: [citationToolMessage('earlier', 'earlier-output')] });
  jest.mocked(test.remote.readResource).mockImplementation(async (key) => ({
    kind: 'text',
    text: JSON.stringify([{ id: 'lookup-1', title: key, url: 'https://example.com' }]),
  }));
  const handle = await test.source.openSession(address, signal());
  expect(await handle.history.readCitations!('answer', ['lookup-1'], signal())).toEqual([
    { id: 'lookup-1', title: 'earlier-output', url: 'https://example.com' },
  ]);
  expect(test.remote.readResource).not.toHaveBeenCalledWith('later-output', expect.anything());
  test.source.dispose();
});

it('finds a scoped native URL on an older page without fetching tool output', async () => {
  const test = fixture();
  const id = 'a1b2c3d4-1';
  const nativeMessage = (messageId: string) => ({
    ...message(messageId),
    parts: [
      {
        id: `${messageId}:source`,
        kind: 'presentation' as const,
        part: {
          id: `${messageId}:source`,
          type: 'source-url' as const,
          sourceId: id,
          title: messageId,
          url: `https://example.com/${messageId}`,
        },
      },
      ...citationToolMessage(messageId, `${messageId}-output`).parts,
    ],
  });
  jest
    .mocked(test.remote.history)
    .mockResolvedValueOnce({ items: [nativeMessage('later'), message('answer')], next: 'older' })
    .mockResolvedValueOnce({ items: [nativeMessage('earlier')], next: 'unused' });
  const handle = await test.source.openSession(address, signal());
  try {
    await expect(handle.history.readCitations!('answer', [id], signal())).resolves.toEqual([
      { id, title: 'earlier', url: 'https://example.com/earlier' },
    ]);
    expect(test.remote.history).toHaveBeenCalledTimes(2);
    expect(test.remote.readResource).not.toHaveBeenCalled();
  } finally {
    test.source.dispose();
  }
});

it('shares an answer without citation markers even when its tool output has expired', async () => {
  const test = fixture();
  const tool = citationToolMessage('answer', 'expired-output');
  const answer = message('answer');
  jest.mocked(test.remote.history).mockResolvedValue({
    items: [{ ...answer, parts: [...tool.parts, ...answer.parts] }],
  });
  jest
    .mocked(test.remote.readResource)
    .mockRejectedValue(Object.assign(new Error('Gone'), { code: 'RESOURCE_UNAVAILABLE' }));
  const handle = await test.source.openSession(address, signal());
  try {
    const prepared = await handle.history.prepareSelection(['answer'], signal());
    expect(prepared.messages[0]).toMatchObject({
      id: 'answer',
      parts: expect.arrayContaining([expect.objectContaining({ type: 'text', text: 'answer' })]),
    });
    expect(test.remote.readResource).not.toHaveBeenCalled();
  } finally {
    test.source.dispose();
  }
});

it('uses the nearest source in the pinned history even when the selection skips it', async () => {
  const test = fixture();
  const first = citationToolMessage('first', 'first-output');
  const answer = message('answer');
  answer.parts[0].text = '[cite:lookup-1]';
  jest.mocked(test.remote.history).mockResolvedValue({
    items: [
      answer,
      citationToolMessage('nearby', 'nearby-output'),
      { ...first, parts: [...first.parts, { ...answer.parts[0], id: 'first:text' }] },
    ],
  });
  jest.mocked(test.remote.readResource).mockImplementation(async (key) => ({
    kind: 'text',
    text: JSON.stringify([{ id: 'lookup-1', title: key, url: `https://example.com/${key}` }]),
  }));
  const handle = await test.source.openSession(address, signal());
  jest.mocked(test.remote.history).mockClear();
  jest.mocked(test.remote.readSession).mockClear();
  try {
    const prepared = await handle.history.prepareSelection(['first', 'answer'], signal());
    expect(prepared.messages[1].citationSources).toEqual([
      { id: 'lookup-1', title: 'nearby-output', url: 'https://example.com/nearby-output' },
    ]);
    expect(jest.mocked(test.remote.history).mock.calls.map((call) => call[1])).toEqual(['1', '1']);
    expect(test.remote.readSession).toHaveBeenCalledTimes(2);
  } finally {
    test.source.dispose();
  }
});

it('keeps prose and other messages exportable when a remote image returns metadata only or unavailable', async () => {
  const test = fixture();
  jest.mocked(test.remote.history).mockResolvedValueOnce({
    items: [
      {
        ...message('with-unavailable-image'),
        parts: [
          {
            id: 'img-meta',
            kind: 'file' as const,
            name: 'Metadata.png',
            mediaType: 'image/png',
            resource: 'meta-res',
          },
          {
            id: 'img-missing',
            kind: 'file' as const,
            name: 'Missing.png',
            mediaType: 'image/png',
            resource: 'missing-res',
          },
          {
            id: 'body',
            kind: 'text' as const,
            text: 'Normal text remains exportable.',
            complete: true,
            state: 'completed' as const,
          },
        ],
      },
      message('other'),
    ],
  });
  jest.mocked(test.remote.readResource).mockImplementation(async (key) => {
    if (key === 'meta-res')
      return { kind: 'metadata', name: 'Metadata.png', mediaType: 'image/png' };
    throw Object.assign(new Error('Gone'), { code: 'RESOURCE_UNAVAILABLE' });
  });
  const handle = await test.source.openSession(address, signal());
  const prepared = await handle.history.prepareSelection(
    ['with-unavailable-image', 'other'],
    signal(),
  );
  expect(prepared.messages.map((item) => item.id)).toEqual(['other', 'with-unavailable-image']);
  expect(prepared.messages[1].parts).toEqual([
    { type: 'prepared-file', id: 'img-meta', filename: 'Metadata.png', mediaType: 'image/png' },
    { type: 'prepared-file', id: 'img-missing', filename: 'Missing.png', mediaType: 'image/png' },
    { type: 'text', id: 'body', text: 'Normal text remains exportable.', state: 'done' },
  ]);
  test.source.dispose();
});

it('retries version-expired openLatest reads by dropping stale bootstrap and re-reading session head', async () => {
  jest.useFakeTimers();
  const test = fixture();
  try {
    jest
      .mocked(test.remote.readSession)
      .mockResolvedValueOnce({ ...session, historyVersion: '1' })
      .mockResolvedValueOnce({ ...session, historyVersion: '2' });
    jest
      .mocked(test.remote.history)
      .mockRejectedValueOnce(Object.assign(new Error('Expired'), { code: 'REVISION_EXPIRED' }))
      .mockResolvedValueOnce({ items: [message('recovered')] });

    const handle = await test.source.openSession(address, signal());
    expect(test.remote.readSession).toHaveBeenCalledTimes(1);

    const openPromise = handle.history.openLatest(signal());
    await jest.advanceTimersByTimeAsync(150);
    const window = await openPromise;

    expect(test.remote.readSession).toHaveBeenCalledTimes(2);
    expect(window.initial.items.map((item) => item.key)).toEqual(['recovered']);
    window.dispose();
  } finally {
    test.source.dispose();
    jest.useRealTimers();
  }
});

it('retries version-expired openAround reads with a refreshed history head and directory scan', async () => {
  jest.useFakeTimers();
  const test = fixture();
  try {
    jest
      .mocked(test.remote.readSession)
      .mockResolvedValueOnce({ ...session, historyVersion: '1' })
      .mockResolvedValueOnce({ ...session, historyVersion: '1' })
      .mockResolvedValueOnce({ ...session, historyVersion: '2' });
    jest
      .mocked(test.remote.historyIndex)
      .mockRejectedValueOnce(Object.assign(new Error('Expired'), { code: 'REVISION_EXPIRED' }))
      .mockResolvedValueOnce({ items: [{ id: 'm2', role: 'assistant' as const }] });
    jest.mocked(test.remote.history).mockResolvedValueOnce({ items: [message('m2')] });

    const handle = await test.source.openSession(address, signal());
    const target = createConversationReferences(handle.scope, address.sessionId).issue<MessageRef>(
      'message',
      'm2',
    );
    const openPromise = handle.history.openAround!(target, signal());
    await jest.advanceTimersByTimeAsync(150);
    const window = await openPromise;

    expect(test.remote.readSession).toHaveBeenCalledTimes(3);
    expect(test.remote.historyIndex).toHaveBeenCalledTimes(2);
    expect(window.initial.items.map((item) => item.key)).toEqual(['m2']);
    window.dispose();
  } finally {
    test.source.dispose();
    jest.useRealTimers();
  }
});

it('retries root readTurns on version-expired but does not retry an expired turn cursor', async () => {
  jest.useFakeTimers();
  const test = fixture();
  try {
    jest
      .mocked(test.remote.readSession)
      .mockResolvedValueOnce({ ...session, historyVersion: '1' })
      .mockResolvedValueOnce({ ...session, historyVersion: '1' })
      .mockResolvedValueOnce({ ...session, historyVersion: '2' });
    jest
      .mocked(test.remote.historyIndex)
      .mockRejectedValueOnce(Object.assign(new Error('Expired'), { code: 'REVISION_EXPIRED' }))
      .mockResolvedValueOnce({
        items: [{ id: 'u2', role: 'user' as const, preview: 'Turn 2' }],
        next: 'older',
      })
      .mockRejectedValueOnce(Object.assign(new Error('Expired'), { code: 'REVISION_EXPIRED' }));

    const handle = await test.source.openSession(address, signal());
    const rootPromise = handle.history.readTurns!(undefined, signal());
    await jest.advanceTimersByTimeAsync(150);
    const first = await rootPromise;
    expect(first.items).toHaveLength(1);
    expect(first.next).toBeDefined();

    await expect(handle.history.readTurns!(first.next, signal())).rejects.toMatchObject({
      failure: { code: 'version-expired' },
    });
    expect(test.remote.historyIndex).toHaveBeenCalledTimes(3);
  } finally {
    test.source.dispose();
    jest.useRealTimers();
  }
});

it('cancels version-expired retry backoff immediately when the caller aborts', async () => {
  jest.useFakeTimers();
  const test = fixture();
  try {
    jest
      .mocked(test.remote.history)
      .mockRejectedValueOnce(Object.assign(new Error('Expired'), { code: 'REVISION_EXPIRED' }));
    const handle = await test.source.openSession(address, signal());
    const controller = new AbortController();

    const expectation = expect(handle.history.openLatest(controller.signal)).rejects.toMatchObject({
      failure: { code: 'cancelled' },
    });
    await jest.advanceTimersByTimeAsync(20);
    controller.abort();
    await expectation;
    expect(test.remote.readSession).toHaveBeenCalledTimes(1);
  } finally {
    test.source.dispose();
    jest.useRealTimers();
  }
});

it('surfaces version-expired once openLatest exhausts automatic retries', async () => {
  jest.useFakeTimers();
  const test = fixture();
  try {
    jest
      .mocked(test.remote.history)
      .mockRejectedValue(Object.assign(new Error('Expired'), { code: 'REVISION_EXPIRED' }));
    const handle = await test.source.openSession(address, signal());

    const expectation = expect(handle.history.openLatest(signal())).rejects.toMatchObject({
      failure: { code: 'version-expired' },
    });
    await jest.advanceTimersByTimeAsync(1_000);
    await expectation;
    expect(test.remote.history).toHaveBeenCalledTimes(4);
  } finally {
    test.source.dispose();
    jest.useRealTimers();
  }
});

it('guards against double-submitting a queued respond command and exposes failed responses for recovery', async () => {
  const test = fixture();
  let commands: ReturnType<RemoteAgentSource['getCommands']> = [];
  test.remote.getCommands = () => commands;
  jest.mocked(test.remote.respond).mockResolvedValueOnce({
    id: 'resp-1',
    kind: 'respond',
    sessionId: 's',
    interactionId: 'approval-1',
    status: 'pending',
  });

  const handle = await test.source.openSession(address, signal());
  const release = handle.activate();
  test.publish({
    ...test.snapshot,
    interactions: [
      {
        id: 'approval-1',
        executionId: 'run',
        title: 'Approve command',
        kind: 'decision',
        hasForm: true,
        state: 'pending',
        input: 'form-ref',
        respondTarget: 'respond-target',
      },
    ],
  });

  const firstRespond = handle.state.getSnapshot().interactions[0].respond!;
  expect(firstRespond.availability).toEqual({ state: 'enabled' });

  // Simulate queued respond command recorded in journal.
  commands = [
    {
      id: 'resp-1',
      kind: 'respond',
      sessionId: 's',
      interactionId: 'approval-1',
      status: 'pending',
    },
  ];
  test.publishOperations();

  const whileQueued = handle.state.getSnapshot().interactions[0].respond!;
  expect(whileQueued.availability).toEqual({ state: 'disabled', reason: 'busy' });
  await expect(whileQueued.execute({ kind: 'deny' })).resolves.toMatchObject({
    state: 'rejected',
    failure: { code: 'conflict' },
  });
  expect(test.remote.respond).not.toHaveBeenCalled();

  // When the queued command fails/rejects, availability re-enables and failedInteractionResponses records the op ID.
  commands = [
    {
      id: 'resp-1',
      kind: 'respond',
      sessionId: 's',
      interactionId: 'approval-1',
      status: 'rejected',
      error: 'CONNECTION_LOST',
    },
  ];
  test.publishOperations();

  const afterFailure = handle.state.getSnapshot();
  expect(afterFailure.interactions[0].respond?.availability).toEqual({ state: 'enabled' });
  expect(afterFailure.failedInteractionResponses?.['approval-1']).toBeDefined();

  test.publishOperations();
  const unchanged = handle.state.getSnapshot();
  expect(unchanged.freshness).toBe(afterFailure.freshness);
  expect(unchanged.interactions).toBe(afterFailure.interactions);
  expect(unchanged.failedInteractionResponses).toBe(afterFailure.failedInteractionResponses);
  expect(unchanged.actions.send).toBe(afterFailure.actions.send);

  release();
  handle.dispose();
  test.source.dispose();
});

it('surfaces pendingSubmission for queued pending session sends and draft starts until settled', async () => {
  const test = fixture();
  let commands: ReturnType<RemoteAgentSource['getCommands']> = [];
  let starts: ReturnType<RemoteAgentSource['getStarts']> = [];
  test.remote.getCommands = () => commands;
  test.remote.getStarts = () => starts;

  const handle = await test.source.openSession(address, signal());
  const release = handle.activate();
  test.publish();

  commands = [
    {
      id: 'send-1',
      kind: 'send',
      sessionId: 's',
      userMessageId: 'user-msg-1',
      text: 'Hello over weak network',
      status: 'pending',
    },
  ];
  test.publishOperations();

  const pendingSnap = handle.state.getSnapshot();
  expect(pendingSnap.pendingSubmission).toMatchObject({
    userMessageId: 'user-msg-1',
    input: { parts: [{ type: 'text', text: 'Hello over weak network' }] },
  });
  expect(pendingSnap.actions.send?.availability).toEqual({ state: 'disabled', reason: 'busy' });

  // Reference stays stable across unrelated republishes while the same operation stays pending.
  test.publishOperations();
  expect(handle.state.getSnapshot().pendingSubmission).toBe(pendingSnap.pendingSubmission);

  commands = [{ ...commands[0], status: 'applied' }];
  test.publishOperations();
  expect(handle.state.getSnapshot().pendingSubmission).toBeUndefined();

  // Draft pending start also surfaces pendingSubmission.
  const agents = await test.source.catalog.listAgents(undefined, signal());
  const workspaces = await test.source.catalog.listWorkspaces!(
    agents.items[0].ref,
    undefined,
    signal(),
  );
  const draft = await test.source.catalog.prepareDraft(
    {
      agent: agents.items[0].ref,
      workspace: workspaces.items[0].ref,
      draftId: 'draft-1' as DraftId,
    },
    signal(),
  );
  starts = [
    {
      id: 'start-1',
      draftId: 'draft-1',
      agentId: 'a',
      workspace: { kind: 'registered', id: 'w' },
      text: 'First draft message',
      status: 'pending',
    },
  ];
  test.publishOperations();
  expect(draft.state.getSnapshot().pendingSubmission).toMatchObject({
    input: { parts: [{ type: 'text', text: 'First draft message' }] },
  });

  draft.dispose();
  release();
  handle.dispose();
  test.source.dispose();
});

it('does not cache incomplete history rows so partial content recovery updates immediately (M-B9)', async () => {
  const test = fixture();
  const makePartial = (firstLoaded: boolean) => ({
    ...message('m1'),
    version: 'rev-1',
    parts: [
      {
        id: 'p1',
        kind: 'text' as const,
        state: 'completed' as const,
        text: firstLoaded ? 'Recovered part 1' : '',
        complete: firstLoaded,
      },
      {
        id: 'p2',
        kind: 'text' as const,
        state: 'completed' as const,
        text: '',
        complete: false,
      },
    ],
  });
  jest
    .mocked(test.remote.history)
    .mockResolvedValueOnce({ items: [makePartial(false)] })
    .mockResolvedValueOnce({ items: [makePartial(true)] });

  const handle = await test.source.openSession(address, signal());
  const firstWindow = await handle.history.openLatest(signal());
  expect(firstWindow.initial.items[0].completeness).toBe('partial');
  expect(
    firstWindow.initial.items[0].display.data.parts?.some(
      (part) => part.type === 'text' && part.text === 'Recovered part 1',
    ),
  ).toBe(false);
  firstWindow.dispose();

  const secondWindow = await handle.history.openLatest(signal());
  expect(secondWindow.initial.items[0].completeness).toBe('partial');
  expect(
    secondWindow.initial.items[0].display.data.parts?.some(
      (part) => part.type === 'text' && part.text === 'Recovered part 1',
    ),
  ).toBe(true);
  secondWindow.dispose();
  handle.dispose();
  test.source.dispose();
});

test('allows attachment staging and start for agents returning model: null, while surfacing desktop agent-model-required rejections', async () => {
  const test = fixture();
  test.remote.stageAttachments = jest.fn();
  test.setState({
    status: 'ready',
    attachments: true,
    preupload: true,
    sessionModelSelection: true,
  });
  jest.mocked(test.remote.listAgents).mockResolvedValueOnce({
    items: [{ id: 'empty', name: 'Agent', model: null }],
  });
  const { catalog } = test.source;
  const [agent] = (await catalog.listAgents(undefined, signal())).items;
  expect(agent.configuration).toBe('unavailable');
  const [workspace] = (await catalog.listWorkspaces!(agent.ref, undefined, signal())).items;
  const target = { agent: agent.ref, workspace: workspace.ref, draftId: 'no-model' as DraftId };
  const file = {
    fileEntryId: FileEntryIdSchema.parse('12345678-1234-4234-8234-123456789abc'),
    name: 'image.png',
    mediaType: 'image/png',
  };
  const input = {
    parts: [
      { type: 'text' as const, text: 'hello' },
      {
        type: 'file' as const,
        fileEntryId: file.fileEntryId,
        filename: file.name,
        mediaType: file.mediaType,
      },
    ],
  };

  const draft = await catalog.prepareDraft(target, signal());
  const ready = draft.state.getSnapshot();
  expect(ready.start.availability).toEqual({ state: 'enabled' });
  expect(() => ready.attachmentPreparation!.stage([file])).not.toThrow();
  expect(test.remote.stageAttachments).toHaveBeenCalledWith(
    'draft:no-model',
    { agentId: agent.id, workspace: { kind: 'registered', id: workspace.id } },
    [file],
  );

  const createdSessionId = 'created-empty-session';
  const rejectedStart = {
    id: 'start-rejected',
    draftId: target.draftId,
    agentId: agent.id,
    workspace: { kind: 'registered' as const, id: workspace.id! },
    sessionId: createdSessionId,
    text: 'hello',
    attachments: [file],
    status: 'rejected' as const,
    error: 'TARGET_UNAVAILABLE',
    errorMessage: 'Agent empty has no model configured',
  };
  const handedOffSend = {
    id: 'send-rejected',
    kind: 'send' as const,
    sessionId: createdSessionId,
    text: 'hello',
    attachments: [file],
    status: 'rejected' as const,
    error: 'TARGET_UNAVAILABLE',
    errorMessage: 'Agent empty has no model configured',
  };
  jest.mocked(test.remote.start).mockImplementationOnce(async () => {
    test.remote.getStarts = () => [rejectedStart];
    test.publishOperations();
    return rejectedStart;
  });
  jest.mocked(test.remote.release).mockImplementationOnce(() => {
    test.remote.getStarts = () => [];
    test.remote.getCommands = () => [handedOffSend];
    test.publishOperations();
  });

  const failure = {
    code: 'agent-model-required',
    retry: 'revise-input',
    detail: {
      code: 'TARGET_UNAVAILABLE',
      message: 'Agent empty has no model configured',
    },
  };
  await expect(ready.start.execute(input)).resolves.toMatchObject({
    state: 'rejected',
    operationId: expect.any(String),
    failure,
  });
  expect(draft.state.getSnapshot().undelivered).toBeUndefined();
  const created = draft.state.getSnapshot().created!;
  expect(created).toMatchObject({
    conversation: {
      source: { kind: 'desktop', connectionId: 'pc' },
      sessionId: createdSessionId,
    },
    agentId: agent.id,
  });

  created.release();
  expect(test.remote.release).toHaveBeenCalledWith('start-rejected');

  const createdSession = {
    ...session,
    id: createdSessionId,
    agentId: agent.id,
    workspaceId: workspace.id!,
  };
  jest.mocked(test.remote.readSession).mockResolvedValueOnce(createdSession);
  jest.mocked(test.remote.send).mockResolvedValueOnce({
    id: 'resend',
    kind: 'send',
    status: 'pending',
    sessionId: createdSessionId,
  });
  const handle = await test.source.openSession(created.conversation, signal());
  const stop = handle.activate();
  test.publish({
    ...test.snapshot,
    session: createdSession,
    sendTarget: 'idle-1',
  });
  const sessionUndelivered = handle.state.getSnapshot().undelivered!;
  expect(sessionUndelivered).toMatchObject({
    state: 'rejected',
    failure,
    input: {
      parts: [
        { type: 'text', text: 'hello' },
        {
          type: 'file',
          fileEntryId: file.fileEntryId,
          filename: file.name,
          mediaType: file.mediaType,
        },
      ],
    },
  });
  await expect(sessionUndelivered.resend.execute(undefined)).resolves.toMatchObject({
    state: 'pending',
  });
  expect(test.remote.send).toHaveBeenCalledWith('idle-1', 'hello', [file]);

  stop();
  handle.dispose();
  draft.dispose();
  test.source.dispose();
});

it('keeps controls and followups references stable across streaming updates with equal values', async () => {
  const test = fixture();
  const handle = await test.source.openSession(
    { source: { kind: 'desktop', connectionId: 'pc' }, sessionId: 's' },
    signal(),
  );
  const stop = handle.activate();

  const makeControls = (modelId: string) => ({
    model: { providerId: 'openai', modelId, name: modelId },
    modelOverride: false,
    localState: 'connected' as const,
  });
  const makeFollowups = (count: number) => ({
    revision: `rev-${count}`,
    count,
    paused: false,
    persistence: 'durable' as const,
    canPause: true,
    canSteer: true,
  });

  test.publish({
    ...test.snapshot,
    session: { ...session, controls: makeControls('gpt-5'), followups: makeFollowups(1) },
  });
  const first = handle.state.getSnapshot();

  // Streaming delta emits fresh object wrappers with equal controls & followups payloads.
  test.publish({
    ...test.snapshot,
    session: { ...session, controls: makeControls('gpt-5'), followups: makeFollowups(1) },
    messages: [message('m1')],
  });
  const second = handle.state.getSnapshot();
  expect(second.controls).toBe(first.controls);
  expect(second.followups).toBe(first.followups);

  // Genuine value change produces new references.
  test.publish({
    ...test.snapshot,
    session: { ...session, controls: makeControls('gpt-5.4'), followups: makeFollowups(2) },
    messages: [message('m1')],
  });
  const third = handle.state.getSnapshot();
  expect(third.controls).not.toBe(first.controls);
  expect(third.controls?.model?.modelId).toBe('gpt-5.4');
  expect(third.followups).not.toBe(first.followups);
  expect(third.followups?.count).toBe(2);

  stop();
  handle.dispose();
  test.source.dispose();
});

test('preserves awaiting-input status across listSessions and forwards remoteEffort only on direct draft starts', async () => {
  const test = fixture();
  test.remote.listAttention = jest.fn(async () => ({
    items: [
      {
        kind: 'interaction' as const,
        sessionId: 's-question',
        agentId: 'a1',
        sessionTitle: 'Needs answer',
        updatedAt: '2026-12-30T00:00:00.000Z',
        requestedAt: '2026-12-30T00:00:00.000Z',
        interaction: {
          id: 'i1',
          revision: '1',
          executionId: 'e1',
          toolCallId: 'tc1',
          status: 'pending' as const,
          summary: 'Answer question',
          kind: 'question' as const,
          inputDigest: '0'.repeat(64),
        },
      },
    ],
    catalogEpoch: 'e1',
    catalogRevision: '1',
    attentionRevision: '1',
  }));
  const sourceWithAttention = createRemoteConversationSource('pc', test.remote);
  const preview = sourceWithAttention.catalog.previewSession!({
    source: { kind: 'desktop', connectionId: 'pc' },
    sessionId: 's-question',
  });
  await sourceWithAttention.catalog.listAttention!({}, undefined, signal());
  expect(preview.status?.getSnapshot()).toBe('awaiting-input');

  jest.mocked(test.remote.listSessions).mockResolvedValueOnce({
    items: [{ ...session, id: 's-question', pendingInteractionCount: 1 }],
  });
  await sourceWithAttention.catalog.listSessions({}, undefined, signal());
  expect(preview.status?.getSnapshot()).toBe('awaiting-input');

  jest.mocked(test.remote.listSessions).mockResolvedValueOnce({
    items: [{ ...session, id: 's-question', pendingInteractionCount: 0 }],
  });
  await sourceWithAttention.catalog.listSessions({}, undefined, signal());
  expect(preview.status?.getSnapshot()).toBeUndefined();
  sourceWithAttention.dispose();

  // Direct draft start forwards remoteEffort, while undelivered resend never leaks draft effort.
  const {
    items: [agent],
  } = await test.source.catalog.listAgents(undefined, signal());
  const {
    items: [workspace],
  } = await test.source.catalog.listWorkspaces!(agent.ref, undefined, signal());
  const draft = await test.source.catalog.prepareDraft(
    { agent: agent.ref, workspace: workspace.ref, draftId: 'd-effort' as DraftId },
    signal(),
  );
  await draft.state.getSnapshot().start.execute({
    parts: [{ type: 'text', text: 'Run high effort' }],
    remoteEffort: { controlId: 'thought-level', value: 'high', modelId: 'gpt-5' },
  });
  expect(test.remote.start).toHaveBeenLastCalledWith(
    expect.objectContaining({
      effort: { controlId: 'thought-level', value: 'high', modelId: 'gpt-5' },
    }),
  );

  draft.dispose();
  test.source.dispose();
});

it('ignores draft and session discard, release, and upload cancel callbacks after retirement without crossing the remote boundary', async () => {
  const test = fixture();
  test.remote.cancelUpload = jest.fn();
  test.remote.stageAttachments = jest.fn();
  const rejectedStart = {
    id: 'start-failed',
    draftId: 'draft-failed',
    agentId: 'a',
    workspaceId: 'w',
    text: 'failed start',
    status: 'rejected' as const,
    error: 'CONNECTION_LOST',
  };
  const createdStart = {
    id: 'start-created',
    draftId: 'draft-created',
    agentId: 'a',
    workspaceId: 'w',
    text: 'created start',
    status: 'applied' as const,
    sessionId: 'created-session',
  };
  const rejectedSend = {
    id: 'send-failed',
    kind: 'send' as const,
    sessionId: 's',
    text: 'failed send',
    status: 'rejected' as const,
    error: 'CONNECTION_LOST',
  };
  test.remote.getStarts = () => [rejectedStart, createdStart];
  test.remote.getCommands = () => [rejectedSend];
  test.setState({
    status: 'ready',
    preupload: true,
    upload: { id: 'upload-draft', draftId: 'draft-failed', sent: 1, total: 2 },
  });

  const agent = (await test.source.catalog.listAgents(undefined, signal())).items[0].ref;
  const workspace = (await test.source.catalog.listWorkspaces!(agent, undefined, signal())).items[0]
    .ref;
  const failedDraft = await test.source.catalog.prepareDraft(
    { agent, workspace, draftId: 'draft-failed' as DraftId },
    signal(),
  );
  const createdDraft = await test.source.catalog.prepareDraft(
    { agent, workspace, draftId: 'draft-created' as DraftId },
    signal(),
  );
  const handle = await test.source.openSession(address, signal());
  const stop = handle.activate();
  test.publish();

  const draftUpload = failedDraft.state.getSnapshot().upload!;
  const draftUndelivered = failedDraft.state.getSnapshot().undelivered!;
  const created = createdDraft.state.getSnapshot().created!;
  test.setState({
    status: 'ready',
    preupload: true,
    upload: { id: 'upload-session', sessionId: 's', sent: 1, total: 2 },
  });
  const sessionUpload = handle.state.getSnapshot().upload!;
  const sessionUndelivered = handle.state.getSnapshot().undelivered!;
  const sessionPreparation = handle.state.getSnapshot().attachmentPreparation!;

  // Offline sources remain active locally and can still discard undelivered entries.
  test.setState({ status: 'offline' });
  draftUndelivered.discard();
  expect(test.remote.discard).toHaveBeenCalledWith('start-failed');
  jest.mocked(test.remote.discard).mockClear();

  // Retiring the source turns cleanup/dismiss callbacks into safe no-ops without crossing remote.
  test.setState({ status: 'retired', reason: 'needs-repair' });
  expect(() => draftUndelivered.discard()).not.toThrow();
  expect(() => sessionUndelivered.discard()).not.toThrow();
  expect(() => created.release()).not.toThrow();
  expect(() => draftUpload.cancel()).not.toThrow();
  expect(() => sessionUpload.cancel()).not.toThrow();
  expect(test.remote.discard).not.toHaveBeenCalled();
  expect(test.remote.release).not.toHaveBeenCalled();
  expect(test.remote.cancelUpload).not.toHaveBeenCalled();

  const file = {
    fileEntryId: FileEntryIdSchema.parse('12345678-1234-4234-8234-123456789abc'),
    name: 'image.png',
    mediaType: 'image/png',
  };
  expect(() => sessionPreparation.stage([file])).toThrow('retired');
  expect(test.remote.stageAttachments).not.toHaveBeenCalled();

  // Disposal also keeps every retained callback safe after teardown.
  stop();
  handle.dispose();
  failedDraft.dispose();
  createdDraft.dispose();
  test.source.dispose();
  expect(() => draftUndelivered.discard()).not.toThrow();
  expect(() => sessionUndelivered.discard()).not.toThrow();
  expect(() => created.release()).not.toThrow();
  expect(() => draftUpload.cancel()).not.toThrow();
  expect(() => sessionUpload.cancel()).not.toThrow();
  expect(test.remote.discard).not.toHaveBeenCalled();
  expect(test.remote.release).not.toHaveBeenCalled();
  expect(test.remote.cancelUpload).not.toHaveBeenCalled();
});
