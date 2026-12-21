import {
  isActiveSubagentRun,
  type AgentSessionStatus,
  type SubagentActivity,
} from '@/shared/contracts/agent';

const labels = {
  queued: 'chat.queue.title',
  running: 'session.status.running',
  stopping: 'chat.subagent.stopping',
  stopped: 'chat.message.stopped',
  completed: 'session.status.completed',
  failed: 'chat.branch.failed',
  interrupted: 'chat.share.interrupted',
} as const;

// A second question must not replace a form the user is filling in.
export function pendingSubagent(
  running: readonly SubagentActivity[],
  currentAnswerId: string | undefined,
  read: (id: string) => AgentSessionStatus['status'] | undefined,
) {
  let first: SubagentActivity | undefined;
  for (const task of running) {
    const status = read(task.id);
    if (status !== 'awaiting-approval' && status !== 'awaiting-input') continue;
    if (task.answerId === currentAnswerId) return task;
    first ??= task;
  }
  return first;
}

export function countPendingSubagentApprovals(
  running: readonly SubagentActivity[],
  read: (
    id: string,
  ) => Pick<AgentSessionStatus, 'status' | 'pendingApprovalCount'> | null | undefined,
  excludeSessionId?: string,
): number {
  const seen = new Set<string>();
  let total = 0;
  for (const task of running) {
    if (task.id === excludeSessionId || seen.has(task.id)) continue;
    seen.add(task.id);
    const current = read(task.id);
    if (current?.status === 'awaiting-approval') {
      total += Math.max(1, current.pendingApprovalCount ?? 1);
    }
  }
  return total;
}

export function subagentStatus(task: SubagentActivity, waiting?: SubagentActivity) {
  const needsInput = task.state === 'running' && task.answerId === waiting?.answerId;
  return {
    label: needsInput ? 'chat.subagent.waiting' : labels[task.state],
    active: isActiveSubagentRun(task),
    tone: needsInput
      ? 'warning'
      : task.state === 'failed' || task.state === 'interrupted'
        ? 'danger'
        : 'default',
  } as const;
}

type SubagentCall = {
  callId: string;
  id?: string;
  state?: SubagentActivity['state'];
};

// Use the stored run when available. Copied answers only retain the tool receipts.
export function summarizeSubagents(
  tasks: readonly SubagentActivity[],
  originId: string,
  calls: readonly SubagentCall[],
  waiting?: SubagentActivity,
) {
  const byCall = new Map<string, SubagentActivity>();
  for (const task of tasks) {
    if (task.originId === originId) byCall.set(task.callId, task);
  }
  const latest = new Map<string, SubagentCall>();
  for (const call of calls) {
    const run = byCall.get(call.callId) ?? call;
    latest.set(run.id ?? `call:${run.callId}`, run);
  }
  const visible = [...latest.values()];
  const completed = visible.filter((task) => task.state === 'completed').length;
  const active = visible.filter(({ state }) => state && isActiveSubagentRun({ state }));
  const attention =
    waiting && active.find((task) => byCall.get(task.callId)?.answerId === waiting.answerId);
  const current = attention ?? (active.length === 1 ? active[0] : undefined);
  return {
    active: active.length,
    completed,
    total: visible.length,
    current: current && byCall.get(current.callId),
    incomplete: completed !== visible.length,
    stopped: visible.length > 0 && visible.every((task) => task.state === 'stopped'),
  };
}
