import type { SubagentSummary } from '@/shared/contracts/agent';

const labels = {
  queued: 'chat.queue.title',
  running: 'session.status.running',
  stopping: 'chat.subagent.stopping',
  stopped: 'chat.message.stopped',
  completed: 'session.status.completed',
  failed: 'chat.branch.failed',
  interrupted: 'chat.share.interrupted',
  'awaiting-approval': 'session.status.awaitingApproval',
  'awaiting-input': 'chat.question.waiting',
} as const;

export function subagentStatus(task: SubagentSummary) {
  const last = task.runs.at(-1)!;
  const stopping = task.runs.some((run) => run.state === 'stopping');
  const running = task.runs.some((run) => run.state === 'running');
  const state = stopping ? 'stopping' : (task.waiting ?? (running ? 'running' : last.state));
  return {
    last,
    label: labels[state],
    active: stopping || running || last.state === 'queued',
    stopping,
    retryable: last.state === 'failed' || last.state === 'interrupted',
  };
}
