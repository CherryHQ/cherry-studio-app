import { bindWorkerSession, spawnSwarmWorkers } from '@/shared/swarm';

import {
  MemorySwarmStore,
  SwarmService,
  type SwarmWorkerDispatchInput,
  type SwarmWorkerDispatchResult,
  type SwarmWorkerExecutor,
} from '../index';

const coordinator = (sessionId: string) => ({ role: 'coordinator' as const, sessionId });
const worker = (
  swarmId: string,
  parentSessionId: string,
  memberName: string,
  answerId: string,
) => ({
  role: 'worker' as const,
  sessionId: `child-${memberName}`,
  parentSessionId,
  memberName,
  swarmId,
  answerId,
});

function createFakeExecutor(
  handler: (
    input: SwarmWorkerDispatchInput,
    helpers: {
      signal: AbortSignal;
      bind: (sessionId: string, answerId?: string) => Promise<void>;
    },
  ) => Promise<SwarmWorkerDispatchResult>,
) {
  const stoppedCalls: { parentSessionId: string; sessionId: string; answerId?: string }[] = [];
  const dispatchedInputs: SwarmWorkerDispatchInput[] = [];

  const executor: SwarmWorkerExecutor = {
    async assertStandardMode() {},
    async reconcileWorker() {
      return 'stopped';
    },
    async dispatchWorker(input, signal, onSessionBound) {
      dispatchedInputs.push(input);
      return handler(input, {
        signal,
        bind: async (sessionId, answerId = `ans:${sessionId}`) => {
          await onSessionBound?.({ sessionId, answerId });
        },
      });
    },
    async stopWorker(parentSessionId, sessionId, answerId) {
      stoppedCalls.push({ parentSessionId, sessionId, answerId });
    },
  };

  return { executor, stoppedCalls, dispatchedInputs };
}

describe('SwarmService', () => {
  test('spawns parallel workers, tracks centralized approval decisions, and propagates artifacts', async () => {
    const store = new MemorySwarmStore();
    const service = new SwarmService(store);
    const notifications = jest.fn();
    const unsubscribe = service.subscribe('parent-1', notifications);

    let releaseWorker!: () => void;
    const workerGate = new Promise<void>((resolve) => {
      releaseWorker = resolve;
    });

    const fake = createFakeExecutor(async (input, { bind }) => {
      const childId = `child-${input.memberName}`;
      await bind(childId, `ans-${input.memberName}`);
      if (input.memberName === 'researcher-1') {
        const approval = {
          answerId: 'ans-researcher-1',
          sessionId: childId,
          kind: 'approval' as const,
        };
        service.recordWorkerDecision({ ...approval, requestId: 'first', status: 'pending' });
        service.recordWorkerDecision({ ...approval, requestId: 'first', status: 'denied' });
        service.recordWorkerDecision({ ...approval, requestId: 'second', status: 'pending' });
        await workerGate;
        service.recordWorkerDecision({ ...approval, requestId: 'second', status: 'approved' });
      }
      return {
        sessionId: childId,
        answerId: `ans-${input.memberName}`,
        state: 'completed',
        report: `Findings from ${input.memberName}`,
        files:
          input.memberName === 'researcher-1'
            ? [{ fileEntryId: 'file-1', mediaType: 'text/markdown', filename: 'notes.md' }]
            : [],
      };
    });
    service.configureExecutor(fake.executor);

    const created = await service.createSwarm({
      parentSessionId: 'parent-1',
      title: 'Deep Research',
      goal: 'Evaluate mobile databases',
    });

    const spawnPromise = service.spawnWorkers({
      caller: coordinator(created.parentSessionId),
      swarmId: created.id,
      name: 'researcher',
      brief: 'Collect evidence',
      n: 2,
    });

    // Wait a tick for researcher-1 to bind and surface its pending approval decision
    await new Promise((resolve) => setTimeout(resolve, 20));
    const midRun = await store.get(created.id);
    expect(midRun?.pendingDecisions.filter((d) => d.status === 'pending')).toHaveLength(1);
    expect(midRun?.members.find((m) => m.name === 'researcher-1')?.status).toBe('blocked');
    expect(await service.resolveWorkerContext('child-researcher-1')).toEqual({
      swarmId: created.id,
      memberName: 'researcher-1',
      parentSessionId: 'parent-1',
    });

    releaseWorker();
    const outcome = await spawnPromise;

    expect(outcome.spawned).toHaveLength(2);
    expect(outcome.files).toEqual([
      { fileEntryId: 'file-1', mediaType: 'text/markdown', filename: 'notes.md' },
    ]);
    expect(outcome.run.artifacts).toHaveLength(1);
    expect(outcome.run.pendingDecisions.map((item) => [item.requestId, item.outcome])).toEqual([
      ['first', 'denied'],
      ['second', 'approved'],
    ]);
    expect(outcome.run.pendingDecisions.every((d) => d.status !== 'pending')).toBe(true);
    expect(outcome.run.members.find((m) => m.name === 'researcher-1')?.status).toBe('done');
    expect(outcome.run.members.find((m) => m.name === 'researcher-2')?.status).toBe('done');
    expect(notifications).toHaveBeenCalled();

    unsubscribe();
    await service.dispose();
  });

  test('wakes an existing worker session when addressed via @mention and preserves [blocked] posts', async () => {
    const store = new MemorySwarmStore();
    const service = new SwarmService(store);

    const fake = createFakeExecutor(async (input, { bind }) => {
      const childId = input.existingSessionId ?? `child-${input.memberName}`;
      await bind(childId, input.existingSessionId ? 'ans-2' : 'ans-1');
      if (input.existingSessionId) {
        // Worker explicitly posts [blocked] during follow-up run
        await service.postBoardMessage({
          swarmId: input.swarmId,
          caller: worker(input.swarmId, input.parentSessionId, input.memberName, 'ans-2'),
          text: '@coordinator [blocked] Still missing credentials.',
        });
        return {
          sessionId: childId,
          answerId: 'ans-2',
          state: 'completed',
          report: 'Waiting on credentials.',
          files: [],
        };
      }
      return {
        sessionId: childId,
        answerId: 'ans-1',
        state: 'completed',
        report: 'Initial draft ready.',
        files: [],
      };
    });
    service.configureExecutor(fake.executor);

    const run = await service.createSwarm({
      parentSessionId: 'parent-2',
      title: 'Follow-up Wake',
      goal: 'Test waking',
    });

    await service.spawnWorkers({
      caller: coordinator(run.parentSessionId),
      swarmId: run.id,
      name: 'reviewer',
      brief: 'Review code',
    });

    const wakeOutcome = await service.postBoardMessage({
      swarmId: run.id,
      caller: coordinator(run.parentSessionId),
      text: '@reviewer check auth edge cases',
      readSince: 0,
    });

    expect(wakeOutcome.wakeTargets).toEqual(['reviewer']);
    expect(wakeOutcome.wokenReceipts).toHaveLength(1);
    expect(fake.dispatchedInputs[1]?.existingSessionId).toBe('child-reviewer');
    // Explicit [blocked] post must not be overwritten to `done` when the worker turn finishes
    expect(wakeOutcome.run.members.find((m) => m.name === 'reviewer')?.status).toBe('blocked');

    await service.dispose();
  });

  test('cancels active worker sessions on stopMember, stopSwarm, and reconcileInterrupted', async () => {
    const store = new MemorySwarmStore();
    const service = new SwarmService(store);

    const fake = createFakeExecutor(async (input, { bind, signal }) => {
      const childId = `child-${input.memberName}`;
      await bind(childId, `ans-${input.memberName}`);
      await new Promise<void>((resolve) => {
        if (signal.aborted) return resolve();
        signal.addEventListener('abort', () => resolve(), { once: true });
      });
      return {
        sessionId: childId,
        answerId: `ans-${input.memberName}`,
        state: 'stopped',
        files: [],
      };
    });
    service.configureExecutor(fake.executor);

    const run = await service.createSwarm({
      parentSessionId: 'parent-3',
      title: 'Teardown Test',
      goal: 'Test clean cancellation',
    });

    const runningSpawn = service.spawnWorkers({
      caller: coordinator(run.parentSessionId),
      swarmId: run.id,
      name: 'worker',
      brief: 'Long running',
      n: 2,
    });

    await new Promise((resolve) => setTimeout(resolve, 20));
    await service.stopMember(
      run.id,
      'worker-1',
      coordinator(run.parentSessionId),
      'No longer needed',
    );
    expect(fake.stoppedCalls).toContainEqual({
      parentSessionId: 'parent-3',
      sessionId: 'child-worker-1',
      answerId: 'ans-worker-1',
    });

    const stopped = await service.stopSwarm(
      run.id,
      { role: 'user', sessionId: run.parentSessionId },
      'User stopped',
    );
    expect(stopped?.status).toBe('stopped');
    await runningSpawn;

    // Create another un-stopped active swarm on a separate conversation and reconcile it on restart
    const orphan = await service.createSwarm({
      parentSessionId: 'parent-3-orphan',
      title: 'Orphan Swarm',
      goal: 'Left running before crash',
    });
    await service.reconcileInterrupted();
    const reconciled = await store.get(orphan.id);
    expect(reconciled?.status).toBe('stopped');

    await service.dispose();
  });

  test('preserves parent originMessageId for worker-spawned helpers, aborts pre-bind stopMember, and retains artifacts after explicit [done]', async () => {
    const store = new MemorySwarmStore();
    const service = new SwarmService(store);
    let abortedPreBind = false;

    const fake = createFakeExecutor(async (input, { bind, signal }) => {
      if (input.memberName === 'slow-worker') {
        await new Promise<void>((resolve) => {
          if (signal.aborted) {
            abortedPreBind = true;
            return resolve();
          }
          signal.addEventListener(
            'abort',
            () => {
              abortedPreBind = true;
              resolve();
            },
            { once: true },
          );
        });
        return {
          sessionId: '',
          answerId: '',
          state: 'stopped',
          files: [],
        };
      }
      const childId = `child-${input.memberName}`;
      await bind(childId, `ans-${input.memberName}`);
      await service.postBoardMessage({
        swarmId: input.swarmId,
        caller: worker(
          input.swarmId,
          input.parentSessionId,
          input.memberName,
          `ans-${input.memberName}`,
        ),
        text: `@${input.memberName === 'helper' ? 'lead' : 'coordinator'} [done] Completed slice.`,
      });
      return {
        sessionId: childId,
        answerId: `ans-${input.memberName}`,
        state: 'completed',
        report: 'Done.',
        files:
          input.memberName === 'helper'
            ? [{ fileEntryId: 'helper-file-1', mediaType: 'text/plain', filename: 'helper.txt' }]
            : [],
      };
    });
    service.configureExecutor(fake.executor);

    const run = await service.createSwarm({
      parentSessionId: 'parent-4',
      originMessageId: 'parent-origin-msg',
      title: 'Helper & Abort Test',
      goal: 'Verify helper origin and pre-bind stop',
    });

    await service.spawnWorkers({
      caller: coordinator(run.parentSessionId),
      swarmId: run.id,
      name: 'lead',
      brief: 'Coordinate helper',
      originMessageId: 'parent-origin-msg',
    });

    // Worker spawns a helper; even if a worker-local originMessageId is supplied, parent origin must win
    const helperOutcome = await service.spawnWorkers({
      caller: worker(run.id, run.parentSessionId, 'lead', 'ans-lead'),
      swarmId: run.id,
      name: 'helper',
      brief: 'Assist lead',
      originMessageId: 'child-lead-local-msg',
    });
    expect(
      fake.dispatchedInputs.find((item) => item.memberName === 'helper')?.originMessageId,
    ).toBe('parent-origin-msg');
    expect(helperOutcome.run.artifacts.some((a) => a.fileEntryId === 'helper-file-1')).toBe(true);

    // Stopping a worker before onSessionBound commits still aborts its AbortController
    const slowPromise = service.spawnWorkers({
      caller: coordinator(run.parentSessionId),
      swarmId: run.id,
      name: 'slow-worker',
      brief: 'Hang before bind',
    });
    await new Promise((resolve) => setTimeout(resolve, 15));
    await service.stopMember(
      run.id,
      'slow-worker',
      coordinator(run.parentSessionId),
      'Cancelled early',
    );
    await slowPromise;
    expect(abortedPreBind).toBe(true);

    await service.dispose();
  });

  test('enforces 1-conversation = 1-persistent-swarm by resuming the existing Swarm without reviving stopped workers', async () => {
    const store = new MemorySwarmStore();
    const service = new SwarmService(store);

    const first = await service.createSwarm({
      parentSessionId: 'session-single',
      title: 'Initial Swarm',
      goal: 'Round 1 goal',
    });
    await service.spawnWorkers({
      caller: coordinator(first.parentSessionId),
      swarmId: first.id,
      name: 'researcher',
      brief: 'Investigate',
    });
    await store.saveRun(
      bindWorkerSession((await store.get(first.id))!, 'researcher', {
        sessionId: 'child-researcher',
        answerId: 'a',
      }),
    );
    await service.postBoardMessage({
      caller: worker(first.id, first.parentSessionId, 'researcher', 'a'),
      swarmId: first.id,
      text: '@coordinator [done] Findings ready.',
    });
    await service.spawnWorkers({
      caller: coordinator(first.parentSessionId),
      swarmId: first.id,
      name: 'temporary',
      brief: 'Temp worker',
    });
    await service.stopMember(
      first.id,
      'temporary',
      coordinator(first.parentSessionId),
      'No longer needed',
    );
    const completed = await service.completeSwarm({
      caller: coordinator(first.parentSessionId),
      swarmId: first.id,
      summary: 'Round 1 complete.',
    });

    // Calling createSwarm again on the same conversation resumes the single Swarm rather than duplicating
    const resumed = await service.createSwarm({
      parentSessionId: 'session-single',
      title: 'Follow-Up Swarm',
      goal: 'Round 2 goal',
    });

    expect(resumed.id).toBe(first.id);
    expect(resumed.status).toBe('active');
    expect(resumed.title).toBe('Follow-Up Swarm');
    expect(resumed.goal).toBe('Round 2 goal');
    expect(resumed.nextSeq).toBe(completed.nextSeq);
    expect(resumed.members.find((m) => m.name === 'researcher')?.status).toBe('done');
    expect(resumed.members.find((m) => m.name === 'temporary')?.status).toBe('stopped');
    expect(await service.listBySession('session-single')).toHaveLength(1);
    expect((await service.getBySession('session-single'))?.id).toBe(first.id);

    await service.dispose();
  });

  test('a done marker neither permits simultaneous dispatch nor hides the live turn from stop', async () => {
    const store = new MemorySwarmStore();
    const service = new SwarmService(store);
    const run = await service.createSwarm({ parentSessionId: 'p', title: 'title', goal: 'g' });
    const caller = coordinator('p');
    let ready!: () => void;
    const posted = new Promise<void>((resolve) => {
      ready = resolve;
    });
    const fake = createFakeExecutor(async (input, { bind, signal }) => {
      await bind('child-lead', 'answer');
      await service.postBoardMessage({
        swarmId: input.swarmId,
        caller: worker(run.id, 'p', 'lead', 'answer'),
        text: '[done]',
      });
      ready();
      await new Promise<void>((resolve) =>
        signal.addEventListener('abort', () => resolve(), { once: true }),
      );
      return { sessionId: 'child-lead', answerId: 'answer', state: 'stopped', files: [] };
    });
    service.configureExecutor(fake.executor);
    const pending = service.spawnWorkers({ swarmId: run.id, caller, name: 'lead', brief: 'work' });
    await posted;
    const again = await service.postBoardMessage({ swarmId: run.id, caller, text: '@lead again' });
    expect(again.wakeTargets).toEqual([]);
    const stopped = await service.stopSwarm(run.id, caller);
    await pending;
    expect(stopped.members[1]?.status).toBe('stopped');
    expect(fake.stoppedCalls).toEqual([
      { sessionId: 'child-lead', parentSessionId: 'p', answerId: 'answer' },
    ]);
  });

  test('automatic reports do not wake peers and nonstandard mode cannot post', async () => {
    const store = new MemorySwarmStore();
    const service = new SwarmService(store);
    const fake = createFakeExecutor(async (input, { bind }) => {
      const sessionId = 'child-' + input.memberName;
      await bind(sessionId, 'answer');
      return {
        sessionId,
        answerId: 'answer',
        state: 'completed',
        report: '@peer review',
        files: [],
      };
    });
    service.configureExecutor(fake.executor);
    const run = await service.createSwarm({ parentSessionId: 'p', title: 'title', goal: 'g' });
    const caller = coordinator('p');
    for (const name of ['peer', 'lead'])
      await service.spawnWorkers({ swarmId: run.id, caller, name, brief: 'work' });
    expect((await store.get(run.id))?.members[1]?.status).toBe('done');
    fake.executor.assertStandardMode = async () => {
      throw new Error('mode');
    };
    await expect(
      service.postUserMessage({ sessionId: 'p', swarmId: run.id, text: '@all' }),
    ).rejects.toThrow('mode');
    expect(fake.dispatchedInputs).toHaveLength(2);
  });

  test('recovery waits for live cancellation, preserves parked members and propagates errors', async () => {
    const store = new MemorySwarmStore();
    const service = new SwarmService(store);
    const fake = createFakeExecutor(async () => {
      throw new Error('unexpected');
    });
    service.configureExecutor(fake.executor);
    const run = await service.createSwarm({ parentSessionId: 'p', title: 'title', goal: 'g' });
    let active = spawnSwarmWorkers(run, { name: 'helper', brief: 'work', n: 3 }).run;
    for (const name of ['helper-1', 'helper-2', 'helper-3'])
      active = bindWorkerSession(active, name, {
        sessionId: name,
        answerId: 'a',
        delegation: { callId: 'call', originId: 'o', lastOriginId: 'o' },
      });
    await store.saveRun(active);
    fake.executor.reconcileWorker = async () => {
      throw new Error('cannot stop');
    };
    await expect(service.reconcileInterrupted()).rejects.toThrow('cannot stop');
    expect((await store.get(run.id))?.status).toBe('active');
    fake.executor.reconcileWorker = async (_, sessionId) =>
      sessionId === 'helper-1' ? 'completed' : sessionId === 'helper-2' ? 'stopped' : 'parked';
    await service.reconcileInterrupted();
    expect((await store.get(run.id))?.members.map((member) => member.status)).toEqual([
      'stopped',
      'done',
      'stopped',
      'waiting',
    ]);
  });
});
