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
import type { UniqueModelId } from '@/shared/data/types/model';
import type { SwarmDelegation } from '@/shared/swarm';

import type { RuntimeSubagentCall } from '../runtime';
import type { AgentSessionStore, SubagentStore } from '../sessionStore/AgentSessionStore';

type Context = Omit<RuntimeSubagentCall, 'taskId'> & {
  taskId?: number;
  swarm?: {
    id: string;
    memberName: string;
    fork: boolean;
    previousAnswerId?: string;
    delegation?: SwarmDelegation;
    bind(delegation: SwarmDelegation): Promise<void>;
  };
  parentId: string;
  originId: string;
  workspaceFolderId?: string | null;
};
type Dependencies = {
  store: AgentSessionStore;
  tasks: SubagentStore;
  enabled(): boolean;
  resolveModel(
    name: string,
    context: { agentId: string; fallbackModelId: UniqueModelId },
  ): Promise<UniqueModelId>;
  status(id: string): AgentSessionStatus | null;
  isIsolated(id: string): boolean;
  submit(task: SubagentTask, run: SubagentRun, steer: boolean, signal: AbortSignal): Promise<void>;
  stop(id: string, turnId: string): Promise<void>;
};

function newRun(
  { originId, callId, workspaceFolderId, userId, answerId }: Context,
  prompt: string,
): SubagentRun {
  return {
    originId,
    callId,
    prompt,
    workspaceFolderId: workspaceFolderId ?? null,
    userId,
    answerId,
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
  if (error) run.error = error;
}

// Pi owns scheduling and recovery. These records serve live controls and never drive startup.
export class SubagentCoordinator implements SubagentProtocol {
  private readonly tasks = new Map<string, SubagentTask>();
  private readonly admissions = new Map<
    string,
    { taskId?: number; answerId: string; controller: AbortController; done: Promise<void> }
  >();
  private readonly waiters = new Map<string, Set<() => void>>();
  private readonly listeners = new Set<(parentId: string) => void>();

  constructor(private readonly deps: Dependencies) {}

  suspend() {
    for (const { controller } of this.admissions.values()) controller.abort();
    this.admissions.clear();
    this.tasks.clear();
    for (const id of this.waiters.keys()) this.wake(id);
  }

  get(id: string) {
    return this.tasks.get(id);
  }

  ownerTaskId(id: string) {
    return this.admissions.get(id)?.taskId;
  }

  isStopping(id: string, answerId: string) {
    return this.get(id)?.runs.some((run) => run.answerId === answerId && run.state === 'stopping');
  }

  private owned(parentId: string) {
    return [...this.tasks.values()].filter((task) => task.parentId === parentId);
  }

  forget(parentId: string, removed?: Set<string>) {
    for (const task of this.owned(parentId)) {
      if (
        removed &&
        !removed.has(task.originId) &&
        !task.runs.some((run) => removed.has(run.originId))
      )
        continue;
      this.tasks.delete(task.id);
      this.wake(task.id);
    }
    this.changed(parentId);
  }

  subscribe = (listener: (parentId: string) => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  async activity(parentId: string): Promise<SubagentActivity[]> {
    return this.owned(parentId).flatMap(({ id, description, runs }) =>
      runs.map(({ originId, callId, answerId, answerStatus, state }) => ({
        id,
        description,
        originId,
        callId,
        answerId,
        hasAnswer: answerStatus !== undefined,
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

  private changed(parentId: string) {
    for (const listener of this.listeners) listener(parentId);
  }

  wake(id: string) {
    for (const wake of [...(this.waiters.get(id) ?? [])]) wake();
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

  async invoke(context: Context, command: SubagentCommand, signal: AbortSignal) {
    const { parentId, originId, sessionId, answerId } = context;
    signal.throwIfAborted();
    if (await this.deps.tasks.parentId(parentId))
      throw new Error('Recursive delegation is disabled.');
    if (context.swarm && command.action !== 'start' && command.action !== 'message')
      throw new Error('Invalid Swarm delegation.');
    if (command.action === 'list') {
      const tasks = await this.onBranch(parentId, originId);
      return Promise.all(tasks.map((task) => this.summary(task)));
    }
    if (context.swarm) {
      if (!this.deps.enabled()) throw new Error('Delegation is disabled.');
      if (command.action === 'message') {
        if (command.id !== sessionId) throw new Error('Unknown task in this conversation.');
        await this.verifySwarmStart(context);
      }
    }
    let task: SubagentTask | undefined;
    if (command.action === 'start') task = await this.start(context, command, signal);
    else if (command.action !== 'stop' && !this.get(command.id))
      task = await this.continueTask(context, command, signal);
    else task = (await this.onBranch(parentId, originId)).find((item) => item.id === command.id);
    if (
      !task ||
      task.id !== sessionId ||
      task.parentId !== parentId ||
      (context.swarm && task.callId !== (context.swarm.delegation?.callId ?? context.callId)) ||
      (!context.swarm && task.callId.startsWith('swarm:'))
    )
      throw new Error('Unknown task in this conversation.');
    signal.throwIfAborted();
    if (command.action === 'stop') {
      await Promise.all(
        task.runs
          .filter(isActiveSubagentRun)
          .map((run) => this.stopTask(parentId, task.id, run.answerId)),
      );
      return this.summary(task);
    }

    let run = task.runs.find((item) => item.answerId === answerId);
    if (!run) {
      const last = task.runs.at(-1)!;
      if (last.state === 'stopping' || last.state === 'stopped')
        throw new Error('The user stopped this task.');
      if (command.action === 'retry' && !['failed', 'interrupted'].includes(last.state))
        throw new Error('Only an unsuccessful task can be retried.');
      if (!this.deps.enabled()) throw new Error('Delegation is disabled.');
      run = newRun(context, command.action === 'message' ? command.message : last.prompt);
      task.runs.push(run);
    }
    try {
      if (context.swarm) {
        await context.swarm.bind({
          callId: task.callId,
          originId: task.originId,
          lastOriginId: originId,
        });
        signal.throwIfAborted();
      }
      this.changed(parentId);
      await this.execute(context, task, run, signal);
    } catch (error) {
      if (context.swarm && run.state === 'queued') finish(run, 'failed');
      throw error;
    } finally {
      if (signal.aborted && isActiveSubagentRun(run)) finish(run, 'stopped');
      this.changed(task.parentId);
    }
    return this.summary({ ...task, runs: task.runs.slice(0, task.runs.indexOf(run) + 1) });
  }

  private async onBranch(parentId: string, originId: string) {
    const path = await this.deps.tasks.path(parentId, originId);
    return this.owned(parentId).filter(
      (task) => path.has(task.originId) && task.runs.every((run) => path.has(run.originId)),
    );
  }

  // A Swarm start has no meta/subagent tool receipt. The immutable child owner
  // and spawn call bind the file record to this exact delegation. Each accepted
  // follow-up extends the previous branch, including across process restarts.
  private async verifySwarmStart(context: Context) {
    const { parentId, originId, sessionId, swarm } = context;
    const record = swarm?.delegation;
    if (
      !swarm ||
      !record ||
      !swarm.previousAnswerId ||
      !record.callId.startsWith(
        `swarm:${swarm.id}:${swarm.memberName}:${record.originId}:${swarm.fork ? 'fork' : 'fresh'}:`,
      )
    ) {
      throw new Error('Unknown task in this conversation.');
    }
    const children = await this.deps.tasks.list(parentId);
    const path = await this.deps.tasks.path(parentId, originId);
    const child = await this.deps.store.getSession(sessionId);
    if (
      !children.some((item) => item.id === sessionId && item.callId === record.callId) ||
      !path.has(record.originId) ||
      !path.has(record.lastOriginId) ||
      child?.activeNodeId !== swarm.previousAnswerId
    )
      throw new Error('Unknown task in this conversation.');
    const answer = await this.deps.store.getMessage(sessionId, swarm.previousAnswerId);
    if (
      answer?.role !== 'assistant' ||
      answer.status === 'pending' ||
      answer.status === 'streaming'
    )
      throw new Error('Worker answer is not settled.');
    if (answer.status === 'cancelled') throw new Error('The user stopped this task.');
  }

  // Pi can replay a follow-up without replaying its already completed start call.
  // Reattach just that attempt. No previous task list or parent tool result is needed.
  private async continueTask(
    context: Context,
    command: Extract<SubagentCommand, { action: 'message' | 'retry' }>,
    signal: AbortSignal,
  ) {
    const { parentId, originId, sessionId } = context;
    // Swarm grants are fixed by the host. A snapshot cannot confer additional
    // files, skills, workflows or primed tools.
    const start = context.swarm?.delegation
      ? {
          ...context.swarm.delegation,
          fork: context.swarm.fork,
          readOnly: false,
          fileEntryIds: [],
          primedTools: [],
          inheritedFileEntryIds: [],
          inheritedSkillIds: [],
          inheritedWorkflowIds: [],
        }
      : await this.deps.tasks.findStart(parentId, sessionId, originId);
    if (!start) return;
    const child = await this.deps.store.getSession(sessionId);
    if (!child?.model || !child.activeNodeId) return;
    const latest = await this.deps.store.getMessage(sessionId, child.activeNodeId);
    if (!latest || latest.role !== 'assistant') return;
    const replay = latest.id === context.answerId;
    if (!replay && latest.status === 'cancelled') throw new Error('The user stopped this task.');
    let prompt: string;
    if (command.action === 'retry') {
      if (!replay && latest.status !== 'error' && latest.status !== 'interrupted')
        throw new Error('Only an unsuccessful task can be retried.');
      const question =
        latest.parentId && (await this.deps.store.getMessage(sessionId, latest.parentId));
      if (!question) return;
      prompt = question.parts
        .filter((part) => part.type === 'text')
        .map((part) => part.text)
        .join('\n');
    } else prompt = command.message;
    if (!replay && !this.deps.enabled()) throw new Error('Delegation is disabled.');
    signal.throwIfAborted();
    const active = this.get(sessionId);
    if (active) return active;
    const task: SubagentTask = {
      id: sessionId,
      parentId,
      originId: start.originId,
      callId: start.callId,
      fork: start.fork,
      readOnly: start.readOnly,
      fileEntryIds: start.fileEntryIds,
      primedTools: start.primedTools,
      inheritedFileEntryIds: start.inheritedFileEntryIds ?? [],
      inheritedSkillIds: start.inheritedSkillIds ?? [],
      inheritedWorkflowIds: start.inheritedWorkflowIds ?? [],
      modelId: child.model,
      description: child.name,
      runs: [newRun(context, prompt)],
    };
    this.tasks.set(task.id, task);
    return task;
  }

  private async start(
    context: Context,
    command: Extract<SubagentCommand, { action: 'start' }>,
    signal: AbortSignal,
  ) {
    const { parentId, originId, sessionId, callId } = context;
    const current = this.get(sessionId);
    if (current?.parentId === parentId) return current;
    if (command.fork && command.model)
      throw new Error('An inherited conversation uses the parent model.');
    const origin = await this.deps.store.getMessage(parentId, originId);
    if (!origin?.modelId || origin.role !== 'assistant') throw new Error('Missing parent answer.');
    const parent = await this.deps.store.getSession(parentId);
    if (!parent) throw new Error('Missing parent session.');
    const existing = await this.deps.store.getSession(sessionId);
    if (existing && (context.swarm || (await this.deps.tasks.parentId(sessionId)) !== parentId))
      throw new Error('Unknown task in this conversation.');
    if (!existing && !this.deps.enabled()) throw new Error('Delegation is disabled.');
    const task: SubagentTask = {
      id: sessionId,
      parentId,
      originId,
      callId,
      description: command.description,
      modelId:
        existing?.model ??
        (command.model
          ? await this.deps.resolveModel(command.model, {
              agentId: parent.agentId,
              fallbackModelId: origin.modelId,
            })
          : origin.modelId),
      fork: command.fork,
      readOnly: command.read_only,
      fileEntryIds: [...new Set(command.file_entry_ids ?? [])],
      primedTools: [...new Set(command.tools ?? [])],
      inheritedFileEntryIds: [...new Set(context.inheritedFileEntryIds ?? [])],
      inheritedSkillIds: [...new Set(context.inheritedSkillIds ?? [])],
      inheritedWorkflowIds: [...new Set(context.inheritedWorkflowIds ?? [])],
      runs: [newRun(context, command.prompt)],
    };
    signal.throwIfAborted();
    if (!existing) await this.deps.tasks.create(task);
    signal.throwIfAborted();
    this.tasks.set(task.id, task);
    return task;
  }

  private async execute(
    context: Context,
    task: SubagentTask,
    run: SubagentRun,
    signal: AbortSignal,
  ) {
    const read = () => this.deps.store.getMessage(task.id, run.answerId);
    let answer = await read();
    // A native replay reattaches to the reserved answer, including one settled while offline.
    if (!answer && run.state === 'queued') {
      const parent = await this.deps.store.getMessage(task.parentId, run.originId);
      signal.throwIfAborted();
      const parentAllowsAdmit =
        parent?.status === 'pending' ||
        parent?.status === 'streaming' ||
        (Boolean(context.swarm) && parent?.status === 'success');
      if (!parentAllowsAdmit) {
        finish(run, 'stopped');
      } else if (run.state === 'queued') {
        await this.admit(context, task, run, signal);
        answer = await read();
      }
    }
    while (isActiveSubagentRun(run)) {
      signal.throwIfAborted();
      if (this.get(task.id) !== task) throw new Error('Task removed.');
      if (this.deps.isIsolated(task.id) || this.deps.isIsolated(task.parentId)) {
        finish(run, 'interrupted');
        break;
      }
      if (!answer) {
        finish(run, run.state === 'stopping' ? 'stopped' : 'interrupted');
        break;
      }
      const firstAnswer = run.answerStatus === undefined;
      run.answerStatus = answer.status;
      if (answer.status !== 'pending' && answer.status !== 'streaming') {
        const error = answer.parts.find((part) => part.type === 'data-error');
        finish(
          run,
          answer.status === 'cancelled'
            ? 'stopped'
            : answer.status === 'success'
              ? 'completed'
              : answer.status === 'error'
                ? 'failed'
                : 'interrupted',
          error?.data.message,
        );
        break;
      }
      if (run.state === 'queued') run.state = 'running';
      if (firstAnswer) this.changed(task.parentId);
      await this.wait(task.id, signal);
      answer = await read();
    }
  }

  private async admit(context: Context, task: SubagentTask, run: SubagentRun, signal: AbortSignal) {
    // Host admission is exclusive per session. Independent children never wait on this.
    while (this.admissions.has(task.id)) await this.admissions.get(task.id)!.done;
    signal.throwIfAborted();
    if (run.state !== 'queued' || this.get(task.id) !== task) return;
    const controller = new AbortController();
    const cancel = () => controller.abort(signal.reason);
    signal.addEventListener('abort', cancel, { once: true });
    const steer = task.runs.some((item) => item.state === 'running');
    const done = this.deps
      .submit(task, run, steer, controller.signal)
      .then(() => {
        if (run.state === 'queued') run.state = 'running';
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          finish(run, 'failed', error instanceof Error ? error.message : 'Task admission failed.');
      })
      .finally(() => {
        signal.removeEventListener('abort', cancel);
        if (this.admissions.get(task.id)?.controller === controller)
          this.admissions.delete(task.id);
      });
    this.admissions.set(task.id, {
      taskId: context.taskId,
      answerId: run.answerId,
      controller,
      done,
    });
    await done;
    signal.throwIfAborted();
  }

  async stopTask(parentId: string, taskId: string, answerId: string) {
    const task = this.get(taskId);
    if (!task || task.parentId !== parentId) return;
    const run = task.runs.find((item) => item.answerId === answerId);
    if (!run || (run.state !== 'queued' && run.state !== 'running')) return;
    const previous = run.state;
    run.state = 'stopping';
    this.changed(parentId);
    const admission = this.admissions.get(taskId);
    try {
      if (admission?.answerId === answerId) {
        admission.controller.abort();
        await admission.done;
      }
      // The caller may already be leaving its Pi wait. Stop a continued conversation
      // directly as its native owner is the original start task.
      if (this.deps.isIsolated(taskId)) return;
      const answer = await this.deps.store.getMessage(taskId, answerId);
      if (answer?.turnId && (answer.status === 'pending' || answer.status === 'streaming'))
        await this.deps.stop(taskId, answer.turnId);
    } catch (error) {
      if (run.state === 'stopping') {
        run.state = previous;
        this.changed(parentId);
      }
      throw error;
    } finally {
      this.wake(taskId);
    }
  }

  async stopOwned(parentId: string, originId?: string) {
    await Promise.all(
      this.owned(parentId).flatMap((task) =>
        task.runs
          .filter((run) => isActiveSubagentRun(run) && (!originId || originId === run.originId))
          .map((run) => this.stopTask(parentId, task.id, run.answerId)),
      ),
    );
  }
}
