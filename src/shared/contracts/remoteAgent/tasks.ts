import type { RemotePage, RemoteSessionView } from './views';

export type RemoteTaskStatus = 'active' | 'paused' | 'completed' | 'missed';

export type RemoteTaskTrigger =
  | { kind: 'cron'; expr: string; timezone?: string }
  | { kind: 'interval'; ms: number }
  | { kind: 'once'; at: number };

export type RemoteTaskView = {
  id: string;
  agentId: string;
  name: string;
  status: RemoteTaskStatus;
  trigger: RemoteTaskTrigger;
  nextRunAt?: string | null;
};

export type RemoteTaskRunStatus =
  | 'queued'
  | 'running'
  | 'completed'
  | 'skipped'
  | 'failed'
  | 'cancelled';

export type RemoteTaskRunView = {
  id: string;
  taskId: string;
  status: RemoteTaskRunStatus;
  cancelRequested?: boolean;
  scheduledAt: string;
  startedAt?: string | null;
  finishedAt?: string | null;
  summary?: string | null;
  failureMessage?: string | null;
  resultSessionId?: string;
  resultUnavailable?: boolean;
};

/** Read-only task capability sharing its Agent source's authorization and lifetime. */
export interface RemoteTaskQueries {
  list(cursor: string | undefined, signal: AbortSignal): Promise<RemotePage<RemoteTaskView>>;
  listSessions(
    taskId: string,
    cursor: string | undefined,
    signal: AbortSignal,
  ): Promise<RemotePage<RemoteSessionView>>;
  listRuns(
    taskId: string,
    cursor: string | undefined,
    signal: AbortSignal,
  ): Promise<RemotePage<RemoteTaskRunView>>;
}
