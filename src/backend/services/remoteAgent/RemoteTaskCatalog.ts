import type { AgentParams, AgentResult, TaskRun } from '@cherrystudio/remote-protocol/agent';

import type {
  RemoteTaskQueries,
  RemoteTaskRunView,
  RemoteTaskView,
} from '@/shared/contracts/remoteAgent';

import { projectSession } from './remoteAgentViews';
import type { RemoteReadCoordinator } from './RemoteReadCoordinator';

type TaskCatalogMethod = 'agent.tasks.list' | 'agent.sessions.list' | 'agent.tasks.runs.list';
type TaskCatalogRequest = <M extends TaskCatalogMethod>(
  method: M,
  params: AgentParams<M>,
  signal: AbortSignal,
) => Promise<AgentResult<M>>;

/** Read-only queries for desktop scheduled tasks, their runs, and linked conversations. */
export class RemoteTaskCatalog implements RemoteTaskQueries {
  constructor(
    private readonly reads: RemoteReadCoordinator,
    private readonly request: TaskCatalogRequest,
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

function projectTaskRun(run: TaskRun): RemoteTaskRunView {
  const status = run.status === 'completed' && run.outcome === 'skipped' ? 'skipped' : run.status;
  const startedAt = run.startedAt ?? null;
  const finishedAt =
    run.status === 'completed' || run.status === 'failed' || run.status === 'cancelled'
      ? (run.finishedAt ?? null)
      : null;
  const cancelRequested =
    (run.status === 'queued' || run.status === 'running') && run.cancelRequested ? true : undefined;
  const failureMessage = run.status === 'failed' ? run.failure.message : null;
  const resultSessionId =
    run.resultLocation.kind === 'session' ? run.resultLocation.sessionId : undefined;
  const resultUnavailable = run.resultLocation.kind === 'unavailable' ? true : undefined;
  return {
    id: run.runId,
    taskId: run.taskId,
    status,
    ...(cancelRequested ? { cancelRequested } : {}),
    scheduledAt: run.scheduledAt,
    startedAt,
    finishedAt,
    summary: run.summary ?? null,
    ...(failureMessage !== null ? { failureMessage } : {}),
    ...(resultSessionId ? { resultSessionId } : {}),
    ...(resultUnavailable ? { resultUnavailable } : {}),
  };
}
