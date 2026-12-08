import { randomUUID as mockRandomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

import * as fc from 'fast-check';

import { installTestHost, uninstallTestHost } from '@/backend/core/application/testHost';
import { ResourceScopeCoordinator } from '@/backend/core/resources/ResourceScopeCoordinator';
import { JobService } from '@/backend/data/services/JobService';
import type { JobSnapshot } from '@/shared/data/api/schemas/jobs';
import { fastCheckParams } from '@/shared/utils/__tests__/_fastCheck';

import { JobExecutionError } from '../JobExecutionError';
import { DISPOSE_DRAIN_TIMEOUT_MS, JobRuntime } from '../JobRuntime';
import type { JobContext, JobHandler } from '../types';
import {
  createTestDb,
  enqueueTest,
  noJobHandlerRegistry,
  noKeepAliveCoordinator,
  type TestDb,
} from './_helpers';

jest.mock('uuid', () => ({ v4: mockRandomUUID, v7: mockRandomUUID }));

const JOB_TYPE = 'test.state-machine';
const CANCEL_GRACE_MS = 5;
const RETRY_DELAY_MS = 20;
const MAX_ATTEMPTS = 3;
const CLOCK_START = Date.UTC(2026, 0, 1);

type Outcome = 'complete' | 'retry' | 'fail';
type Execution = {
  id: string;
  signal: AbortSignal;
  patchMetadata: JobContext['patchMetadata'];
  settle(outcome: Outcome): void;
};

function terminal(status: JobSnapshot['status']) {
  return status === 'completed' || status === 'failed' || status === 'cancelled';
}

function result(snapshot: JobSnapshot) {
  const { status, attempt, error, output, finishedAt, metadata } = snapshot;
  return { status, attempt, error, output, finishedAt, metadata };
}

async function setup(db: TestDb) {
  const { sqlite } = db;
  sqlite.exec('DELETE FROM job');
  const executions: Execution[] = [];
  const overlaps: string[] = [];
  const finished: JobSnapshot[] = [];
  const handler: JobHandler = {
    executionClass: 'foreground-only',
    recovery: 'retry',
    cancelTimeoutMs: CANCEL_GRACE_MS,
    defaultRetryPolicy: {
      backoff: 'fixed',
      maxAttempts: MAX_ATTEMPTS,
      baseDelayMs: RETRY_DELAY_MS,
      maxDelayMs: RETRY_DELAY_MS,
    },
    execute({ jobId, signal, attempt, patchMetadata }) {
      if (executions.some((entry) => entry.id === jobId && !entry.signal.aborted))
        overlaps.push(jobId);
      const gate = Promise.withResolvers<unknown>();
      const execution: Execution = {
        id: jobId,
        signal,
        patchMetadata,
        settle(outcome) {
          executions.splice(executions.indexOf(execution), 1);
          if (outcome === 'complete') gate.resolve({ attempt });
          else
            gate.reject(
              new JobExecutionError({
                code: 'TEST_FAILURE',
                message: outcome,
                retryable: outcome === 'retry',
              }),
            );
        },
      };
      executions.push(execution);
      return gate.promise;
    },
  };
  const handlers = [[JOB_TYPE, handler]] as const;
  let clock = CLOCK_START;
  const options = { now: () => clock, globalMaxConcurrency: 1 };
  const scopes = new ResourceScopeCoordinator();
  await installTestHost({ DbService: db.dbService, ResourceScopeCoordinator: scopes });
  const jobService = new JobService();
  let runtime = new JobRuntime(db.dbService, noJobHandlerRegistry, noKeepAliveCoordinator, {
    ...options,
    handlers,
    jobService,
  });
  let nextPriority = 0;
  const pump = async () => {
    await runtime.pump({ reason: 'manual' });
  };
  const rows = () => jobService.list();
  return {
    sqlite,
    executions,
    overlaps,
    finished,
    rows,
    pump,
    now: () => clock,
    async enqueue(delay: number) {
      const scheduledAt = clock + delay;
      const handle = await enqueueTest(
        runtime,
        JOB_TYPE,
        { delay },
        { scheduledAt, maxAttempts: MAX_ATTEMPTS, priority: nextPriority++ },
      );
      const persisted = await jobService.getById(handle.id);
      expect(persisted).toMatchObject({
        id: handle.snapshot.id,
        attempt: handle.snapshot.attempt,
        input: { delay },
        scheduledAt: handle.snapshot.scheduledAt,
      });
      expect(handle.snapshot.status).toBe(delay ? 'delayed' : 'pending');
      void handle.finished.then((snapshot) => finished.push(snapshot));
      await pump();
      return handle.id;
    },
    async advance(ms: number) {
      clock += ms;
      jest.advanceTimersByTime(ms);
      await pump();
    },
    async cancel(id: string, status: JobSnapshot['status'], stubborn: boolean) {
      const execution = executions.find((entry) => entry.id === id && !entry.signal.aborted);
      if (execution && !stubborn)
        execution.signal.addEventListener('abort', () => execution.settle('complete'), {
          once: true,
        });
      const pending = runtime.cancel(id);
      if (execution && stubborn) await jest.advanceTimersByTimeAsync(CANCEL_GRACE_MS);
      expect(await pending).toEqual({
        outcome: terminal(status)
          ? 'not-cancellable'
          : execution && stubborn
            ? 'timed-out'
            : 'cancelled',
      });
      await pump();
    },
    async restart() {
      const stopping = runtime._doStop();
      if (executions.length > 0) jest.advanceTimersByTime(DISPOSE_DRAIN_TIMEOUT_MS);
      await stopping;
      runtime = new JobRuntime(db.dbService, noJobHandlerRegistry, noKeepAliveCoordinator, {
        ...options,
        handlers,
        jobService,
      });
      await runtime.pump({ reason: 'cold-start' });
    },
    async close() {
      const stopping = runtime._doStop();
      for (const execution of [...executions]) execution.settle('complete');
      await stopping;
      // Also wait for writes queued by any attempts retired by a previous stop.
      await db.dbService.withWriteTx(async () => {});
    },
  };
}

type Real = Awaited<ReturnType<typeof setup>>;
type Model = {
  ids: string[];
  previous: Map<string, JobSnapshot>;
  running: string[];
  retiredCount: number;
};

async function assertLedger(model: Model, real: Real) {
  const snapshots = await real.rows();
  const persisted = real.sqlite
    .prepare('SELECT id, status, attempt, input, output, error, metadata, finished_at FROM job')
    .all();
  expect(snapshots).toHaveLength(model.ids.length);
  expect(persisted).toHaveLength(model.ids.length);
  expect(real.overlaps).toEqual([]);
  const running = snapshots.filter((row) => row.status === 'running').map((row) => row.id);
  const live = real.executions.filter(({ signal }) => !signal.aborted).map(({ id }) => id);
  expect(live).toEqual(running);
  for (const row of snapshots) {
    const previous = model.previous.get(row.id);
    expect(row.attempt).toBeGreaterThanOrEqual(previous?.attempt ?? 0);
    if (!terminal(row.status)) {
      const due = Date.parse(row.scheduledAt) <= real.now();
      expect(row.status === 'delayed').toBe(!due);
    }
    if (previous && terminal(previous.status)) expect(result(row)).toEqual(result(previous));
    expect(persisted.find(({ id }) => row.id === id)).toMatchObject({
      id: row.id,
      status: row.status,
      attempt: row.attempt,
      input: JSON.stringify(row.input),
      output: row.output === null ? null : JSON.stringify(row.output),
      error: row.error === null ? null : JSON.stringify(row.error),
      metadata: JSON.stringify(row.metadata),
      finished_at: row.finishedAt === null ? null : Date.parse(row.finishedAt),
    });
    model.previous.set(row.id, row);
  }
  for (const snapshot of real.finished.splice(0))
    expect(snapshot).toEqual(model.previous.get(snapshot.id));
  model.running = running;
  model.retiredCount = real.executions.filter(({ signal }) => signal.aborted).length;
}

const outcome = fc.constantFrom<Outcome>('complete', 'retry', 'fail');
const action = fc.oneof(
  fc.record({ kind: fc.constant('enqueue'), delay: fc.constantFrom(0, 0, 15, 40) }),
  fc.record({ kind: fc.constant('advance'), ms: fc.constantFrom(5, 15, 20, 40) }),
  fc.record({ kind: fc.constant('cancel'), index: fc.nat(7), stubborn: fc.boolean() }),
  fc.record({ kind: fc.constant('settle'), outcome }),
  fc.record({ kind: fc.constant('late'), index: fc.nat(7), outcome }),
  fc.record({ kind: fc.constant('restart') }),
);
type Action = ReturnType<typeof action.generate>['value'];

function command(step: Action): fc.AsyncCommand<Model, Real> {
  return {
    check(model) {
      if (step.kind === 'cancel') return model.ids.length > 0;
      if (step.kind === 'settle') return model.running.length > 0;
      if (step.kind === 'late') return model.retiredCount > 0;
      return true;
    },
    async run(model, real) {
      if (step.kind === 'enqueue') model.ids.push(await real.enqueue(step.delay));
      else if (step.kind === 'advance') await real.advance(step.ms);
      else if (step.kind === 'cancel') {
        const id = model.ids[step.index % model.ids.length];
        const before = model.previous.get(id)!.status;
        await real.cancel(id, before, step.stubborn);
        expect((await real.rows()).find((row) => row.id === id)?.status).toBe(
          terminal(before) ? before : 'cancelled',
        );
      } else if (step.kind === 'settle') {
        const execution = real.executions.find(({ signal }) => !signal.aborted)!;
        const before = model.previous.get(execution.id)!;
        execution.settle(step.outcome);
        await real.pump();
        const after = (await real.rows()).find(({ id }) => id === execution.id)!;
        const willRetry = step.outcome === 'retry' && before.attempt + 1 < MAX_ATTEMPTS;
        expect(after.status).toBe(
          willRetry ? 'delayed' : step.outcome === 'complete' ? 'completed' : 'failed',
        );
        expect(after.attempt).toBe(before.attempt + Number(willRetry));
      } else if (step.kind === 'late') {
        const retired = real.executions.filter(({ signal }) => signal.aborted);
        const execution = retired[step.index % retired.length];
        await execution.patchMetadata({ stale: true });
        execution.settle(step.outcome);
        await real.pump();
        const after = (await real.rows()).find(({ id }) => id === execution.id)!;
        expect(result(after)).toEqual(result(model.previous.get(execution.id)!));
      } else {
        await real.restart();
        if (model.running.length === 0)
          expect((await real.rows()).filter(({ status }) => status === 'running')).toEqual([]);
      }
      await assertLedger(model, real);
    },
    toString: () => JSON.stringify(step),
  };
}

let sqlite: DatabaseSync;
let db: TestDb;

beforeAll(() => {
  sqlite = new DatabaseSync(':memory:');
  db = createTestDb(sqlite);
});

afterAll(() => {
  sqlite.close();
});

it('keeps persisted job outcomes and attempts consistent across dispatch, cancellation, retries and recovery', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.commands([action.map(command)], { maxCommands: 28, size: 'max' }),
      async (steps) => {
        jest.useFakeTimers({ now: CLOCK_START });
        try {
          const real = await setup(db);
          const model: Model = { ids: [], previous: new Map(), running: [], retiredCount: 0 };
          try {
            await fc.asyncModelRun(
              () => ({
                model,
                real,
              }),
              steps,
            );
            for (const id of model.ids) {
              const { status } = model.previous.get(id)!;
              if (!terminal(status)) {
                await real.cancel(id, status, false);
                await assertLedger(model, real);
              }
            }
            for (const execution of [...real.executions]) execution.settle('complete');
            await real.pump();
            await real.restart();
            await assertLedger(model, real);
            expect(model.running).toEqual([]);
            expect(real.executions).toEqual([]);
          } finally {
            await real.close();
          }
        } finally {
          await uninstallTestHost();
          jest.useRealTimers();
        }
      },
    ),
    {
      ...fastCheckParams(41103, 26),
      examples: [
        [
          [
            command({ kind: 'enqueue', delay: 0 }),
            command({ kind: 'restart' }),
            command({ kind: 'late', index: 0, outcome: 'complete' }),
            command({ kind: 'settle', outcome: 'complete' }),
          ],
        ],
      ],
    },
  );
}, 30_000);

it.each(['complete', 'retry'] as const)(
  'fences a queued %s write inside withWriteTx once stop drain times out',
  async (outcome) => {
    jest.useFakeTimers({ now: CLOCK_START });
    const withWriteTxSpy = jest.spyOn(db.dbService, 'withWriteTx');
    try {
      const real = await setup(db);
      try {
        const id = await real.enqueue(0);
        const [firstExecution] = real.executions;
        expect(firstExecution).toBeDefined();

        // Hold the write queue so finalizeJob / scheduleRetry enters withWriteTx before stop.
        const txEntered = Promise.withResolvers<void>();
        const txRelease = Promise.withResolvers<void>();
        const blocker = db.dbService.withWriteTx(async () => {
          txEntered.resolve();
          await txRelease.promise;
        });
        await txEntered.promise;
        const callsBeforeSettle = withWriteTxSpy.mock.calls.length;

        firstExecution!.settle(outcome);
        await Promise.resolve();
        await Promise.resolve();
        expect(withWriteTxSpy.mock.calls.length).toBeGreaterThan(callsBeforeSettle);

        const restarting = real.restart();
        await jest.advanceTimersByTimeAsync(DISPOSE_DRAIN_TIMEOUT_MS);
        txRelease.resolve();
        await blocker;
        await restarting;

        const reclaimed = (await real.rows()).find((row) => row.id === id);
        expect(reclaimed?.status).toBe('running');
        expect(real.finished).toEqual([]);
        expect(real.executions).toHaveLength(1);

        real.executions[0]!.settle('complete');
        await real.pump();
        const finalRow = (await real.rows()).find((row) => row.id === id);
        expect(finalRow?.status).toBe('completed');
      } finally {
        await real.close();
      }
    } finally {
      withWriteTxSpy.mockRestore();
      await uninstallTestHost();
      jest.useRealTimers();
    }
  },
);

it('does not synthesize a failed snapshot when a retired finalizeJob write rejects', async () => {
  jest.useFakeTimers({ now: CLOCK_START });
  const withWriteTxSpy = jest.spyOn(db.dbService, 'withWriteTx');
  try {
    const real = await setup(db);
    try {
      const id = await real.enqueue(0);
      const txEntered = Promise.withResolvers<void>();
      const txRelease = Promise.withResolvers<void>();
      const blocker = db.dbService.withWriteTx(async () => {
        txEntered.resolve();
        await txRelease.promise;
      });
      await txEntered.promise;
      const callsBeforeSettle = withWriteTxSpy.mock.calls.length;

      real.executions[0]!.settle('complete');
      await Promise.resolve();
      await Promise.resolve();
      expect(withWriteTxSpy.mock.calls.length).toBeGreaterThan(callsBeforeSettle);
      db.failNextWriteTx(new Error('db closed during shutdown'));

      const restarting = real.restart();
      await jest.advanceTimersByTimeAsync(DISPOSE_DRAIN_TIMEOUT_MS);
      txRelease.resolve();
      await blocker;
      await restarting;

      expect(real.finished).toEqual([]);
      expect((await real.rows()).find((row) => row.id === id)?.status).toBe('running');
    } finally {
      await real.close();
    }
  } finally {
    withWriteTxSpy.mockRestore();
    await uninstallTestHost();
    jest.useRealTimers();
  }
});
