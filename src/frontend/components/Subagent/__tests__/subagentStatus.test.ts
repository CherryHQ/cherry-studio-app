import type { SubagentActivity } from '@/shared/contracts/agent';

import {
  countPendingSubagentApprovals,
  pendingSubagent,
  subagentStatus,
  summarizeSubagents,
} from '../subagentStatus';

function task(id: string, state: SubagentActivity['state'], originId = 'answer'): SubagentActivity {
  return {
    id,
    originId,
    callId: id,
    answerId: 'result-' + id,
    hasAnswer: state !== 'queued',
    description: 'Review',
    state,
  };
}
const calls = ['a', 'b', 'c'].map((callId) => ({ callId }));

test('a new approval cannot displace a question while the user is answering it', () => {
  const approval = task('a', 'running');
  const question = task('b', 'running');
  const running = [approval, question];
  expect(
    pendingSubagent(running, question.answerId, (id) =>
      id === 'a' ? 'awaiting-approval' : 'awaiting-input',
    ),
  ).toBe(question);
  expect(
    pendingSubagent(running, question.answerId, (id) =>
      id === 'a' ? 'awaiting-approval' : 'running',
    ),
  ).toBe(approval);
  expect(pendingSubagent(running, approval.answerId, () => undefined)).toBeUndefined();
});

test('progress counts only successful work in this answer and visible tool group', () => {
  const active = task('b', 'running');
  expect(
    summarizeSubagents(
      [
        task('a', 'completed'),
        active,
        task('b', 'running', 'previous'),
        task('c', 'failed'),
        task('other', 'running'),
      ],
      'answer',
      calls,
    ),
  ).toMatchObject({ total: 3, completed: 1, active: 1, current: active, incomplete: true });
});

test('a new call counts before admission, and persisted activity supersedes its receipt', () => {
  const tasks = [task('a', 'completed'), task('b', 'stopping')];
  expect(
    summarizeSubagents(tasks, 'answer', [
      { callId: 'a', state: 'running' },
      { callId: 'b', state: 'completed' },
      { callId: 'c', state: 'running' },
    ]),
  ).toMatchObject({ completed: 1, total: 3, active: 2, incomplete: true });
});

test('a question stays visible when several tasks are still working', () => {
  const waiting = task('c', 'running');
  const tasks = [task('a', 'running'), task('b', 'queued'), waiting];
  expect(summarizeSubagents(tasks, 'answer', calls, waiting)).toMatchObject({
    active: 3,
    current: waiting,
  });
  expect(subagentStatus(waiting, waiting)).toMatchObject({
    active: true,
    label: 'chat.subagent.waiting',
    tone: 'warning',
  });
  expect(subagentStatus({ ...waiting, state: 'stopping' }, waiting)).toMatchObject({
    label: 'chat.subagent.stopping',
  });
});

test('an interrupted attempt does not turn a successful retry into a failure or count twice', () => {
  const initial = task('a', 'interrupted');
  expect(subagentStatus(initial).tone).toBe('danger');
  const retry = { ...initial, callId: 'b', answerId: 'retry', state: 'completed' as const };
  expect(summarizeSubagents([initial, retry], 'answer', [initial, retry])).toMatchObject({
    total: 1,
    completed: 1,
    active: 0,
    incomplete: false,
  });
  expect(summarizeSubagents([initial, retry], 'answer', [initial])).toMatchObject({
    total: 1,
    completed: 0,
    active: 0,
    incomplete: true,
  });
});

test('stopped work leaves no running count or stale confirmation', () => {
  const stopped = task('a', 'stopped');
  expect(summarizeSubagents([stopped], 'answer', [stopped], stopped)).toMatchObject({
    completed: 0,
    active: 0,
    stopped: true,
    current: undefined,
  });
  expect(subagentStatus(stopped, stopped)).toMatchObject({
    active: false,
    label: 'chat.message.stopped',
  });
});

test('countPendingSubagentApprovals sums exact approval counts across distinct sibling tasks', () => {
  const a1 = task('a', 'running');
  const a2 = { ...task('a', 'running'), answerId: 'result-a-2' };
  const b = task('b', 'running');
  const c = task('c', 'running');
  const read = (id: string) =>
    id === 'a'
      ? { status: 'awaiting-approval' as const, pendingApprovalCount: 1 }
      : id === 'b'
        ? { status: 'awaiting-approval' as const, pendingApprovalCount: 2 }
        : { status: 'running' as const };
  // Showing A (1 local) + other(B=2) = 3; showing B (2 local) + other(A=1) = 3.
  expect(1 + countPendingSubagentApprovals([a1, a2, b, c], read, 'a')).toBe(3);
  expect(2 + countPendingSubagentApprovals([a1, a2, b, c], read, 'b')).toBe(3);
  expect(countPendingSubagentApprovals([a1, a2, b, c], read)).toBe(3);
});
