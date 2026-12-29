import { RemoteReadCoordinator } from '../RemoteReadCoordinator';
import { RemoteTaskCatalog } from '../RemoteTaskCatalog';

const signal = () => new AbortController().signal;
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
const session = {
  sessionId: 's',
  agentId: 'a',
  workspaceId: 'w',
  title: 'Report',
  updatedAt: '2026-11-12T01:00:00.000Z',
  historyRevision: '1',
};

it('projects task metadata including status and nextRunAt without exposing prompt configuration', async () => {
  const request = jest.fn(async () => ({
    items: [
      {
        taskId: 'task',
        agentId: 'a',
        name: 'Daily',
        status: 'paused',
        trigger: { kind: 'interval', ms: 60_000, anchor: 'createdAt' },
        nextRunAt: '2026-12-18T01:00:00.000Z',
        prompt: 'Private task configuration',
      },
    ],
    nextCursor: 'next',
  }));
  const catalog = new RemoteTaskCatalog(new RemoteReadCoordinator(), request as never);
  const caller = signal();
  expect(await catalog.list('current', caller)).toEqual({
    items: [
      {
        id: 'task',
        agentId: 'a',
        name: 'Daily',
        status: 'paused',
        trigger: { kind: 'interval', ms: 60_000 },
        nextRunAt: '2026-12-18T01:00:00.000Z',
      },
    ],
    next: 'next',
  });
  expect(request).toHaveBeenCalledWith('agent.tasks.list', { cursor: 'current' }, caller);
});

it('projects task runs across queued, running, completed, skipped, failed, and cancelled states', async () => {
  const request = jest.fn(async () => ({
    items: [
      {
        runId: 'run-queued',
        taskId: 'task',
        status: 'queued',
        createdAt: '2026-12-17T08:00:00.000Z',
        scheduledAt: '2026-12-17T08:00:00.000Z',
        startedAt: null,
        cancelRequested: false,
        summary: null,
        resultLocation: { kind: 'none' },
      },
      {
        runId: 'run-running',
        taskId: 'task',
        status: 'running',
        createdAt: '2026-12-17T07:00:00.000Z',
        scheduledAt: '2026-12-17T07:00:00.000Z',
        startedAt: '2026-12-17T07:00:01.000Z',
        cancelRequested: true,
        summary: null,
        resultLocation: { kind: 'none' },
      },
      {
        runId: 'run-completed',
        taskId: 'task',
        status: 'completed',
        outcome: 'executed',
        createdAt: '2026-12-17T06:00:00.000Z',
        scheduledAt: '2026-12-17T06:00:00.000Z',
        startedAt: '2026-12-17T06:00:01.000Z',
        finishedAt: '2026-12-17T06:00:12.000Z',
        summary: 'Sent morning summary',
        resultLocation: { kind: 'session', sessionId: 'report-session' },
      },
      {
        runId: 'run-skipped',
        taskId: 'task',
        status: 'completed',
        outcome: 'skipped',
        createdAt: '2026-12-17T05:00:00.000Z',
        scheduledAt: '2026-12-17T05:00:00.000Z',
        startedAt: null,
        finishedAt: '2026-12-17T05:00:00.000Z',
        summary: 'Previous run still in flight',
        resultLocation: { kind: 'none' },
      },
      {
        runId: 'run-failed',
        taskId: 'task',
        status: 'failed',
        createdAt: '2026-12-17T04:00:00.000Z',
        scheduledAt: '2026-12-17T04:00:00.000Z',
        startedAt: '2026-12-17T04:00:01.000Z',
        finishedAt: '2026-12-17T04:01:00.000Z',
        summary: null,
        failure: { message: 'Provider timed out', retryable: true },
        resultLocation: { kind: 'unavailable' },
      },
      {
        runId: 'run-cancelled',
        taskId: 'task',
        status: 'cancelled',
        createdAt: '2026-12-17T03:00:00.000Z',
        scheduledAt: '2026-12-17T03:00:00.000Z',
        startedAt: '2026-12-17T03:00:01.000Z',
        finishedAt: '2026-12-17T03:00:05.000Z',
        summary: null,
        resultLocation: { kind: 'none' },
      },
    ],
    nextCursor: 'runs-next',
  }));
  const catalog = new RemoteTaskCatalog(new RemoteReadCoordinator(), request as never);
  const caller = signal();
  expect(await catalog.listRuns('task', 'cursor-1', caller)).toEqual({
    items: [
      {
        id: 'run-queued',
        status: 'queued',
        scheduledAt: '2026-12-17T08:00:00.000Z',
        startedAt: null,
        summary: null,
      },
      {
        id: 'run-running',
        status: 'running',
        cancelRequested: true,
        scheduledAt: '2026-12-17T07:00:00.000Z',
        startedAt: '2026-12-17T07:00:01.000Z',
        summary: null,
      },
      {
        id: 'run-completed',
        status: 'completed',
        scheduledAt: '2026-12-17T06:00:00.000Z',
        startedAt: '2026-12-17T06:00:01.000Z',
        summary: 'Sent morning summary',
        resultSessionId: 'report-session',
      },
      {
        id: 'run-skipped',
        status: 'skipped',
        scheduledAt: '2026-12-17T05:00:00.000Z',
        startedAt: null,
        summary: 'Previous run still in flight',
      },
      {
        id: 'run-failed',
        status: 'failed',
        scheduledAt: '2026-12-17T04:00:00.000Z',
        startedAt: '2026-12-17T04:00:01.000Z',
        summary: null,
        failureMessage: 'Provider timed out',
        resultUnavailable: true,
      },
      {
        id: 'run-cancelled',
        status: 'cancelled',
        scheduledAt: '2026-12-17T03:00:00.000Z',
        startedAt: '2026-12-17T03:00:01.000Z',
        summary: null,
      },
    ],
    next: 'runs-next',
  });
  expect(request).toHaveBeenCalledWith(
    'agent.tasks.runs.list',
    { taskId: 'task', cursor: 'cursor-1' },
    caller,
  );
});

it('queues expanded task groups within the same read budget as other source reads', async () => {
  const reads = new RemoteReadCoordinator(2);
  let releaseOther!: () => void;
  const other = reads.run(signal(), () => new Promise<void>((resolve) => (releaseOther = resolve)));
  await tick();
  const pending: (() => void)[] = [];
  let running = 0;
  let peak = 0;
  const request = jest.fn(async () => {
    peak = Math.max(peak, ++running);
    await new Promise<void>((resolve) => pending.push(resolve));
    running--;
    return { items: [session], nextCursor: null };
  });
  const catalog = new RemoteTaskCatalog(reads, request as never);
  const groups = Array.from({ length: 17 }, (_, index) =>
    catalog.listSessions(`task-${index}`, undefined, signal()),
  );
  await tick();
  expect(request).toHaveBeenCalledTimes(1);
  releaseOther();
  await other;
  await tick();
  expect(request).toHaveBeenCalledTimes(2);
  while (pending.length) {
    pending.shift()!();
    await tick();
  }
  const pages = await Promise.all(groups);
  expect(pages).toHaveLength(17);
  expect(pages.every((page) => page.items[0]?.id === 's')).toBe(true);
  expect(request).toHaveBeenCalledTimes(17);
  expect(peak).toBe(2);
});

it.each(['tasks', 'task sessions', 'task runs'] as const)(
  'cancels queued %s reads before they reach the desktop',
  async (kind) => {
    const reads = new RemoteReadCoordinator(1);
    let release!: () => void;
    const busy = reads.run(signal(), () => new Promise<void>((resolve) => (release = resolve)));
    await tick();
    const request = jest.fn(async (method: string) => ({
      items: method === 'agent.sessions.list' ? [session] : [],
      nextCursor: null,
    }));
    const catalog = new RemoteTaskCatalog(reads, request as never);
    const controller = new AbortController();
    const queued =
      kind === 'tasks'
        ? catalog.list(undefined, controller.signal)
        : kind === 'task sessions'
          ? catalog.listSessions('task', undefined, controller.signal)
          : catalog.listRuns('task', undefined, controller.signal);
    await tick();
    expect(request).not.toHaveBeenCalled();
    controller.abort();
    await expect(queued).rejects.toMatchObject({ name: 'AbortError' });
    release();
    await busy;
    await expect(catalog.list(undefined, signal())).resolves.toEqual({
      items: [],
      next: undefined,
    });
    expect(request).toHaveBeenCalledTimes(1);
  },
);

it('reads task detail including paged prompt content and executes pause, resume, run, cancelRun, create, update, and delete', async () => {
  const detail = {
    taskId: 't1',
    agentId: 'a1',
    name: 'Daily digest',
    status: 'paused' as const,
    trigger: { kind: 'cron' as const, expr: '0 9 * * *', timezone: 'UTC' },
    nextRunAt: null,
    createdAt: '2026-12-28T00:00:00.000Z',
    updatedAt: '2026-12-28T01:00:00.000Z',
    prompt: { text: 'Summarize today' },
    timeoutMinutes: 15,
    workspace: { kind: 'system' as const },
    reuse: { kind: 'fresh' as const },
  };
  const request = jest.fn(async (method: string, params: Record<string, unknown>) => {
    if (
      method === 'agent.tasks.get' ||
      method === 'agent.tasks.pause' ||
      method === 'agent.tasks.resume' ||
      method === 'agent.tasks.update'
    ) {
      return { task: detail };
    }
    return {
      commandId: params.commandId,
      method,
      status: 'applied',
    };
  });
  const onSupport = jest.fn();
  const catalog = new RemoteTaskCatalog(new RemoteReadCoordinator(), request as never, onSupport);

  expect(await catalog.get('t1', signal())).toMatchObject({
    id: 't1',
    name: 'Daily digest',
    prompt: 'Summarize today',
    timeoutMinutes: 15,
    workspace: { kind: 'system' },
    reuse: { kind: 'fresh' },
  });
  expect(await catalog.pause('t1')).toMatchObject({ id: 't1', status: 'paused' });
  expect(await catalog.resume('t1')).toMatchObject({ id: 't1' });
  await catalog.run('t1');
  await catalog.cancelRun('t1', 'run-1');
  await catalog.create({
    agentId: 'a1',
    name: 'Daily digest',
    prompt: 'Summarize today',
    trigger: { kind: 'interval', ms: 3_600_000 },
    workspace: { kind: 'system' },
    timeoutMinutes: 0,
  });
  await catalog.update({ taskId: 't1', name: 'Renamed' });
  await catalog.delete('t1', { deleteConversations: false });

  expect(request).toHaveBeenCalledWith(
    'agent.tasks.run',
    expect.objectContaining({ taskId: 't1', commandId: expect.any(String) }),
  );
  expect(request).toHaveBeenCalledWith(
    'agent.tasks.runs.cancel',
    expect.objectContaining({ taskId: 't1', runId: 'run-1', commandId: expect.any(String) }),
  );
  expect(request).toHaveBeenCalledWith(
    'agent.tasks.delete',
    expect.objectContaining({
      taskId: 't1',
      deleteConversations: false,
      commandId: expect.any(String),
    }),
  );
  expect(onSupport).toHaveBeenCalledWith(true);
});
