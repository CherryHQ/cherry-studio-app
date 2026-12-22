import { AppState } from 'react-native';

import { BrowserRuntime } from '../BrowserRuntime';
import { getBrowserDriver } from '../native';
import { browserAction } from '../page';

jest.mock('../native', () => ({ getBrowserDriver: jest.fn() }));
jest.mock('expo-crypto', () => ({ randomUUID: () => require('node:crypto').randomUUID() }));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));

const site = 'https://example.org';
const scope = { sessionId: 'session', turnId: 'turn', signal: new AbortController().signal };
const flush = () => new Promise((resolve) => setImmediate(resolve));
const page = JSON.stringify({
  kind: 'page',
  title: 'Example',
  text: 'Example',
  elements: [],
  revision: 'wrong',
});
function fixture() {
  Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true });
  const driver = {
    open: jest.fn().mockResolvedValue(undefined),
    manual: jest.fn().mockResolvedValue(undefined),
    close: jest.fn().mockResolvedValue(undefined),
    forget: jest.fn(),
    evaluate: jest.fn().mockResolvedValue(page),
    capture: jest.fn(),
  };
  jest.mocked(getBrowserDriver).mockReturnValue(driver);
  const runtime = new BrowserRuntime();
  return {
    runtime,
    driver,
    open: () => runtime.open(scope, site, false),
    use: (action: 'read' | 'handover') => runtime.use(scope, { action }),
    control: (action: 'take' | 'stop' | 'resume' | 'pause') =>
      runtime.control('session', 'turn', action),
  };
}

test.each([
  'http://example.org',
  'https://localhost',
  'https://127.0.0.1/',
  'https://name:password@example.org',
  'file:///tmp/x',
])('rejects %s before mounting', async (address) => {
  const { runtime, driver } = fixture();
  await expect(runtime.open(scope, address, false)).rejects.toThrow();
  expect(driver.open).not.toHaveBeenCalled();
});

test('a stopped turn cannot reopen the page, and stale settlement cannot close a later turn', async () => {
  const { runtime, driver, open, control } = fixture();
  await open();
  await control('stop');
  await expect(open()).rejects.toThrow('stopped');
  await runtime.open({ ...scope, turnId: 'another' }, site, false);
  runtime.finish('session', 'turn');
  expect(runtime.activity('session')?.turnId).toBe('another');
  expect(driver.close).toHaveBeenCalledTimes(1);
});

test('drops a result crossing takeover even when control has already returned', async () => {
  const { driver, open, control, use } = fixture();
  await open();
  let respond!: (value: string) => void;
  driver.evaluate.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        respond = resolve;
      }),
  );
  const reading = use('read');
  await flush();
  await control('take');
  await control('resume');
  respond(page);
  await expect(reading).rejects.toThrow('Control changed');
});

test('handover waits without polling or page access and stop releases the waiter', async () => {
  const { runtime, driver, open, control, use } = fixture();
  await open();
  const waiting = use('handover');
  await flush();
  expect(runtime.activity('session')?.control).toBe('waiting');
  await control('take');
  expect(driver.evaluate).toHaveBeenCalledTimes(1);
  const stopped = expect(waiting).rejects.toThrow();
  await control('stop');
  await stopped;
  expect(runtime.activity('session')).toBeNull();
});

test('shares only the task profile, switches back without reloading, and refuses stale actions', async () => {
  const { runtime, driver, open } = fixture();
  await open();
  await open();
  expect(driver.open.mock.calls[1][2]).toBe(driver.open.mock.calls[0][2]);
  await runtime.use(scope, { action: 'switch', tab: 1 });
  expect(driver.evaluate.mock.calls[2][0]).toBe(driver.open.mock.calls[0][0]);
  await expect(runtime.use(scope, { action: 'click', ref: 0, revision: 'stale' })).rejects.toThrow(
    'Stale',
  );
  expect(driver.evaluate).toHaveBeenCalledTimes(3);
  expect(browserAction.safeParse({ action: 'read', script: 'alert(1)' }).success).toBe(false);
});

test('a backgrounded task cannot run and abortion releases manual control', async () => {
  const { runtime, open } = fixture();
  await open();
  const cancel = new AbortController();
  const wait = runtime.use({ ...scope, signal: cancel.signal }, { action: 'handover' });
  await flush();
  cancel.abort();
  await expect(wait).rejects.toThrow();
  expect(runtime.activity('session')).toBeNull();
  Object.defineProperty(AppState, 'currentState', { value: 'background', configurable: true });
  await expect(open()).rejects.toThrow('paused');
});
