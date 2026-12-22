import { runInNewContext } from 'node:vm';

import { AppState } from 'react-native';

import { BrowserRuntime } from '../BrowserRuntime';
import { getBrowserDriver } from '../native';
import { browserAction, pageScript } from '../page';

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

test('handback supplies the new viewport only after native control has returned', async () => {
  const { driver, runtime, open, control, use } = fixture();
  await open();
  const pending = use('handover');
  await flush();
  await control('take');
  let release!: () => void;
  driver.manual.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        release = resolve;
      }),
  );
  const resume = control('resume');
  await flush();
  expect(driver.evaluate).toHaveBeenCalledTimes(1);
  driver.evaluate.mockResolvedValueOnce(
    JSON.stringify({ ...JSON.parse(page), text: 'New section' }),
  );
  release();
  await resume;
  await expect(pending).resolves.toMatchObject({
    kind: 'page',
    handover: 'completed',
    text: 'New section',
  });
  expect(driver.evaluate).toHaveBeenCalledTimes(2);
  expect(runtime.activity('session')?.step).toBe('read');
});

test('a second takeover invalidates a pending handback read', async () => {
  const { driver, open, control, use } = fixture();
  await open();
  const pending = use('handover');
  await flush();
  await control('take');
  let resolveRead!: (value: string) => void;
  driver.evaluate.mockImplementationOnce(
    () =>
      new Promise<string>((resolve) => {
        resolveRead = resolve;
      }),
  );
  await control('resume');
  await flush();
  await control('take');
  resolveRead(page);
  await expect(pending).rejects.toThrow('Control changed');
});

test('a still-private page cannot send content or loop back to another handover', async () => {
  const { driver, open, control, use } = fixture();
  await open();
  driver.evaluate.mockResolvedValue('{"kind":"manual"}');
  const pending = use('read');
  await flush();
  await control('take');
  await control('resume');
  await expect(pending).rejects.toThrow('No shareable page');
  expect(driver.evaluate).toHaveBeenCalledTimes(3);
});

test.each([false, true])(
  'scroll reads the new viewport in one script and guards sensitive content (%s)',
  (sensitive) => {
    let moved = false;
    const scrollBy = jest.fn(() => {
      moved = true;
    });
    const node = {
      getBoundingClientRect: () => ({
        height: 10,
        width: 20,
        top: 5,
        bottom: 15,
        left: 1,
        right: 21,
      }),
      closest: () => null,
    };
    const nextNode = jest
      .fn()
      .mockImplementationOnce(() => ({ parentElement: node, textContent: moved ? 'New' : 'Old' }));
    const result = runInNewContext(
      pageScript(site, { action: 'scroll', direction: 'down' }, 'after'),
      {
        document: {
          body: {},
          title: 'Example',
          querySelectorAll: (selector: string) =>
            moved && sensitive && selector.includes('password') ? [node] : [],
          createTreeWalker: () => ({ nextNode }),
        },
        window: { scrollBy },
        location: { origin: site, href: site },
        NodeFilter: { SHOW_TEXT: 4 },
        innerWidth: 320,
        innerHeight: 600,
        getComputedStyle: () => ({ visibility: 'visible' }),
      },
    );
    expect(scrollBy).toHaveBeenCalledTimes(1);
    expect(scrollBy).toHaveBeenCalledWith({ top: 480, behavior: 'instant' });
    if (sensitive) {
      expect(result).toEqual({ kind: 'manual' });
      expect(nextNode).not.toHaveBeenCalled();
    } else {
      expect(result).toMatchObject({ kind: 'page', text: 'New', revision: 'after' });
    }
  },
);
