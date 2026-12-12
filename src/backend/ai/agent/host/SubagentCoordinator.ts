import { v7 as uuid } from 'uuid';

import {
  SubagentCommandSchema,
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
type Context = { parentId: string; originId: string; callId: string };
type Dependencies = {
  store: AgentSessionStore;
  tasks: SubagentStore;
  settings(): { enabled: boolean; modelId: string | null; parallelism: number; maxTurns: number };
  resolveModel(name: string): Promise<UniqueModelId>;
  status(id: string): AgentSessionStatus | null;
  submit(task: SubagentTask, run: SubagentRun, steer: boolean): Promise<void>;
  stop(id: string, turnId: string): Promise<void>;
  deliver(task: SubagentSummary, run: SubagentRun): Promise<void>;
};

function newRun(key: string, prompt: string, background: boolean): SubagentRun {
  return {
    key,
    prompt,
    background,
    createdAt: Date.now(),
    userId: uuid(),
    answerId: uuid(),
    state: 'queued',
  };
}

function isActiveSubagentRun(run: SubagentRun) {
  return run.state === 'running' || run.state === 'queued' || run.state === 'stopping';
}

function report(message?: AgentMessageView | null) {
  return message?.parts
    .flatMap((part) => (part.type === 'text' ? [part.text] : []))
    .join('\n')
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
  if (run.background && state !== 'stopped')
    run.delivery = { userId: uuid(), answerId: uuid(), sent: false };
}

/**
 * Serializes admission and recovery decisions only. Model calls, approvals and foreground
 * waits run outside this line. Every submission ID is saved before calling the Host.
 */
export class SubagentCoordinator implements SubagentProtocol {
  private line: Promise<unknown> = Promise.resolve();
  private readonly listeners = new Set<() => void>();
  private timer?: ReturnType<typeof setTimeout>;
  private generation?: AbortSignal;
  private readonly foreground = new Map<string, Set<() => void>>();

  constructor(private readonly deps: Dependencies) {}

  resume(signal: AbortSignal) {
    this.generation = signal;
    this.wake();
  }

  suspend() {
    this.generation = undefined;
    clearTimeout(this.timer);
    this.timer = undefined;
    for (const waiters of this.foreground.values()) for (const wake of [...waiters]) wake();
    return this.line;
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.line.then(fn, fn);
    this.line = next.catch(() => undefined);
    return next;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  get = (id: string) => this.deps.tasks.get(id);

  async list(parentId: string) {
    const tasks = await this.deps.tasks.list(parentId);
    return Promise.all(tasks.map((task) => this.summary(task)));
  }

  private async summary(task: SubagentTask): Promise<SubagentSummary> {
    const costs = new Map<string, number>();
    const files = new Map<string, SubagentSummary['files'][number]>();
    let totalTokens = 0;
    let unpriced = false;
    let lastReport: string | undefined;
    for (const run of task.runs) {
      const message = await this.deps.store.getMessage(task.id, run.answerId);
      const stats = message?.stats;
      totalTokens += stats?.totalTokens ?? 0;
      if (stats?.unpricedRequestCount) unpriced = true;
      for (const item of stats?.costs ?? [])
        costs.set(item.currency, (costs.get(item.currency) ?? 0) + item.amount);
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
    for (const wake of [...(this.foreground.get(task.id) ?? [])]) wake();
    for (const listener of this.listeners) listener();
  }

  async control(parentId: string, command: Parameters<SubagentProtocol['control']>[1]) {
    const parsed = SubagentCommandSchema.parse(command);
    if (parsed.action === 'start' || parsed.action === 'list')
      throw new Error('Invalid task action.');
    await this.serial(() => this.change(parentId, parsed, uuid(), true));
    this.wake();
  }

  async invoke(context: Context, command: SubagentCommand, signal: AbortSignal) {
    const { parentId, originId, callId } = context;
    const key = JSON.stringify([originId, callId]);
    signal.throwIfAborted();
    if (await this.get(parentId)) throw new Error('Recursive delegation is disabled.');
    if (command.action === 'list') return this.list(parentId);
    const task = await this.serial(async () => {
      signal.throwIfAborted();
      if (command.action !== 'start') return this.change(parentId, command, key, false);
      const previous = (await this.deps.tasks.list(parentId)).find(
        (t) => t.originId === originId && t.callId === callId,
      );
      if (previous) return previous;
      const settings = this.deps.settings();
      if (!settings.enabled) throw new Error('Delegation is disabled.');
      const origin = await this.deps.store.getMessage(parentId, originId);
      if (!origin?.modelId || origin.role !== 'assistant')
        throw new Error('Missing parent answer.');
      if (command.fork && command.model)
        throw new Error('An inherited conversation uses the parent model.');
      const model = command.fork ? undefined : (command.model ?? settings.modelId);
      const task: SubagentTask = {
        ...context,
        id: uuid(),
        createdAt: Date.now(),
        description: command.description,
        modelId: model ? await this.deps.resolveModel(model) : origin.modelId,
        maxTurns: settings.maxTurns,
        fork: command.fork,
        runs: [newRun(key, command.prompt, command.background)],
      };
      signal.throwIfAborted();
      await this.save(task);
      return task;
    });
    this.wake();
    if (command.action === 'start' && !command.background) {
      for (;;) {
        signal.throwIfAborted();
        const current = await this.get(task.id);
        if (!current) throw new Error('Task removed.');
        if (!current.runs.some(isActiveSubagentRun)) return this.summary(current);
        await this.wait(task.id, signal);
      }
    }
    return this.summary(task);
  }

  // Wake on a durable state transition. The timeout also covers a commit racing subscription.
  private wait(id: string, signal: AbortSignal) {
    return new Promise<void>((resolve) => {
      const group = this.foreground.get(id) ?? new Set<() => void>();
      this.foreground.set(id, group);
      const wake = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', wake);
        group.delete(wake);
        if (!group.size) this.foreground.delete(id);
        resolve();
      };
      const timer = setTimeout(wake, 5000);
      group.add(wake);
      signal.addEventListener('abort', wake, { once: true });
      if (signal.aborted) wake();
    });
  }

  private async change(
    parentId: string,
    command: Parameters<SubagentProtocol['control']>[1],
    key: string,
    user: boolean,
  ) {
    const task = await this.get(command.id);
    if (!task || task.parentId !== parentId) throw new Error('Unknown task in this conversation.');
    if (task.runs.some((run) => run.key === key || run.stopKey === key)) return task;
    if (task.runs.some((run) => run.state === 'stopping')) throw new Error('Task is stopping.');
    const last = task.runs.at(-1)!;
    if (command.action === 'stop') {
      if (!task.runs.some(isActiveSubagentRun)) throw new Error('This task is no longer running.');
      for (const run of task.runs.filter(isActiveSubagentRun)) {
        run.stopKey = key;
        if (run.state === 'queued') finish(run, 'stopped');
        else run.state = 'stopping';
      }
    } else {
      if (!user && last.state === 'stopped') throw new Error('The user stopped this task.');
      if (command.action === 'retry' && !['failed', 'interrupted'].includes(last.state))
        throw new Error('Only an unsuccessful task can be retried.');
      task.runs.push(
        newRun(
          key,
          command.action === 'retry' ? last.prompt : command.message,
          !isActiveSubagentRun(last) || last.background,
        ),
      );
    }
    await this.save(task);
    return task;
  }

  async stopOwned(parentId: string, originId?: string) {
    await this.serial(async () => {
      for (const task of await this.deps.tasks.list(parentId)) {
        if (originId && task.originId !== originId) continue;
        if (
          task.runs.some((run) => run.state === 'stopping') ||
          !task.runs.some((run) => isActiveSubagentRun(run) && (!originId || !run.background))
        )
          continue;
        await this.change(parentId, { action: 'stop', id: task.id }, uuid(), true);
      }
    });
    this.wake();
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

  private async reconcile() {
    const signal = this.generation;
    if (!signal || signal.aborted) return;
    const tasks = await this.deps.tasks.pending();
    const occupied = new Map<string, number>();
    for (const task of tasks) {
      for (const run of task.runs) {
        if (signal.aborted || signal !== this.generation) return;
        if (!isActiveSubagentRun(run)) continue;
        const answer = await this.deps.store.getMessage(task.id, run.answerId);
        if (!answer) {
          if (run.state !== 'queued') {
            finish(run, run.state === 'stopping' ? 'stopped' : 'interrupted');
            await this.save(task);
          }
          continue;
        }
        if (answer.status === 'pending' || answer.status === 'streaming') {
          if (run.state === 'stopping' && answer.turnId)
            await this.deps.stop(task.id, answer.turnId);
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
      if (task.runs.some((run) => run.state === 'running' || run.state === 'stopping'))
        occupied.set(task.parentId, (occupied.get(task.parentId) ?? 0) + 1);
    }
    for (const task of tasks) {
      if (signal.aborted || signal !== this.generation) return;
      const used = occupied.get(task.parentId) ?? 0;
      const active = task.runs.some((run) => run.state === 'running');
      const next = task.runs.find((run) => run.state === 'queued');
      if (
        next &&
        (active || used < this.deps.settings().parallelism) &&
        !task.runs.some((run) => run.state === 'stopping')
      ) {
        try {
          await this.deps.submit(task, next, active);
          next.state = 'running';
          if (!active) occupied.set(task.parentId, used + 1);
        } catch (error) {
          if (signal.aborted || signal !== this.generation) return;
          if (await this.deps.store.getMessage(task.id, next.answerId)) next.state = 'running';
          else
            finish(
              next,
              'failed',
              error instanceof Error ? error.message : 'Task admission failed.',
            );
        }
        await this.save(task);
      }
      for (const run of task.runs) {
        if (!run.delivery || run.delivery.sent) continue;
        if (
          run === task.runs.at(-1) &&
          !(await this.deps.store.getMessage(task.parentId, run.delivery.answerId))
        ) {
          const status = this.deps.status(task.parentId)?.status;
          if (
            status &&
            ['running', 'awaiting-approval', 'awaiting-input', 'cancelling'].includes(status)
          )
            continue;
          try {
            await this.deps.deliver(await this.summary(task), run);
          } catch (error) {
            logger.warn('Subagent delivery deferred', { error });
            continue;
          }
        }
        run.delivery.sent = true;
        await this.save(task);
      }
    }
    if (tasks.length) this.wake(2500);
  }
}
