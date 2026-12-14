import { v7 as uuid } from 'uuid';

import {
  isActiveSubagentRun,
  type SubagentActivity,
  type AgentMessageView,
  type AgentSessionStatus,
  type SubagentCommand,
  type SubagentProtocol,
  type SubagentRun,
  type SubagentSummary,
  type SubagentTask,
} from '@/shared/contracts/agent';
import { loggerService } from '@/shared/core/logger/LoggerService';
import type { UniqueModelId } from '@/shared/data/types/model';

import type { AgentSessionStore, SubagentStore } from '../sessionStore/AgentSessionStore';

const logger = loggerService.withContext('SubagentCoordinator');
type Context = {
  parentId: string;
  originId: string;
  callId: string;
  workspaceFolderId?: string | null;
};
type Dependencies = {
  store: AgentSessionStore;
  tasks: SubagentStore;
  enabled(): boolean;
  resolveModel(name: string): Promise<UniqueModelId>;
  status(id: string): AgentSessionStatus | null;
  isIsolated(id: string): boolean;
  submit(task: SubagentTask, run: SubagentRun, steer: boolean, signal: AbortSignal): Promise<void>;
  stop(id: string, turnId: string): Promise<void>;
};

const MAX_PARALLEL_TASKS = 3;
const MAX_CHILD_TURNS = 24;

function newRun({ originId, callId, workspaceFolderId }: Context, prompt: string): SubagentRun {
  return {
    originId,
    callId,
    prompt,
    workspaceFolderId: workspaceFolderId ?? null,
    createdAt: Date.now(),
    userId: uuid(),
    answerId: uuid(),
    state: 'queued',
  };
}

function report(message?: AgentMessageView | null) {
  if (!message) return;
  // Native citation IDs are scoped to the private transcript. Carry the verified URL
  // in the report so the parent can cite it even after a conversation is forked.
  const urls = new Map(
    message.parts.flatMap((part) =>
      part.type === 'source-url' ? [[part.sourceId, part.url] as const] : [],
    ),
  );
  return message.parts
    .flatMap((part) => (part.type === 'text' ? [part.text] : []))
    .join('\n')
    .replace(/\[cite:([\w-]+)\]/g, (marker, id: string) => {
      const url = urls.get(id);
      return url ? `<${url}>` : marker;
    })
    .trim();
}

function finish(
  run: SubagentRun,
  state: 'stopped' | 'completed' | 'failed' | 'interrupted',
  error?: string,
) {
  run.state = state;
  run.endedAt = Date.now();
  if (error) run.error = error;
}

/**
 * Serializes admission and recovery decisions only. Model calls, approvals and tool
 * waits run outside this line. Every submission ID is saved before calling the Host.
 */
export class SubagentCoordinator implements SubagentProtocol {
  private line: Promise<unknown> = Promise.resolve();
  private readonly admissions = new Map<
    string,
    { parentId: string; originId: string; answerId: string; controller: AbortController }
  >();
  private readonly stopping = new Set<{ parentId: string; originId?: string }>();
  private readonly listeners = new Set<(parentId: string) => void>();
  private timer?: ReturnType<typeof setTimeout>;
  private generation?: AbortSignal;
  private readonly waiters = new Map<string, Set<() => void>>();

  constructor(private readonly deps: Dependencies) {}

  resume(signal: AbortSignal) {
    this.generation = signal;
    this.wake();
  }

  suspend() {
    this.generation = undefined;
    for (const { controller } of this.admissions.values()) controller.abort();
    clearTimeout(this.timer);
    this.timer = undefined;
    for (const waiters of this.waiters.values()) for (const wake of [...waiters]) wake();
    return this.line;
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.line.then(fn, fn);
    this.line = next.catch(() => undefined);
    return next;
  }

  subscribe = (listener: (parentId: string) => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  get = (id: string) => this.deps.tasks.get(id);

  async activity(parentId: string): Promise<SubagentActivity[]> {
    const tasks = await this.deps.tasks.list(parentId);
    if (!tasks.length) return [];
    const answers = await this.deps.tasks.answerIds(parentId);
    return tasks.flatMap(({ id, description, runs }) =>
      runs.map(({ originId, callId, answerId, state }) => ({
        id,
        description,
        originId,
        callId,
        answerId,
        hasAnswer: answers.has(answerId),
        state,
      })),
    );
  }

  private async summary(task: SubagentTask): Promise<SubagentSummary> {
    const costs = new Map<string, number>();
    const files = new Map<string, SubagentSummary['files'][number]>();
    let totalTokens = 0;
    let unpriced = false;
    let lastReport: string | undefined;
    for (const run of task.runs) {
      if (this.deps.isIsolated(task.id)) break;
      const message = await this.deps.store.getMessage(task.id, run.answerId);
      const stats = message?.stats;
      totalTokens += stats?.totalTokens ?? 0;
      if (stats?.unpricedRequestCount) unpriced = true;
      for (const item of stats?.costs ?? [])
        costs.set(item.currency, (costs.get(item.currency) ?? 0) + item.amount);
      // Usage is cumulative. Only this call's new artifacts can become parent drafts.
      if (run !== task.runs.at(-1) || run.state !== 'completed') continue;
      for (const part of message?.parts ?? []) {
        if (part.type === 'file' && part.purpose === 'artifact')
          files.set(part.fileEntryId, {
            fileEntryId: part.fileEntryId,
            mediaType: part.mediaType,
            filename: part.filename,
          });
      }
      lastReport = report(message);
    }
    const status = this.deps.status(task.id)?.status;
    return {
      ...task,
      totalTokens,
      unpriced,
      files: [...files.values()],
      costs: Array.from(costs, ([currency, amount]) => ({ currency, amount })),
      ...(lastReport ? { report: lastReport } : {}),
      ...(status === 'awaiting-approval' || status === 'awaiting-input' ? { waiting: status } : {}),
    };
  }

  private async save(task: SubagentTask) {
    await this.deps.tasks.save(task);
    const admission = this.admissions.get(task.id);
    if (
      admission &&
      task.runs.some((run) => run.answerId === admission.answerId && run.state === 'stopping')
    )
      admission.controller.abort();
    for (const wake of [...(this.waiters.get(task.id) ?? [])]) wake();
    this.historyChanged(task.parentId);
  }

  historyChanged(parentId: string) {
    for (const listener of this.listeners) listener(parentId);
  }

  private isStopping(parentId: string, originId: string) {
    return [...this.stopping].some(
      (stop) => stop.parentId === parentId && (!stop.originId || stop.originId === originId),
    );
  }

  // A restored Pi child can wake before the first reconciliation pass.
  async canExecute(task: SubagentTask, answerId: string) {
    const run = task.runs.find((item) => item.answerId === answerId);
    return (
      !!run &&
      (run.state === 'queued' || run.state === 'running') &&
      !this.deps.isIsolated(task.parentId) &&
      (await this.deps.tasks.isAnswerOpen(task.parentId, run.originId)) &&
      !this.isStopping(task.parentId, run.originId)
    );
  }

  async invoke(context: Context, command: SubagentCommand, signal: AbortSignal) {
    const { parentId, originId, callId } = context;
    signal.throwIfAborted();
    if (await this.get(parentId)) throw new Error('Recursive delegation is disabled.');
    if (command.action === 'list')
      return Promise.all(
        (await this.deps.tasks.list(parentId, originId)).map((task) => this.summary(task)),
      );
    const task = await this.serial(async () => {
      signal.throwIfAborted();
      if (command.action !== 'start') return this.change(context, command);
      const previous = (await this.deps.tasks.list(parentId)).find(
        (t) => t.originId === originId && t.callId === callId,
      );
      if (previous) return previous;
      if (!this.deps.enabled()) throw new Error('Delegation is disabled.');
      const origin = await this.deps.store.getMessage(parentId, originId);
      if (!origin?.modelId || origin.role !== 'assistant')
        throw new Error('Missing parent answer.');
      if (command.fork && command.model)
        throw new Error('An inherited conversation uses the parent model.');
      const task: SubagentTask = {
        parentId,
        originId,
        callId,
        id: uuid(),
        createdAt: Date.now(),
        description: command.description,
        modelId: command.model ? await this.deps.resolveModel(command.model) : origin.modelId,
        maxTurns: MAX_CHILD_TURNS,
        fork: command.fork,
        runs: [newRun(context, command.prompt)],
      };
      signal.throwIfAborted();
      await this.save(task);
      return task;
    });
    this.wake();
    if (command.action === 'stop') return this.summary(task);

    // Parallel calls wait outside the admission lock. Pi joins the results in the original
    // tool round, including after recovery, without submitting another user message.
    for (;;) {
      signal.throwIfAborted();
      const current = await this.get(task.id);
      if (!current) throw new Error('Task removed.');
      const index = current.runs.findIndex(
        (run) => run.originId === originId && run.callId === callId,
      );
      if (index < 0) throw new Error('Task run removed.');
      if (!isActiveSubagentRun(current.runs[index]!))
        return this.summary({ ...current, runs: current.runs.slice(0, index + 1) });
      await this.wait(task.id, signal);
    }
  }

  // Wake on a durable state transition. The timeout also covers a commit racing subscription.
  private wait(id: string, signal: AbortSignal) {
    return new Promise<void>((resolve) => {
      const group = this.waiters.get(id) ?? new Set<() => void>();
      this.waiters.set(id, group);
      const wake = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', wake);
        group.delete(wake);
        if (!group.size) this.waiters.delete(id);
        resolve();
      };
      const timer = setTimeout(wake, 5000);
      group.add(wake);
      signal.addEventListener('abort', wake, { once: true });
      if (signal.aborted) wake();
    });
  }

  private async change(
    context: Context,
    command: Exclude<SubagentCommand, { action: 'start' | 'list' }>,
  ) {
    const { parentId, originId, callId } = context;
    const task = (await this.deps.tasks.list(parentId, originId)).find(
      (item) => item.id === command.id,
    );
    if (!task) throw new Error('Unknown task in this conversation.');
    const key = JSON.stringify([originId, callId]);
    if (
      task.runs.some(
        (run) => (run.originId === originId && run.callId === callId) || run.stopKey === key,
      )
    )
      return task;
    if (task.runs.some((run) => run.state === 'stopping')) throw new Error('Task is stopping.');
    const last = task.runs.at(-1)!;
    if (command.action === 'stop') {
      if (!task.runs.some(isActiveSubagentRun)) throw new Error('This task is no longer running.');
      this.markStopping(task, undefined, key);
    } else {
      if (last.state === 'stopped') throw new Error('The user stopped this task.');
      if (!this.deps.enabled()) throw new Error('Delegation is disabled.');
      if (command.action === 'retry' && !['failed', 'interrupted'].includes(last.state))
        throw new Error('Only an unsuccessful task can be retried.');
      task.runs.push(newRun(context, command.action === 'retry' ? last.prompt : command.message));
    }
    await this.save(task);
    return task;
  }

  private markStopping(task: SubagentTask, originId?: string, key?: string) {
    let changed = false;
    for (const run of task.runs) {
      if (originId && run.originId !== originId) continue;
      if (run.state !== 'queued' && run.state !== 'running') continue;
      if (key) run.stopKey = key;
      // A queued run can already have a reserved answer if the app stopped mid-admission.
      run.state = 'stopping';
      changed = true;
    }
    return changed;
  }

  async stopTask(parentId: string, taskId: string, answerId: string) {
    await this.serial(async () => {
      const task = await this.get(taskId);
      if (!task || task.parentId !== parentId) return;
      const run = task.runs.find((item) => item.answerId === answerId);
      if (!run || (run.state !== 'queued' && run.state !== 'running')) return;
      // The answer may have finished before the coordinator observed its final state.
      const answer = await this.deps.store.getMessage(taskId, answerId);
      if (answer && answer.status !== 'pending' && answer.status !== 'streaming') return;
      run.state = 'stopping';
      await this.save(task);
    });
    this.wake();
  }

  async stopOwned(parentId: string, originId?: string) {
    // A cancellation must reach discovery/preflight immediately, even while the
    // serialized store is reading a batch of older queued calls.
    const stop = { parentId, originId };
    this.stopping.add(stop);
    for (const admission of this.admissions.values())
      if (admission.parentId === parentId && (!originId || admission.originId === originId))
        admission.controller.abort();
    try {
      await this.serial(async () => {
        for (const task of await this.deps.tasks.list(parentId))
          if (this.markStopping(task, originId)) await this.save(task);
      });
    } finally {
      this.stopping.delete(stop);
      this.wake();
    }
  }

  private start(task: SubagentTask, run: SubagentRun, steer: boolean, generation: AbortSignal) {
    const { parentId } = task;
    const { originId } = run;
    const controller = new AbortController();
    this.admissions.set(task.id, { parentId, originId, answerId: run.answerId, controller });
    // A slow model preflight must not own the queue. Settlement reads the current
    // record again because stop or deletion may have occurred during submission.
    void this.deps
      .submit(task, run, steer, controller.signal)
      .then(
        () => undefined,
        (error: unknown) => (error instanceof Error ? error : new Error('Task admission failed.')),
      )
      .then((error) =>
        this.serial(async () => {
          if (generation.aborted || generation !== this.generation) return;
          const current = await this.get(task.id);
          const next = current?.runs.find((item) => item.answerId === run.answerId);
          if (!current || next?.state !== 'queued') return;
          if (error && !(await this.deps.store.getMessage(task.id, run.answerId)))
            finish(next, 'failed', error.message);
          else next.state = 'running';
          await this.save(current);
        }),
      )
      .catch((error) => logger.warn('Could not persist subagent admission', { error }))
      .finally(() => {
        this.admissions.delete(task.id);
        this.wake();
      });
  }

  wake(delay = 0) {
    if (!this.generation || this.generation.aborted) return;
    if (this.timer && delay) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.serial(() => this.reconcile()).catch((error) => {
        logger.warn('Subagent reconciliation failed', { error });
        this.wake(3000);
      });
    }, delay);
  }

  private async reconcileTask(
    task: SubagentTask,
    signal: AbortSignal,
    openAnswers: Map<string, boolean>,
  ) {
    for (const run of task.runs) {
      if (signal.aborted || signal !== this.generation) return;
      if (!isActiveSubagentRun(run)) continue;
      if (this.deps.isIsolated(task.id) || this.deps.isIsolated(task.parentId)) {
        finish(run, 'interrupted');
        await this.save(task);
        continue;
      }
      const answer = await this.deps.store.getMessage(task.id, run.answerId);
      // On restart a cancelled or failed parent may have settled before its stop was saved.
      if (
        run.state !== 'stopping' &&
        (!answer || answer.status === 'pending' || answer.status === 'streaming')
      ) {
        if (!openAnswers.has(run.originId))
          openAnswers.set(
            run.originId,
            await this.deps.tasks.isAnswerOpen(task.parentId, run.originId),
          );
        if (!openAnswers.get(run.originId)) {
          if (answer) run.state = 'stopping';
          else finish(run, 'stopped');
          await this.save(task);
          if (!answer) continue;
        }
      }
      if (!answer) {
        if (run.state !== 'queued') {
          finish(run, run.state === 'stopping' ? 'stopped' : 'interrupted');
          await this.save(task);
        }
        continue;
      }
      if (answer.status === 'pending' || answer.status === 'streaming') {
        if (run.state === 'stopping' && answer.turnId) await this.deps.stop(task.id, answer.turnId);
        else if (run.state === 'queued') {
          run.state = 'running';
          await this.save(task);
        }
        continue;
      }
      const error = answer.parts.find((part) => part.type === 'data-error');
      finish(
        run,
        run.state === 'stopping' || answer.status === 'cancelled'
          ? 'stopped'
          : answer.status === 'success'
            ? 'completed'
            : answer.status === 'error'
              ? 'failed'
              : 'interrupted',
        error?.data.message,
      );
      await this.save(task);
    }
  }

  private async reconcile() {
    const signal = this.generation;
    if (!signal || signal.aborted) return;
    const tasks = await this.deps.tasks.pending();
    const occupied = new Map<string, number>();
    const openAnswers = new Map<string, boolean>();
    const deferred = new Set<string>();
    for (const task of tasks) {
      try {
        if (!this.admissions.has(task.id)) await this.reconcileTask(task, signal, openAnswers);
      } catch (error) {
        // Retry transient failures for this child without blocking unrelated chats.
        deferred.add(task.id);
        logger.warn('Could not reconcile a subagent', { error, sessionId: task.id });
      }
      if (
        this.admissions.has(task.id) ||
        task.runs.some((run) => run.state === 'running' || run.state === 'stopping')
      )
        occupied.set(task.parentId, (occupied.get(task.parentId) ?? 0) + 1);
    }
    for (const task of tasks) {
      if (signal.aborted || signal !== this.generation) return;
      const used = occupied.get(task.parentId) ?? 0;
      const active = task.runs.some((run) => run.state === 'running');
      const next = task.runs.find((run) => run.state === 'queued');
      if (
        !next ||
        this.admissions.has(task.id) ||
        deferred.has(task.id) ||
        (!active && used >= MAX_PARALLEL_TASKS) ||
        task.runs.some((run) => run.state === 'stopping') ||
        this.isStopping(task.parentId, next.originId)
      )
        continue;
      this.start(task, next, active, signal);
      if (!active) occupied.set(task.parentId, used + 1);
    }
    if (tasks.some((task) => task.runs.some(isActiveSubagentRun))) this.wake(2500);
  }
}
