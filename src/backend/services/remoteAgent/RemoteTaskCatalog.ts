import type {
  AgentResult,
  ContentRef,
  TaskDetail,
  TaskRun,
} from '@cherrystudio/remote-protocol/agent';
import { toByteArray } from 'base64-js';
import { randomUUID } from 'expo-crypto';

import type {
  DesktopParams,
  DesktopResult,
} from '@/backend/services/desktopConnections/DesktopSession';
import type {
  RemoteTaskCreateInput,
  RemoteTaskDetail,
  RemoteTaskQueries,
  RemoteTaskRunView,
  RemoteTaskUpdateInput,
  RemoteTaskView,
} from '@/shared/contracts/remoteAgent';

import { RemoteAgentError } from './RemoteAgentError';
import { projectSession } from './remoteAgentViews';
import { decodeContent } from './remoteContent';
import type { RemoteReadCoordinator } from './RemoteReadCoordinator';

type TaskCatalogMethod =
  | 'agent.tasks.list'
  | 'agent.tasks.get'
  | 'agent.tasks.content.read'
  | 'agent.sessions.list'
  | 'agent.tasks.runs.list'
  | 'agent.tasks.pause'
  | 'agent.tasks.resume'
  | 'agent.tasks.run'
  | 'agent.tasks.runs.cancel'
  | 'agent.tasks.create'
  | 'agent.tasks.update'
  | 'agent.tasks.delete';

type TaskCatalogRequest = <M extends TaskCatalogMethod>(
  method: M,
  params: DesktopParams<M>,
  signal?: AbortSignal,
) => Promise<DesktopResult<M>>;

const TASK_CONTENT_CHUNK_BYTES = 24_576;

/** Queries and mutations for desktop scheduled tasks, their runs, and linked conversations. */
export class RemoteTaskCatalog implements RemoteTaskQueries {
  constructor(
    private readonly reads: RemoteReadCoordinator,
    private readonly request: TaskCatalogRequest,
    private readonly onMutationSupport?: (supported: boolean) => void,
  ) {}

  async list(cursor: string | undefined, signal: AbortSignal) {
    const page = await this.reads.run(signal, () =>
      this.request('agent.tasks.list', { cursor }, signal),
    );
    return { items: page.items.map(projectTask), next: page.nextCursor ?? undefined };
  }

  async listSessions(taskId: string, cursor: string | undefined, signal: AbortSignal) {
    const page = await this.reads.run(signal, () =>
      this.request('agent.sessions.list', { taskId, cursor }, signal),
    );
    return { items: page.items.map(projectSession), next: page.nextCursor ?? undefined };
  }

  async listRuns(taskId: string, cursor: string | undefined, signal: AbortSignal) {
    const page = await this.reads.run(signal, () =>
      this.request('agent.tasks.runs.list', { taskId, cursor }, signal),
    );
    return { items: page.items.map(projectTaskRun), next: page.nextCursor ?? undefined };
  }

  async get(taskId: string, signal: AbortSignal): Promise<RemoteTaskDetail> {
    const { task } = await this.reads.run(signal, () =>
      this.request('agent.tasks.get', { taskId }, signal),
    );
    const prompt =
      'text' in task.prompt
        ? task.prompt.text
        : await this.readPromptContent(taskId, task.prompt.ref, signal);
    return projectTaskDetail(task, prompt);
  }

  async pause(taskId: string): Promise<RemoteTaskDetail> {
    const { task } = await this.request('agent.tasks.pause', { taskId });
    this.onMutationSupport?.(true);
    return projectTaskDetail(task, 'text' in task.prompt ? task.prompt.text : '');
  }

  async resume(taskId: string): Promise<RemoteTaskDetail> {
    const { task } = await this.request('agent.tasks.resume', { taskId });
    this.onMutationSupport?.(true);
    return projectTaskDetail(task, 'text' in task.prompt ? task.prompt.text : '');
  }

  async run(taskId: string): Promise<void> {
    await this.executeTaskCommand('agent.tasks.run', { taskId });
  }

  async cancelRun(taskId: string, runId: string): Promise<void> {
    await this.executeTaskCommand('agent.tasks.runs.cancel', { taskId, runId });
  }

  async create(input: RemoteTaskCreateInput): Promise<void> {
    await this.executeTaskCommand('agent.tasks.create', input);
  }

  async update(input: RemoteTaskUpdateInput): Promise<RemoteTaskDetail> {
    const { task } = await this.request('agent.tasks.update', input);
    this.onMutationSupport?.(true);
    return projectTaskDetail(task, 'text' in task.prompt ? task.prompt.text : (input.prompt ?? ''));
  }

  async delete(taskId: string, options?: { deleteConversations?: boolean }): Promise<void> {
    await this.executeTaskCommand('agent.tasks.delete', {
      taskId,
      ...(options?.deleteConversations !== undefined
        ? { deleteConversations: options.deleteConversations }
        : {}),
    });
  }

  private async executeTaskCommand<
    M extends Extract<
      TaskCatalogMethod,
      'agent.tasks.run' | 'agent.tasks.runs.cancel' | 'agent.tasks.create' | 'agent.tasks.delete'
    >,
  >(method: M, params: Omit<DesktopParams<M>, 'commandId'>) {
    const receipt = await this.request(method, {
      ...params,
      commandId: randomUUID(),
    } as DesktopParams<M>);
    if (receipt.status === 'rejected' || receipt.status === 'interrupted') {
      throw new RemoteAgentError(
        receipt.error?.reason ??
          (receipt.status === 'interrupted' ? 'COMMAND_INTERRUPTED' : 'CONFLICT'),
        false,
        receipt.error?.message,
        method,
      );
    }
    this.onMutationSupport?.(true);
  }

  private async readPromptContent(
    taskId: string,
    ref: ContentRef,
    signal: AbortSignal,
  ): Promise<string> {
    const chunks: Uint8Array[] = [];
    let offset = '0';
    let total = 0;
    while (true) {
      const page = await this.reads.run(signal, () =>
        this.request(
          'agent.tasks.content.read',
          {
            taskId,
            contentId: ref.contentId,
            revision: ref.revision,
            offset,
            maxBytes: TASK_CONTENT_CHUNK_BYTES,
          },
          signal,
        ),
      );
      const chunk = toByteArray(page.dataBase64);
      chunks.push(chunk);
      total += chunk.byteLength;
      if (page.eof) break;
      if (page.nextOffset === offset) throw new RemoteAgentError('PROTOCOL_ERROR');
      offset = page.nextOffset;
    }
    const combined = new Uint8Array(total);
    let cursor = 0;
    for (const chunk of chunks) {
      combined.set(chunk, cursor);
      cursor += chunk.byteLength;
    }
    return decodeContent(combined);
  }
}

function projectTask(task: AgentResult<'agent.tasks.list'>['items'][number]): RemoteTaskView {
  const trigger = task.trigger;
  return {
    id: task.taskId,
    agentId: task.agentId,
    name: task.name,
    status: task.status,
    trigger:
      trigger.kind === 'cron'
        ? { kind: 'cron', expr: trigger.expr, timezone: trigger.timezone }
        : trigger.kind === 'interval'
          ? { kind: 'interval', ms: trigger.ms }
          : { kind: 'once', at: trigger.at },
    nextRunAt: task.nextRunAt,
  };
}

function projectTaskDetail(task: TaskDetail, prompt: string): RemoteTaskDetail {
  const trigger = task.trigger;
  return {
    ...projectTask(task),
    trigger:
      trigger.kind === 'cron'
        ? {
            kind: 'cron',
            expr: trigger.expr,
            ...(trigger.timezone ? { timezone: trigger.timezone } : {}),
            ...(trigger.limit !== undefined ? { limit: trigger.limit } : {}),
          }
        : trigger.kind === 'interval'
          ? {
              kind: 'interval',
              ms: trigger.ms,
              ...(trigger.anchor ? { anchor: trigger.anchor } : {}),
            }
          : { kind: 'once', at: trigger.at },
    prompt,
    timeoutMinutes: task.timeoutMinutes,
    workspace: task.workspace,
    reuse: task.reuse,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  };
}

function projectTaskRun(run: TaskRun): RemoteTaskRunView {
  const status = run.status === 'completed' && run.outcome === 'skipped' ? 'skipped' : run.status;
  const cancelRequested =
    (run.status === 'queued' || run.status === 'running') && run.cancelRequested ? true : undefined;
  const failureMessage = run.status === 'failed' ? run.failure.message : null;
  const resultSessionId =
    run.resultLocation.kind === 'session' ? run.resultLocation.sessionId : undefined;
  const resultUnavailable = run.resultLocation.kind === 'unavailable' ? true : undefined;
  return {
    id: run.runId,
    status,
    ...(cancelRequested ? { cancelRequested } : {}),
    scheduledAt: run.scheduledAt,
    startedAt: run.startedAt ?? null,
    summary: run.summary ?? null,
    ...(failureMessage !== null ? { failureMessage } : {}),
    ...(resultSessionId ? { resultSessionId } : {}),
    ...(resultUnavailable ? { resultUnavailable } : {}),
  };
}
