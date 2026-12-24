import fs from 'node:fs';
import path from 'node:path';

import { AppState } from 'react-native';

import { observeAppLifecycle, waitForAppActive } from '../appLifecycle';

jest.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: jest.fn() },
}));

function setup() {
  const remove = jest.fn();
  let emit!: (state: string) => void;
  (AppState.addEventListener as jest.Mock).mockImplementation((_event, listener) => {
    emit = listener;
    return { remove };
  });
  return { emit: (state: string) => emit(state), remove };
}
test('resumes only once across a real trip to the background', () => {
  const { emit, remove } = setup();
  const onActive = jest.fn();
  const onResume = jest.fn();
  const sub = observeAppLifecycle({ onActive, onResume });
  emit('inactive');
  emit('active');
  expect(onResume).not.toHaveBeenCalled();
  emit('background');
  emit('inactive');
  emit('active');
  emit('active');
  expect(onActive).toHaveBeenCalledTimes(3);
  expect(onResume).toHaveBeenCalledTimes(1);
  sub.remove();
  expect(remove).toHaveBeenCalledTimes(1);
});
test('a cancelled foreground wait releases its listener', async () => {
  const { remove } = setup();
  AppState.currentState = 'inactive';
  const controller = new AbortController();
  const ready = waitForAppActive(controller.signal);
  controller.abort();
  await ready;
  expect(remove).toHaveBeenCalledTimes(1);
});
test('the lifecycle adapter owns native frontend state observers', () => {
  const root = path.resolve(__dirname, '../..');
  const offenders = fs.readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((file) => {
    if (
      !/\.tsx?$/.test(file) ||
      file.includes('__tests__') ||
      file.includes('.test.') ||
      file === 'utils/appLifecycle.ts'
    )
      return false;
    return /AppState\??\.(addEventListener|currentState)/.test(
      fs.readFileSync(path.join(root, file), 'utf8'),
    );
  });
  expect(offenders).toEqual([]);
});
