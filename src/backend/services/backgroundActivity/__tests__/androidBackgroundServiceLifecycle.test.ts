import type BackgroundService from 'react-native-background-actions';
import type { BackgroundTaskOptions } from 'react-native-background-actions';

const mockNativeStart = jest.fn<Promise<void>, [BackgroundTaskOptions]>();
const mockNativeStop = jest.fn(async () => {});
const mockNativeUpdate = jest.fn(async (_options: BackgroundTaskOptions) => {});
const mockNativeListeners = new Map<string, (event: any) => void>();
const mockHeadlessFactories = new Map<string, () => () => Promise<void>>();
const mockHeadlessTasks = new Map<string, Promise<void>>();
let background: typeof BackgroundService;

jest.mock('react-native', () => ({
  Platform: { OS: 'android' },
  AppRegistry: {
    registerHeadlessTask: (name: string, factory: () => () => Promise<void>) => {
      mockHeadlessFactories.set(name, factory);
    },
  },
}));
jest.mock('react-native-background-actions/src/RNBackgroundActionsModule', () => ({
  RNBackgroundActions: {
    start: (options: BackgroundTaskOptions) => mockNativeStart(options),
    stop: () => mockNativeStop(),
    updateNotification: (options: BackgroundTaskOptions) => mockNativeUpdate(options),
  },
  nativeEventEmitter: {
    addListener: (name: string, listener: (event: any) => void) => {
      mockNativeListeners.set(name, listener);
    },
  },
}));

const options: BackgroundTaskOptions = {
  taskName: 'Task',
  taskTitle: 'Task',
  taskDesc: 'Running',
  taskIcon: { name: 'notification_icon', type: 'drawable' },
};
const hold = () => new Promise<void>(() => {});

beforeAll(() => {
  background = jest.requireActual<{ default: typeof BackgroundService }>(
    'react-native-background-actions',
  ).default;
});
beforeEach(() => {
  jest.clearAllMocks();
  mockNativeStart.mockImplementation(async ({ taskName }) => {
    mockHeadlessTasks.set(taskName, mockHeadlessFactories.get(taskName)!()());
  });
});
afterEach(async () => {
  await background.stop();
  background.removeAllListeners('stopped');
  mockHeadlessFactories.clear();
  mockHeadlessTasks.clear();
});

test('unexpected destruction resets running state before interrupting and finishes the headless task', async () => {
  const observedRunning: boolean[] = [];
  background.on('stopped', () => observedRunning.push(background.isRunning()));
  await background.start(hold, options);
  const taskName = mockNativeStart.mock.calls[0]![0].taskName;
  const task = mockHeadlessTasks.get(taskName)!;
  await background.updateNotification({ taskTitle: 'Updated' });
  mockNativeListeners.get('stopped')?.(taskName);
  expect(observedRunning).toEqual([false]);
  await task;
  expect(mockNativeStop).not.toHaveBeenCalled();
});

test('expected stops and late events from an older service cannot interrupt a newer task', async () => {
  const interrupted = jest.fn();
  background.on('stopped', interrupted);
  await background.start(hold, options);
  const oldName = mockNativeStart.mock.calls[0]![0].taskName;
  await background.stop();
  mockNativeListeners.get('stopped')?.(oldName);
  expect(interrupted).not.toHaveBeenCalled();
  await background.start(hold, options);
  mockNativeListeners.get('stopped')?.({ taskName: oldName, reason: 'start-denied' });
  expect(background.isRunning()).toBe(true);
  expect(interrupted).not.toHaveBeenCalled();
  const delayedOldTask = mockHeadlessFactories.get(oldName)!()();
  await delayedOldTask;
  expect(background.isRunning()).toBe(true);
});

test('a wake lock refusal clears native protection before notifying the active task', async () => {
  const stopped = jest.fn();
  background.on('stopped', (reason) =>
    stopped(reason, background.isRunning(), background.isProtected()),
  );
  await background.start(hold, options);
  const taskName = mockNativeStart.mock.calls[0]![0].taskName;
  mockNativeListeners.get('protectionChanged')?.({ taskName, protected: true });
  mockNativeListeners.get('stopped')?.({ taskName, reason: 'start-denied' });
  expect(stopped).toHaveBeenCalledWith('start-denied', false, false);
});

test('a native timeout clears running and protection state, finishes the headless task, and forwards timeout', async () => {
  const stopped = jest.fn();
  background.on('stopped', (reason) =>
    stopped(reason, background.isRunning(), background.isProtected()),
  );
  await background.start(hold, options);
  const taskName = mockNativeStart.mock.calls[0]![0].taskName;
  const task = mockHeadlessTasks.get(taskName)!;
  mockNativeListeners.get('protectionChanged')?.({ taskName, protected: true });
  mockNativeListeners.get('stopped')?.({ taskName, reason: 'timeout' });
  expect(stopped).toHaveBeenCalledWith('timeout', false, false);
  await task;
  expect(mockNativeStop).not.toHaveBeenCalled();
});

test('a stop arriving before the start promise resolves cannot restore a stale running flag', async () => {
  let finishStart!: () => void;
  mockNativeStart.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finishStart = resolve;
      }),
  );
  const starting = background.start(hold, options);
  const rejected = expect(starting).rejects.toThrow('Background service stopped while starting');
  const taskName = mockNativeStart.mock.calls[0]![0].taskName;
  mockNativeListeners.get('stopped')?.(taskName);
  finishStart();
  await rejected;
  expect(background.isRunning()).toBe(false);
});

test('a previously running task finishing late cannot stop its replacement', async () => {
  let finishOld!: () => void;
  const oldTask = new Promise<void>((resolve) => {
    finishOld = resolve;
  });
  await background.start(() => oldTask, options);
  await background.stop();
  await background.start(hold, options);
  finishOld();
  await Promise.resolve();
  await Promise.resolve();
  expect(background.isRunning()).toBe(true);
  expect(mockNativeStop).toHaveBeenCalledTimes(1);
});

test('preserves notification identity and admitted task generation on content updates', async () => {
  await background.start(hold, { ...options, notificationId: 100_000, taskOngoing: true });
  const admitted = mockNativeStart.mock.calls[0]![0];
  await background.updateNotification({ taskTitle: 'Done', taskOngoing: false });
  expect(mockNativeUpdate).toHaveBeenCalledWith(
    expect.objectContaining({
      taskName: admitted.taskName,
      notificationId: 100_000,
      taskOngoing: false,
    }),
  );
});

test('uses native protection proof and ignores events from a retired generation', async () => {
  await background.start(hold, options);
  const oldName = mockNativeStart.mock.calls[0]![0].taskName;
  expect(background.isProtected()).toBe(false);
  mockNativeListeners.get('protectionChanged')?.({ taskName: oldName, protected: true });
  expect(background.isProtected()).toBe(true);
  await background.stop();
  await background.start(hold, options);
  mockNativeListeners.get('protectionChanged')?.({ taskName: oldName, protected: true });
  expect(background.isProtected()).toBe(false);
});
