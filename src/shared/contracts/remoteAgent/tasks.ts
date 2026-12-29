import type { RemotePage, RemoteSessionView, RemoteWorkspaceSelection } from './views';

export type RemoteTaskStatus = 'active' | 'paused' | 'completed' | 'missed';

export type RemoteTaskTrigger =
  | { kind: 'cron'; expr: string; timezone?: string; limit?: number }
  | { kind: 'interval'; ms: number; anchor?: 'createdAt' | 'lastRun' }
  | { kind: 'once'; at: number };

export type RemoteTaskReuse = { kind: 'fresh' } | { kind: 'reuse'; sessionId?: string | null };

export type RemoteTaskView = {
  id: string;
  agentId: string;
  name: string;
  status: RemoteTaskStatus;
  trigger: RemoteTaskTrigger;
  nextRunAt?: string | null;
};

export type RemoteTaskDetail = RemoteTaskView & {
  prompt: string;
  timeoutMinutes: number;
  workspace: RemoteWorkspaceSelection;
  reuse: RemoteTaskReuse;
  createdAt: string;
  updatedAt: string;
};

export type RemoteTaskCreateInput = {
  agentId: string;
  name: string;
  prompt: string;
  trigger: RemoteTaskTrigger;
  workspace: RemoteWorkspaceSelection;
  timeoutMinutes?: number;
  reuse?: RemoteTaskReuse;
};

export type RemoteTaskUpdateInput = {
  taskId: string;
  expectedUpdatedAt?: string;
  name?: string;
  prompt?: string;
  trigger?: RemoteTaskTrigger;
  workspace?: RemoteWorkspaceSelection;
  timeoutMinutes?: number;
  reuse?: RemoteTaskReuse;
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
  status: RemoteTaskRunStatus;
  cancelRequested?: boolean;
  scheduledAt: string;
  startedAt?: string | null;
  summary?: string | null;
  failureMessage?: string | null;
  resultSessionId?: string;
  resultUnavailable?: boolean;
};

/** Task catalog queries and mutations sharing their Agent source's authorization and lifetime. */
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
  get?(taskId: string, signal: AbortSignal): Promise<RemoteTaskDetail>;
  pause?(taskId: string): Promise<RemoteTaskDetail>;
  resume?(taskId: string): Promise<RemoteTaskDetail>;
  run?(taskId: string): Promise<void>;
  cancelRun?(taskId: string, runId: string): Promise<void>;
  create?(input: RemoteTaskCreateInput): Promise<void>;
  update?(input: RemoteTaskUpdateInput): Promise<RemoteTaskDetail>;
  delete?(taskId: string, options?: { deleteConversations?: boolean }): Promise<void>;
}
