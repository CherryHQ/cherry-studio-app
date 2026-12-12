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

// Tool IDs can repeat in other answers. A retry in this answer replaces the previous outcome.
export function summarizeSubagents(
  tasks: readonly SubagentActivity[],
  originId: string,
  callIds: ReadonlySet<string>,
  waiting?: SubagentActivity,
) {
  const latest = new Map<string, SubagentActivity>();
  for (const task of tasks) {
    if (task.originId === originId && callIds.has(task.callId)) latest.set(task.id, task);
  }
  const visible = [...latest.values()];
  const active = visible.filter(isActiveSubagentRun);
  const attention = active.find((task) => task.answerId === waiting?.answerId);
  return {
    active: active.length,
    total: visible.length,
    current: attention ?? (active.length === 1 ? active[0] : undefined),
    incomplete: visible.some((task) => task.state !== 'completed'),
    stopped: visible.length > 0 && visible.every((task) => task.state === 'stopped'),
  };
}
