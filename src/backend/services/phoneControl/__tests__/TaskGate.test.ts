import type { PhoneControlPendingConfirmation } from '@/shared/contracts/phoneControl';

import { TaskGate } from '../TaskGate';

const provenance = { origin: 'ui', attendance: 'interactive' } as const;
const pending: PhoneControlPendingConfirmation = {
  id: 'confirmation-1',
  actionKind: 'send',
  riskLevel: 'external',
  allowTaskWide: true,
  isPayment: false,
  title: 'Confirm action',
  summary: 'Send the draft',
  createdAt: 1,
};

test('invalidates observations monotonically on pause, takeover and stop', () => {
  const onChange = jest.fn();
  const gate = new TaskGate(onChange, provenance);
  expect(gate.status).toBe('idle');
  gate.start();

  const initial = gate.generation;
  const first = gate.observationSignal;
  expect(gate.isCurrent(initial)).toBe(true);

  gate.pause('manual');
  expect(gate.generation).toBe(initial + 1);
  expect(first.aborted).toBe(true);
  expect(gate.isCurrent(initial)).toBe(false);
  expect(onChange).toHaveBeenLastCalledWith(
    expect.objectContaining({ status: 'paused', pauseReason: 'manual' }),
  );

  gate.resume();
  expect(gate.isCurrent(initial + 1)).toBe(true);
  const second = gate.observationSignal;
  gate.pause('app_conflict', 'return_to_app');
  expect(gate.generation).toBe(initial + 2);
  expect(second.aborted).toBe(true);
  expect(onChange).toHaveBeenLastCalledWith(
    expect.objectContaining({
      status: 'waiting_user',
      pauseReason: 'app_conflict',
      pauseDetail: 'return_to_app',
    }),
  );

  const third = gate.observationSignal;
  gate.stop();
  expect(gate.generation).toBe(initial + 3);
  expect(third.aborted).toBe(true);
  gate.resume();
  expect(gate.status).toBe('stopped');
  expect(gate.isFinished).toBe(true);
});

test('waits while paused and releases all waiters on resume', async () => {
  const gate = new TaskGate(jest.fn(), provenance);
  const { signal } = new AbortController();
  const resumed = jest.fn();
  gate.start();
  gate.pause('user_interrupt');

  const waits = [
    gate.waitForResume(signal).then(resumed),
    gate.waitForResume(signal).then(resumed),
  ];
  await Promise.resolve();
  expect(resumed).not.toHaveBeenCalled();
  gate.resume();
  await Promise.all(waits);
  expect(resumed).toHaveBeenCalledTimes(2);
  expect(gate.pauseReason).toBeNull();

  gate.complete();
  gate.start();
  expect(gate.status).toBe('completed');
  expect(gate.isFinished).toBe(true);
});

test('rejects a cancelled waiter while allowing other callers to resume', async () => {
  const gate = new TaskGate(jest.fn(), provenance);
  const cancelled = new AbortController();
  const other = new AbortController();
  gate.start();
  gate.pause('manual');
  const failed = expect(gate.waitForResume(cancelled.signal)).rejects.toThrow('Caller cancelled');
  const waiting = gate.waitForResume(other.signal);
  cancelled.abort(new Error('Caller cancelled'));
  await failed;
  expect(gate.status).toBe('paused');
  gate.resume();
  await waiting;
});

test.each([undefined, new Error('Execution revoked')])(
  'rejects a waiter when the task stops (%s)',
  async (error) => {
    const gate = new TaskGate(jest.fn(), provenance);
    gate.start();
    gate.pause('manual');
    const waiting = expect(gate.waitForResume(new AbortController().signal)).rejects.toThrow(
      error?.message ?? 'Phone Control task ended.',
    );
    gate.stop(error);
    await waiting;
    expect(gate.status).toBe(error ? 'error' : 'stopped');
  },
);

test.each([true, false])(
  'accepts only the matching confirmation response (%s)',
  async (approved) => {
    const onChange = jest.fn();
    const gate = new TaskGate(onChange, provenance);
    gate.start();
    const generation = gate.generation;
    const response = gate.requestConfirmation(pending, new AbortController().signal);
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        status: 'confirming',
        pauseReason: 'sensitive_action',
        pendingConfirmation: pending,
      }),
    );
    gate.respondToConfirmation('stale-id', !approved);
    expect(gate.status).toBe('confirming');
    gate.respondToConfirmation(pending.id, approved);
    await expect(response).resolves.toBe(approved ? 'once' : 'deny');
    expect(gate.isCurrent(generation)).toBe(true);
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: 'running', pauseReason: null, pendingConfirmation: null }),
    );
  },
);

test('aborting confirmation clears the prompt and permits a new request', async () => {
  const onChange = jest.fn();
  const gate = new TaskGate(onChange, provenance);
  const controller = new AbortController();
  gate.start();
  const response = expect(gate.requestConfirmation(pending, controller.signal)).rejects.toThrow(
    'Turn cancelled',
  );
  controller.abort(new Error('Turn cancelled'));
  await response;
  expect(onChange).toHaveBeenLastCalledWith(
    expect.objectContaining({ status: 'running', pauseReason: null, pendingConfirmation: null }),
  );

  const next = gate.requestConfirmation({ ...pending, id: 'next' }, new AbortController().signal);
  gate.respondToConfirmation(pending.id, true);
  expect(gate.status).toBe('confirming');
  gate.stop();
  await expect(next).rejects.toThrow('Phone Control task ended.');
});

test('consumes a response while holding the gate closed until the approved handoff settles', async () => {
  const gate = new TaskGate(jest.fn(), provenance);
  gate.start();
  const generation = gate.generation;
  const handoff = Promise.withResolvers<void>();
  const restore = jest.fn(() => handoff.promise);
  const request = gate.requestConfirmation(pending, new AbortController().signal, restore);
  gate.respondToConfirmation(pending.id, true);
  gate.respondToConfirmation(pending.id, false);
  expect(gate.status).toBe('confirming');
  expect(gate.isCurrent(generation)).toBe(false);
  handoff.resolve();
  await expect(request).resolves.toBe('once');
  expect(restore).toHaveBeenCalledTimes(1);
  expect(gate.isCurrent(generation)).toBe(true);
});

test.each([
  { riskLevel: 'irreversible', isPayment: true },
  { riskLevel: 'unknown', isPayment: false },
] as const)('rejects a task-wide response for %j', async (risk) => {
  const gate = new TaskGate(jest.fn(), provenance);
  gate.start();
  const response = gate.requestConfirmation({ ...pending, ...risk }, new AbortController().signal);
  gate.respondToConfirmation(pending.id, 'task');
  await expect(response).resolves.toBe('deny');
});

test('expires an unanswered confirmation after ten minutes and ignores late approval', async () => {
  jest.useFakeTimers();
  const onChange = jest.fn();
  const gate = new TaskGate(onChange, provenance);
  try {
    gate.start();
    const restore = jest.fn();
    const response = gate.requestConfirmation(pending, new AbortController().signal, restore);
    jest.advanceTimersByTime(599_999);
    expect(gate.status).toBe('confirming');
    jest.advanceTimersByTime(1);
    gate.respondToConfirmation(pending.id, true);
    await expect(response).rejects.toThrow('confirmation_timeout');
    expect(restore).not.toHaveBeenCalled();
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        status: 'stopped',
        pendingConfirmation: null,
        pauseReason: 'confirmation_timeout',
      }),
    );
    expect(jest.getTimerCount()).toBe(0);
  } finally {
    gate.stop();
    jest.useRealTimers();
  }
});

test('supports direct manual control pause, clean hand-back, and restoring prior pause state', () => {
  const onChange = jest.fn();
  const gate = new TaskGate(onChange, provenance);
  gate.start();
  expect(gate.beginManualControl()).toBe(true);
  expect(gate.status).toBe('paused');
  expect(gate.manualControl).toBe(true);
  gate.endManualControl(false);
  expect(gate.status).toBe('running');
  expect(gate.manualControl).toBe(false);

  // If already waiting for the user before manual control, passive collapse restores waiting_user.
  gate.pause('login');
  expect(gate.beginManualControl()).toBe(true);
  gate.endManualControl(false);
  expect(gate.status).toBe('waiting_user');
  expect(gate.pauseReason).toBe('login');
  expect(gate.manualControl).toBe(false);

  // Explicit resume exits waiting_user cleanly.
  expect(gate.beginManualControl()).toBe(true);
  gate.endManualControl(true);
  expect(gate.status).toBe('running');
});

test('only the unanswered part of a confirmation is timed', async () => {
  jest.useFakeTimers();
  try {
    const gate = new TaskGate(jest.fn(), provenance, { confirmationTimeoutMs: 50 });
    const handoff = Promise.withResolvers<void>();
    gate.start();
    const response = gate.requestConfirmation(
      pending,
      new AbortController().signal,
      () => handoff.promise,
    );
    jest.advanceTimersByTime(49);
    gate.respondToConfirmation(pending.id, true);
    await jest.advanceTimersByTimeAsync(100);
    expect(gate.status).toBe('confirming');
    expect(jest.getTimerCount()).toBe(0);
    handoff.resolve();
    await expect(response).resolves.toBe('once');
    expect(gate.status).toBe('running');
  } finally {
    jest.useRealTimers();
  }
});

test('rejects an expired approval when background timer delivery is delayed', async () => {
  jest.useFakeTimers();
  try {
    const gate = new TaskGate(jest.fn(), provenance, { confirmationTimeoutMs: 50 });
    gate.start();
    const restore = jest.fn();
    const response = gate.requestConfirmation(pending, new AbortController().signal, restore);
    jest.setSystemTime(Date.now() + 51);
    gate.respondToConfirmation(pending.id, 'task');
    await expect(response).rejects.toThrow('confirmation_timeout');
    expect(restore).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  } finally {
    jest.useRealTimers();
  }
});
