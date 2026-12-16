import { StorageMutationGate } from '../StorageMutationGate';

test('rejects new work only while frozen, and a duplicate release cannot thaw a later freeze', () => {
  const gate = new StorageMutationGate();
  expect(() => gate.assertWritable()).not.toThrow();
  const thaw = gate.freeze();
  expect(gate.isFrozen).toBe(true);
  expect(() => gate.assertWritable()).toThrow('busy');
  expect(() => gate.freeze()).toThrow('busy');
  thaw();
  const refreeze = gate.freeze();
  thaw();
  expect(gate.isFrozen).toBe(true);
  refreeze();
  expect(gate.isFrozen).toBe(false);
});

test('notifies thaw subscribers once per thaw and isolates subscriber failures', () => {
  const gate = new StorageMutationGate();
  const calls: string[] = [];
  const unsubscribeBroken = gate.subscribeThaw(() => {
    calls.push('broken');
    throw new Error('listener failed');
  });
  const unsubscribeHealthy = gate.subscribeThaw(() => {
    calls.push(gate.isFrozen ? 'frozen' : 'thawed');
  });

  const thaw = gate.freeze();
  expect(calls).toEqual([]);
  thaw();
  thaw();
  expect(calls).toEqual(['broken', 'thawed']);

  unsubscribeBroken();
  const refreeze = gate.freeze();
  refreeze();
  expect(calls).toEqual(['broken', 'thawed', 'thawed']);

  unsubscribeHealthy();
  const third = gate.freeze();
  third();
  expect(calls).toEqual(['broken', 'thawed', 'thawed']);
});
