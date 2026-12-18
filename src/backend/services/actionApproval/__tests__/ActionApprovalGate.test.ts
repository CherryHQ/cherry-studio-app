import { ActionApprovalGate } from '..';

const local = { origin: 'ui', attendance: 'interactive' } as const;
const send = { actionKind: 'send', scopeKey: 'notes:share' };
const external = { level: 'external' } as const;

test('reuses approval only for the matching kind and scope in this task', () => {
  const task = new ActionApprovalGate(local);
  const first = task.evaluate(external, send);
  expect(first.decision).toBe('ask');
  first.record('task');

  expect(task.evaluate(external, send)).toMatchObject({ decision: 'allow', grantedForTask: true });
  expect(task.evaluate(external, { ...send, scopeKey: 'mail:share' }).decision).toBe('ask');
  expect(task.evaluate(external, { ...send, actionKind: 'publish' }).decision).toBe('ask');
  expect(task.evaluate({ level: 'irreversible' }, send).decision).toBe('ask');
  expect(new ActionApprovalGate(local).evaluate(external, send).decision).toBe('ask');

  task.clear();
  expect(task.evaluate(external, send).decision).toBe('ask');
});

test('never widens once, denial, payment or unknown approval into a task grant', () => {
  const task = new ActionApprovalGate(local);
  const once = task.evaluate(external, send);
  once.record('once');
  once.record('deny');
  expect(task.evaluate(external, send).decision).toBe('ask');

  for (const risk of [{ level: 'external', payment: true }, { level: 'unknown' }] as const) {
    task.evaluate(risk, send).record('task');
    expect(task.evaluate(risk, send)).toMatchObject({ decision: 'ask', allowTaskWide: false });
    expect(task.evaluate(external, send).decision).toBe('ask');
  }
  once.record('task');
  expect(task.evaluate({ ...external, payment: true }, send).decision).toBe('ask');
});
