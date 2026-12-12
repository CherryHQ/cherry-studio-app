import type { SubagentActivity } from '@/shared/contracts/agent';

import { pendingSubagent, subagentStatus, summarizeSubagents } from '../subagentStatus';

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
const calls = new Set(['a', 'b', 'c']);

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

test('progress only counts outstanding work in this answer and visible tool group', () => {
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
  ).toMatchObject({ total: 3, active: 1, current: active, incomplete: true });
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
  expect(summarizeSubagents([initial, retry], 'answer', calls)).toMatchObject({
    total: 1,
    active: 0,
    incomplete: false,
  });
  expect(summarizeSubagents([initial, retry], 'answer', new Set(['a']))).toMatchObject({
    total: 1,
    active: 0,
    incomplete: true,
  });
});

test('stopped work leaves no running count or stale confirmation', () => {
  const stopped = task('a', 'stopped');
  expect(summarizeSubagents([stopped], 'answer', calls, stopped)).toMatchObject({
    active: 0,
    stopped: true,
    current: undefined,
  });
  expect(subagentStatus(stopped, stopped)).toMatchObject({
    active: false,
    label: 'chat.message.stopped',
  });
});
