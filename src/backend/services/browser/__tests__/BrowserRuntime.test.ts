import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';

import { AppState } from 'react-native';

import { getActiveProfile, LOCAL_PROFILE } from '@/shared/data/activeProfile';

import { getBrowserDriver } from '../../../../../modules/agent-browser';
import { BrowserRuntime } from '../BrowserRuntime';
import { browserAction, pageScript } from '../page';

jest.mock('../../../../../modules/agent-browser', () => ({ getBrowserDriver: jest.fn() }));
jest.mock('expo-crypto', () => ({ randomUUID: () => require('node:crypto').randomUUID() }));
jest.mock('@/shared/data/activeProfile', () => ({
  ...jest.requireActual('@/shared/data/activeProfile'),
  getActiveProfile: jest.fn(),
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
  jest.mocked(getActiveProfile).mockReturnValue(LOCAL_PROFILE);
  Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true });
  const driver = {
    open: jest.fn().mockResolvedValue(undefined),
    manual: jest.fn().mockResolvedValue(undefined),
    close: jest.fn().mockResolvedValue(undefined),
    clearData: jest.fn().mockResolvedValue(undefined),
    evaluate: jest.fn().mockResolvedValue(page),
    capture: jest.fn(),
  };
  jest.mocked(getBrowserDriver).mockReturnValue(driver);
  const runtime = new BrowserRuntime();
  return {
    runtime,
    driver,
    open: () => runtime.open(scope, site),
    use: (action: 'read' | 'handover') => runtime.use(scope, { action }),
    control: (action: 'take' | 'stop' | 'resume' | 'pause') =>
      runtime.control('session', 'turn', action),
  };
}

function pageContext(nodes: unknown[] = []) {
  return {
    URL,
    window: {},
    location: { origin: site, href: site, assign: jest.fn() },
    document: {
      body: {},
      title: 'Catalog',
      querySelectorAll: (selector: string) => (selector.startsWith('a[href]') ? nodes : []),
      getElementById: jest.fn(),
      createTreeWalker: () => ({ nextNode: () => null }),
      createRange: () => ({}),
    },
    NodeFilter: { SHOW_TEXT: 4 },
    innerWidth: 320,
    innerHeight: 600,
    getComputedStyle: () => ({ visibility: 'visible' }),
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
  expect(runtime.checkOpenAccess('session', 'turn', address)).toHaveProperty('block');
  await expect(runtime.open(scope, address)).rejects.toThrow();
  expect(driver.open).not.toHaveBeenCalled();
});

test('only a live, shared page grants same-origin opens to its own turn', async () => {
  const { runtime, driver, open, control } = fixture();
  driver.evaluate.mockImplementation(async (_id: string, script: string) =>
    JSON.stringify(runInNewContext(script, pageContext())),
  );
  const access = (url = site) => runtime.checkOpenAccess('session', 'turn', url);
  expect(access()).toBeUndefined();
  await open();
  expect(access('https://EXAMPLE.org:443/other?q=1')).toBe('granted');
  expect(access('https://login.example.org')).toHaveProperty('block');
  expect(access('https://example.org:8443')).toHaveProperty('block');
  expect(access('https://example.org@other.org')).toHaveProperty('block');
  expect(runtime.checkOpenAccess('other', 'turn', site)).toBeUndefined();
  expect(runtime.checkOpenAccess('session', 'other', site)).toHaveProperty('block');
  await control('take');
  expect(access()).toHaveProperty('block');
  await control('resume');
  expect(access()).toBe('granted');
  await open();
  await open();
  await open();
  expect(access()).toHaveProperty('block');
  runtime.finish('session', 'turn');
  expect(access()).toBeUndefined();
});

test('the opening purpose stays with the task across tabs and manual control', async () => {
  const { runtime, control } = fixture();
  await runtime.open(scope, site, 'Compare products');
  await runtime.open(scope, site + '/details', 'Read details');
  await control('take');
  expect(runtime.activity(scope.sessionId)?.purpose).toBe('Compare products');
});

test('an incomplete, failed or mismatched read never grants another open', async () => {
  const { runtime, driver, open } = fixture();
  driver.evaluate.mockRejectedValueOnce(new Error('No document'));
  const pending = open();
  expect(runtime.checkOpenAccess('session', 'turn', site)).toHaveProperty('block');
  await expect(pending).rejects.toThrow('No document');
  expect(runtime.checkOpenAccess('session', 'turn', site)).toBeUndefined();
  await runtime.use(scope, { action: 'read' });
  expect(runtime.checkOpenAccess('session', 'turn', site)).toBeUndefined();
});

test('a new chat and a new runtime reuse the app store without inheriting a live tab or grant', async () => {
  const { runtime, driver, open } = fixture();
  await open();
  const [tab, , store] = driver.open.mock.calls[0];
  await runtime.closeSession(scope.sessionId);
  expect(driver.close).toHaveBeenCalledWith(tab);
  expect(driver.clearData).not.toHaveBeenCalled();
  const next = new BrowserRuntime();
  await next.open({ ...scope, sessionId: 'next' }, site);
  expect(driver.open.mock.calls[1][0]).not.toBe(tab);
  expect(driver.open.mock.calls[1][2]).toBe(store);
  expect(next.activity(scope.sessionId)).toBeNull();
  await expect(next.open({ ...scope, sessionId: 'next' }, 'https://example.net')).rejects.toThrow(
    'approved site',
  );
  const id = 'abdcf191-e304-4fcd-b9d2-a5d88c6b1bc4';
  jest.mocked(getActiveProfile).mockReturnValue({
    id,
    address: 'https://example.org',
    identity: { deployment: 'company', subject: 'me', authentication: 'password' },
  });
  await new BrowserRuntime().open(scope, site);
  expect(driver.open.mock.calls[2][2]).toBe(id);
  expect(id).not.toBe(store);
});

test('only explicit clearing of an idle profile removes data and blocks concurrent opens', async () => {
  const { runtime, driver, open, control } = fixture();
  await open();
  await expect(runtime.clearData()).resolves.toBe('busy');
  await control('stop');
  expect(driver.clearData).not.toHaveBeenCalled();
  let finish!: () => void;
  driver.clearData.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  const pending = runtime.clearData();
  expect(driver.clearData).toHaveBeenCalledWith(driver.open.mock.calls[0][2]);
  await expect(runtime.clearData()).resolves.toBe('busy');
  await expect(runtime.open({ ...scope, turnId: 'later' }, site)).rejects.toThrow('Clearing');
  finish();
  await expect(pending).resolves.toBe('cleared');
  driver.clearData.mockRejectedValueOnce(new Error('failed'));
  await expect(runtime.clearData()).rejects.toThrow('failed');
  await runtime.open({ ...scope, turnId: 'later' }, site);
});

test('opening a redirect waits locally for the document without reopening the site', async () => {
  const { driver, open } = fixture();
  const empty = runInNewContext(pageScript(site, { action: 'read' }, 'initial'), {
    location: { origin: site },
    document: { body: null },
  });
  driver.evaluate.mockResolvedValueOnce(JSON.stringify(empty));
  await expect(open()).resolves.toMatchObject({ kind: 'page', text: 'Example' });
  expect(driver.open).toHaveBeenCalledTimes(1);
  expect(driver.evaluate).toHaveBeenCalledTimes(2);
});

test('sign-in never reads the other origin and waits for an explicit return at each private step', async () => {
  const { runtime, driver, open, control } = fixture();
  driver.evaluate
    .mockResolvedValueOnce('{"kind":"login"}')
    .mockResolvedValueOnce('{"kind":"login"}');
  const pending = open();
  await flush();
  expect(runtime.activity('session')).toMatchObject({ control: 'waiting', step: 'login' });
  await control('take');
  driver.manual.mockRejectedValueOnce(new Error('identity provider'));
  await expect(control('resume')).rejects.toThrow('identity provider');
  expect(runtime.activity('session')?.control).toBe('user');
  expect(driver.evaluate).toHaveBeenCalledTimes(1);
  await control('resume');
  await flush();
  expect(runtime.activity('session')).toMatchObject({ control: 'waiting', step: 'login' });
  expect(driver.evaluate).toHaveBeenCalledTimes(2);
  await control('take');
  await control('resume');
  await expect(pending).resolves.toMatchObject({ handover: 'login', text: 'Example' });
  expect(driver.evaluate).toHaveBeenCalledTimes(3);
});

test('a stopped turn cannot reopen the page, and stale settlement cannot close a later turn', async () => {
  const { runtime, driver, open, control } = fixture();
  await open();
  await control('stop');
  expect(runtime.checkOpenAccess('session', 'turn', site)).toHaveProperty('block');
  await expect(open()).rejects.toThrow('stopped');
  await runtime.open({ ...scope, turnId: 'another' }, site);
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

test('shares the browser store across tabs, switches back without reloading, and refuses stale actions', async () => {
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
  const resume = runtime.control('session', 'turn', 'resume', { top: 0, bottom: 0.8 });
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
  expect(driver.evaluate.mock.calls[1][1]).toContain('"bottom":0.8');
  expect(runtime.activity('session')?.step).toBe('answering');
  await use('read');
  expect(runtime.activity('session')?.step).toBe('read');
  expect(driver.evaluate.mock.calls[2][1]).not.toContain('"bottom":0.8');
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

function searchPage(method = 'get', action = `${site}/find`, extraFields: unknown[] = []) {
  const form = { action, method, elements: [] as unknown[], submit: jest.fn() };
  const input = {
    form,
    tagName: 'INPUT',
    type: 'search',
    name: 'q',
    get value() {
      throw new Error('The page must not supply the search text.');
    },
    matches: (selector: string) => selector.includes('input[type=search]'),
    closest: () => null,
    getAttribute: () => null,
    getBoundingClientRect: () => ({
      height: 20,
      width: 30,
      top: 5,
      bottom: 25,
      left: 5,
      right: 35,
    }),
  };
  form.elements.push(input, { type: 'submit', hasAttribute: () => false }, ...extraFields);
  const context = pageContext([input]);
  const result = runInNewContext(pageScript(site, { action: 'read' }, 'initial'), context);
  const search = () =>
    runInNewContext(
      pageScript(site, { action: 'search', revision: 'initial', ref: 0, text: 'a & b' }, 'next'),
      context,
    );
  return { result, form, assign: context.location.assign, search };
}

test('opens same-origin search results with only the requested text', () => {
  const { result, form, assign, search } = searchPage('get', `${site}/find?old=value#fragment`);
  expect(result.elements).toMatchObject([{ role: 'search', ref: 0 }]);
  expect(search()).toEqual({ kind: 'changed' });
  expect(assign).toHaveBeenCalledWith(`${site}/find?q=a+%26+b`);
  expect(form.submit).not.toHaveBeenCalled();
});

test.each([
  ['post', `${site}/find`, []],
  ['get', 'https://other.org/find', []],
  ['get', 'https://user@example.org/find', []],
  ['get', `${site}/find`, [{ type: 'hidden', name: 'private' }]],
  ['get', `${site}/find`, [{ type: 'submit', hasAttribute: () => true }]],
] as const)('hands off unsupported searches (%s %s %j)', (method, action, fields) => {
  const { result, form, assign, search } = searchPage(method, action, [...fields]);
  expect(result.elements).toMatchObject([{ role: 'searchbox' }]);
  expect(search()).toEqual({ kind: 'manual' });
  expect(form.submit).not.toHaveBeenCalled();
  expect(assign).not.toHaveBeenCalled();
});

test('a changed search destination invalidates an otherwise identical element', () => {
  const { form, assign, search } = searchPage();
  form.action = `${site}/other`;
  expect(search()).toEqual({ kind: 'stale' });
  expect(assign).not.toHaveBeenCalled();
});

test.each([
  ['button', 'tab', 'tabpanel', 'changed'],
  ['button', 'tab', 'dialog', 'manual'],
  ['button', 'button', 'tabpanel', 'manual'],
  ['submit', 'tab', 'tabpanel', 'manual'],
])('only activates a tab tied to a panel (%s %s %s)', (type, role, panelRole, kind) => {
  const button = {
    tagName: 'BUTTON',
    type,
    click: jest.fn(),
    matches: () => false,
    closest: (selector: string) => selector === '[role=tablist]',
    hasAttribute: (key: string) => key === 'type',
    getAttribute: (key: string) =>
      key === 'role' ? role : key === 'aria-controls' ? 'panel' : null,
    getBoundingClientRect: () => ({
      height: 20,
      width: 30,
      top: 5,
      bottom: 25,
      left: 5,
      right: 35,
    }),
  };
  const context = pageContext([button]);
  context.document.getElementById.mockReturnValue({ getAttribute: () => panelRole });
  runInNewContext(pageScript(site, { action: 'read' }, 'initial'), context);
  const click = pageScript(site, { action: 'click', revision: 'initial', ref: 0 }, 'next');
  expect(runInNewContext(click, context)).toEqual({ kind });
  expect(button.click).toHaveBeenCalledTimes(kind === 'changed' ? 1 : 0);
});

test.each([
  ['password', 'login'],
  ['one-time-code', 'login'],
  ['cc-', 'manual'],
])('protects visible %s fields before reading any page text', (field, kind) => {
  const result = runInNewContext(pageScript(site, { action: 'read' }, 'rev'), {
    document: {
      body: {},
      querySelectorAll: (selector: string) =>
        selector.includes(field)
          ? [
              {
                getBoundingClientRect: () => ({
                  height: 20,
                  width: 30,
                  top: 5,
                  bottom: 25,
                  left: 5,
                  right: 35,
                }),
              },
            ]
          : [],
    },
    location: { origin: site },
    innerHeight: 300,
    innerWidth: 300,
    getComputedStyle: () => ({ visibility: 'visible' }),
  });
  expect(result).toEqual({ kind });
});

test.each([false, true])(
  'scroll separates clipped rows in one script and guards sensitive content (%s)',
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
    const row = (top: number) => ({
      tagName: 'DIV',
      className: 'result',
      getBoundingClientRect: () => ({ top, bottom: top + 500 }),
    });
    const first = row(-200);
    const second = row(300);
    Object.assign(first, { nextElementSibling: second });
    Object.assign(second, { previousElementSibling: first });
    const nextNode = jest
      .fn()
      .mockImplementationOnce(() => ({
        parentElement: { ...node, parentElement: first },
        data: moved ? '42' : '00',
        length: 2,
      }))
      .mockReturnValueOnce({
        parentElement: { ...node, parentElement: second },
        data: 'Next',
        length: 4,
      });
    const result = runInNewContext(
      pageScript(site, { action: 'scroll', direction: 'down' }, 'after'),
      {
        document: {
          body: {},
          title: 'Example',
          createRange: () => ({
            setStart: jest.fn(),
            setEnd: jest.fn(),
            getBoundingClientRect: node.getBoundingClientRect,
          }),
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
      expect(result).toEqual({ kind: 'login' });
      expect(nextNode).not.toHaveBeenCalled();
    } else {
      expect(result).toMatchObject({
        kind: 'page',
        text: '… 42\n\nNext …',
        revision: 'after',
      });
    }
  },
);

test('handback clips overflowing text and covered links without renumbering visible targets', () => {
  const box = (top: number, bottom: number) => ({
    top,
    bottom,
    left: 0,
    right: 20,
    height: bottom - top,
    width: 20,
  });
  const label = (text: string, y: number) => ({
    innerText: text,
    localName: 'button',
    getAttribute: () => null,
    getBoundingClientRect: () => box(y, y + 10),
    closest: () => null,
  });
  const buttons = [label('Covered', 5), label('Visible', 45)];
  const node = { data: 'ABCD', length: 4, parentElement: buttons[1] };
  let start = 0,
    end = 0;
  const result = runInNewContext(
    pageScript(site, { action: 'read' }, 'v2', { top: 0.25, bottom: 0.75 }),
    {
      document: {
        body: {},
        title: 'Article',
        querySelectorAll: (selector: string) => (selector.startsWith('input[') ? [] : buttons),
        createTreeWalker: () => ({ nextNode: jest.fn().mockReturnValueOnce(node) }),
        createRange: () => ({
          setStart: (_: unknown, i: number) => {
            start = i;
          },
          setEnd: (_: unknown, i: number) => {
            end = i;
          },
          getBoundingClientRect: () => box(start * 25, end * 25),
          getClientRects: () => Array.from({ length: end - start }),
        }),
      },
      window: {},
      location: { origin: site, href: site },
      NodeFilter: { SHOW_TEXT: 4 },
      innerWidth: 320,
      innerHeight: 100,
      getComputedStyle: () => ({ visibility: 'visible' }),
    },
  );
  expect(result).toMatchObject({
    kind: 'page',
    text: 'BC',
    elements: [{ ref: 1, label: 'Visible' }],
  });
});
