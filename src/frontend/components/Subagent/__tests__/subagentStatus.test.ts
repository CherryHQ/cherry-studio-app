import type { SubagentRun, SubagentSummary } from '@/shared/contracts/agent';

import { subagentStatus } from '../subagentStatus';

function summary(...states: SubagentRun['state'][]): SubagentSummary {
  return {
    id: 'task',
    parentId: 'parent',
    originId: 'origin',
    callId: 'call',
    createdAt: 1,
    description: 'Research',
    fork: false,
    modelId: 'mock::model',
    maxTurns: 24,
    totalTokens: 0,
    costs: [],
    unpriced: false,
    files: [],
    runs: states.map((state, index) => ({
      state,
      key: String(index),
      userId: 'user',
      answerId: 'answer',
      createdAt: 1,
      prompt: 'Research',
      background: false,
    })),
  };
}

test('a queued instruction does not hide a pending decision', () => {
  const task = summary('running', 'queued');
  expect(subagentStatus({ ...task, waiting: 'awaiting-approval' })).toMatchObject({
    active: true,
    label: 'session.status.awaitingApproval',
  });
  expect(subagentStatus({ ...task, waiting: 'awaiting-input' })).toMatchObject({
    active: true,
    label: 'chat.question.waiting',
  });
});

test('stopping takes precedence over a withdrawn instruction and remaining approval', () => {
  expect(
    subagentStatus({ ...summary('stopping', 'stopped'), waiting: 'awaiting-approval' }),
  ).toMatchObject({ active: true, stopping: true, retryable: false });
});

test('retry belongs to the last unsuccessful run', () => {
  expect(subagentStatus(summary('failed')).retryable).toBe(true);
  expect(subagentStatus(summary('interrupted', 'completed')).retryable).toBe(false);
  expect(subagentStatus(summary('stopped')).retryable).toBe(false);
});
