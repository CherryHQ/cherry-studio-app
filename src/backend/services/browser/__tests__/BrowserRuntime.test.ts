import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';

import { loggerService } from '@logger';
import { AppState } from 'react-native';

import { getActiveProfile, LOCAL_PROFILE } from '@/shared/data/activeProfile';

import { getBrowserDriver } from '../../../../../modules/agent-browser';
import { BrowserRuntime } from '../BrowserRuntime';
import { BrowserRuntimeError } from '../errors';
import { browserAction, pageScript } from '../page';

jest.mock('../../../../../modules/agent-browser', () => ({
  ...jest.requireActual('../../../../../modules/agent-browser'),
  getBrowserDriver: jest.fn(),
}));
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
  truncated: false,
});

function respond(overrides: Record<string, unknown> = {}) {
  return async (_id: string, script: string) => {
    const { revision } = JSON.parse(script.split('viewport} = ')[1].split(';\n')[0]);
    return JSON.stringify({ ...JSON.parse(page), revision, ...overrides });
  };
}

function fixture() {
  jest.mocked(getActiveProfile).mockReturnValue(LOCAL_PROFILE);
  Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true });
  const driver = {
    open: jest.fn().mockResolvedValue(undefined),
    manual: jest.fn().mockResolvedValue(undefined),
    close: jest.fn().mockResolvedValue(undefined),
    clearData: jest.fn().mockResolvedValue(undefined),
    evaluate: jest.fn().mockImplementation(respond()),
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

function pageNode(label = 'Target', y = 5) {
  return {
    isConnected: true,
    tagName: 'DIV',
    localName: 'div',
    hasAttribute: () => false,
    getAttribute: (name: string) =>
      name === 'aria-label' ? label : name === 'role' ? 'button' : null,
    matches: (selector: string) => selector.startsWith('a[href]'),
    closest: () => null,
    contains: () => false,
    querySelector: () => null,
    querySelectorAll: () => [],
    getBoundingClientRect: () => ({
      height: 10,
      width: 30,
      top: y,
      bottom: y + 10,
      left: 5,
      right: 35,
    }),
  };
}

function pageContext(nodes: unknown[] = [], write: (value: string) => void = jest.fn()) {
  class PageEvent {
    constructor(
      readonly type: string,
      init: object,
    ) {
      Object.assign(this, init);
    }
  }
  return {
    URL,
    HTMLInputElement: { prototype: Object.defineProperty({}, 'value', { set: write }) },
    InputEvent: PageEvent,
    KeyboardEvent: PageEvent,
    SubmitEvent: PageEvent,
    window: {},
    location: { origin: site, href: site, assign: jest.fn() },
    document: {
      body: { contains: () => true },
      title: 'Catalog',
      elementFromPoint: jest.fn(() => nodes[0]),
      scrollingElement: { scrollTop: 0, clientHeight: 600, scrollHeight: 600 },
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
    JSON.stringify(runInNewContext(script, pageContext([pageNode()]))),
  );
  const access = (url = site) => runtime.checkOpenAccess('session', 'turn', url);
  expect(access()).toBeUndefined();
  await open();
  expect(access('https://EXAMPLE.org:443/other?q=1')).toBe('granted');
  expect(access('https://login.example.org')).toBeUndefined();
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
  expect(access('https://login.example.org')).toHaveProperty('block');
  runtime.finish('session', 'turn');
  expect(access()).toBeUndefined();
});

test('tracks per-tab origins across multi-origin opens and tab switches without cross-granting', async () => {
  const { runtime, driver } = fixture();
  const other = 'https://other.org';
  await runtime.open(scope, site, 'Browse news');
  expect(runtime.checkOpenAccess('session', 'turn', site)).toBe('granted');
  expect(runtime.checkOpenAccess('session', 'turn', other)).toBeUndefined();

  driver.evaluate.mockRejectedValueOnce(new Error('No document'));
  await expect(runtime.open(scope, `${other}/draft`, 'Read draft')).rejects.toThrow('No document');
  expect(runtime.checkOpenAccess('session', 'turn', other)).toBeUndefined();
  expect(runtime.checkOpenAccess('session', 'turn', site)).toBe('granted');

  await runtime.open(scope, `${other}/article`, 'Read article');
  expect(runtime.activity('session')).toMatchObject({
    site: other,
    purpose: 'Browse news',
    tabIds: [
      driver.open.mock.calls[0][0],
      driver.open.mock.calls[1][0],
      driver.open.mock.calls[2][0],
    ],
  });
  expect(runtime.checkOpenAccess('session', 'turn', other)).toBe('granted');
  expect(runtime.checkOpenAccess('session', 'turn', site)).toBe('granted');
  expect(runtime.checkOpenAccess('session', 'turn', 'https://third.org')).toBeUndefined();
  expect(driver.evaluate.mock.calls[2][1]).toContain(`"origin":"${other}"`);

  await runtime.use(scope, { action: 'switch', tab: 1 });
  expect(runtime.activity('session')).toMatchObject({
    site,
    tabId: driver.open.mock.calls[0][0],
  });
  expect(driver.evaluate.mock.calls[3][1]).toContain(`"origin":"${site}"`);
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
  driver.evaluate.mockResolvedValueOnce(page);
  await expect(runtime.use(scope, { action: 'read' })).resolves.toEqual({ kind: 'stale' });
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
  expect(next.checkOpenAccess('next', 'turn', 'https://example.net')).toBeUndefined();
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
  await expect(runtime.use(scope, { action: 'click', ref: 0, revision: 'stale' })).resolves.toEqual(
    { kind: 'stale' },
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
  driver.evaluate.mockImplementationOnce(respond({ text: 'New section' }));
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
  const form = {
    action,
    method,
    elements: [] as unknown[],
    dispatchEvent: jest.fn().mockReturnValue(true),
    submit: jest.fn(),
  };
  const input = {
    ...pageNode(),
    form,
    tagName: 'INPUT',
    type: 'search',
    name: 'q',
    focus: jest.fn(),
    dispatchEvent: jest.fn(),
    matches: (selector: string) =>
      selector.startsWith('a[href]') || selector.includes('input[type=search]'),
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
  Object.defineProperty(input, 'value', {
    get() {
      throw new Error('The page must not supply the search text.');
    },
  });
  form.elements.push(input, { type: 'submit', hasAttribute: () => false }, ...extraFields);
  const context = pageContext([input]);
  const result = runInNewContext(pageScript(site, { action: 'read' }, 'initial'), context);
  const search = () =>
    runInNewContext(
      pageScript(site, { action: 'search', revision: 'initial', ref: 0, text: 'a & b' }, 'next'),
      context,
    );
  return { result, form, input, context, assign: context.location.assign, search };
}

test('opens same-origin search results with only the requested text', () => {
  const { result, form, assign, search } = searchPage('get', `${site}/find?old=value#fragment`);
  expect(result.elements).toMatchObject([{ role: 'search', ref: 0 }]);
  expect(search()).toEqual({ kind: 'dispatched' });
  expect(assign).toHaveBeenCalledWith(`${site}/find?q=a+%26+b`);
  expect(form.dispatchEvent).toHaveBeenCalledTimes(1);
  expect(form.submit).not.toHaveBeenCalled();
});

test('a client-side search can handle a GET form without a duplicate navigation', () => {
  const { form, assign, search } = searchPage();
  form.dispatchEvent.mockReturnValue(false);
  expect(search()).toEqual({ kind: 'dispatched' });
  expect(form.dispatchEvent).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'submit', cancelable: true }),
  );
  expect(assign).not.toHaveBeenCalled();
  expect(form.submit).not.toHaveBeenCalled();
});

test.each([
  ['post', `${site}/find`, []],
  ['get', 'https://other.org/find', []],
  ['get', 'https://user@example.org/find', []],
  ['get', `${site}/find`, [{ type: 'hidden', name: 'private' }]],
  ['get', `${site}/find`, [{ type: 'submit', hasAttribute: () => true }]],
] as const)(
  'offers fill without submitting unsupported forms (%s %s %j)',
  (method, action, fields) => {
    const { result, form, assign, search } = searchPage(method, action, [...fields]);
    expect(result.elements).toMatchObject([{ role: 'searchbox' }]);
    expect(search()).toEqual({ kind: 'unavailable', reason: 'unsupported', actions: ['fill'] });
    expect(form.dispatchEvent).not.toHaveBeenCalled();
    expect(form.submit).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
  },
);

test('a changed search destination invalidates an otherwise identical element', () => {
  const { form, assign, search } = searchPage();
  form.action = `${site}/other`;
  expect(search()).toEqual({ kind: 'stale' });
  expect(assign).not.toHaveBeenCalled();
});

test('selects a suggestion inside a fill-only search form without submitting it', () => {
  const { form, input, context, result } = searchPage('post');
  expect(result.elements[0].actions).toEqual(['fill']);
  const list = pageNode('Suggestions');
  const option = {
    ...pageNode(),
    tagName: 'LI',
    parentElement: list,
    closest: (selector: string) =>
      selector === 'form' ? form : selector.includes('[role=listbox]') ? list : null,
    getAttribute: (key: string) =>
      key === 'role' ? 'option' : key === 'aria-label' ? '游戏推荐' : null,
    click: jest.fn(),
  };
  input.dispatchEvent.mockImplementationOnce(() => {
    context.document.querySelectorAll = (selector: string) =>
      selector.startsWith('a[href]') ? [input, option] : [];
    context.document.elementFromPoint.mockReturnValue(option);
  });
  const fill = pageScript(
    site,
    { action: 'fill', revision: 'initial', ref: 0, text: '游戏' },
    'next',
  );
  expect(runInNewContext(fill, context)).toEqual({ kind: 'dispatched' });
  const found = runInNewContext(
    pageScript(site, { action: 'find', text: '游戏推荐' }, 'found'),
    context,
  );
  expect(found.elements).toMatchObject([{ ref: 0, role: 'option', actions: ['read', 'click'] }]);
  const click = pageScript(site, { action: 'click', revision: 'found', ref: 0 }, 'after');
  expect(runInNewContext(click, context)).toEqual({ kind: 'dispatched' });
  expect(option.click).toHaveBeenCalledTimes(1);
  expect(form.dispatchEvent).not.toHaveBeenCalled();
  expect(form.submit).not.toHaveBeenCalled();
});

test.each(['list replaced', 'wrapped in a submit button'])(
  'rechecks a form suggestion before clicking (%s)',
  (change) => {
    const { form, input, context } = searchPage();
    Object.assign(input, {
      getAttribute: (key: string) => (key === 'aria-controls' ? 'suggestions' : null),
    });
    let button: { type: string; form: typeof form } | undefined;
    const option = {
      ...pageNode('Result'),
      closest: (selector: string) =>
        selector === 'form' ? form : selector === 'button' ? button : null,
      getAttribute: (key: string) => (key === 'role' ? 'option' : null),
      click: jest.fn(),
    };
    const list = { contains: (node: unknown) => node === option };
    context.document.getElementById.mockReturnValue(list);
    context.document.querySelectorAll = (selector: string) =>
      selector.startsWith('a[href]') ? [option] : [];
    context.document.elementFromPoint.mockReturnValue(option);
    const found = runInNewContext(pageScript(site, { action: 'read' }, 'found'), context);
    expect(found.elements[0].actions).toContain('click');
    if (change === 'list replaced')
      context.document.getElementById.mockReturnValue({ contains: () => false });
    else button = { type: 'submit', form };
    const click = pageScript(site, { action: 'click', revision: 'found', ref: 0 }, 'after');
    expect(runInNewContext(click, context)).toEqual({ kind: 'stale' });
    expect(option.click).not.toHaveBeenCalled();
  },
);

test.each([
  ['button', 'tab', 'tabpanel', 'dispatched'],
  ['button', 'tab', 'dialog', 'unavailable'],
  ['button', 'button', 'tabpanel', 'unavailable'],
  ['submit', 'tab', 'tabpanel', 'unavailable'],
])('only activates a tab tied to a panel (%s %s %s)', (type, role, panelRole, kind) => {
  const button = {
    ...pageNode(),
    tagName: 'BUTTON',
    type,
    click: jest.fn(),
    matches: (selector: string) => selector.startsWith('a[href]'),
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
  expect(runInNewContext(click, context)).toMatchObject({ kind });
  expect(button.click).toHaveBeenCalledTimes(kind === 'dispatched' ? 1 : 0);
});

test.each([
  ['password', 'login'],
  ['username', 'login'],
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

test.each(['input', 'panel'])(
  'a transparent %s stops prompting for sign-in until painted',
  (hidden) => {
    const background = pageNode('Results', 300);
    const panel = pageNode('Sign in');
    const input = {
      ...pageNode('Password'),
      tagName: 'INPUT',
      type: 'password',
      parentElement: panel,
    };
    let transparent = true;
    const context = {
      ...pageContext([background, input]),
      getComputedStyle: (el: unknown) => ({
        visibility: 'visible',
        opacity: transparent && el === (hidden === 'input' ? input : panel) ? '0' : '1',
      }),
    };
    const select = context.document.querySelectorAll;
    context.document.querySelectorAll = (selector: string) =>
      selector.includes('password') ? [input] : select(selector);
    const read = pageScript(site, { action: 'read' }, 'shared', { top: 0.25, bottom: 0.75 });
    expect(runInNewContext(read, context)).toMatchObject({
      kind: 'page',
      elements: [{ label: 'Results' }],
    });
    // The field is outside the shared band but still on the user's screen.
    transparent = false;
    expect(runInNewContext(read, context)).toEqual({ kind: 'login' });
  },
);

test.each([false, true])(
  'scroll groups clipped rows and checks sensitive content before sharing (%s)',
  (sensitive) => {
    let moved = false;
    const scrollBy = jest.fn(() => {
      moved = true;
    });
    const node = {
      ...pageNode(),
      contains: () => true,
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
      ...pageNode(),
      tagName: 'DIV',
      className: 'result',
      getBoundingClientRect: () => ({
        top,
        bottom: top + 500,
        left: 0,
        right: 300,
        height: 500,
        width: 300,
      }),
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
          body: { contains: () => true },
          scrollingElement: { scrollTop: 0, clientHeight: 600, scrollHeight: 900 },
          elementFromPoint: () => node,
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
        text: '[#0] … 42\n\n[#1] Next …',
        revision: 'after',
      });
    }
  },
);

test('handback clips overflowing text and issues references only for shared targets', () => {
  const box = (top: number, bottom: number) => ({
    top,
    bottom,
    left: 0,
    right: 20,
    height: bottom - top,
    width: 20,
  });
  const label = (text: string, y: number) => ({
    ...pageNode(text, y),
    localName: 'button',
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
        elementFromPoint: () => buttons[1],
        querySelectorAll: (selector: string) => (selector.startsWith('a[href]') ? buttons : []),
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
    elements: [{ ref: 0, label: 'Visible' }],
  });
});

test('requires a revision with a scoped ref and rejects executable conditions', () => {
  for (const command of [
    { action: 'read', ref: 0 },
    { action: 'scroll', direction: 'down', revision: 'v1' },
    { action: 'wait', text: 'ok', script: 'run()' },
    { action: 'find', text: '   ' },
  ])
    expect(browserAction.safeParse(command).success).toBe(false);
});

test('filters by shared band and find query before limiting candidates', () => {
  const nodes = Array.from({ length: 65 }, (_, i) => pageNode('Item ' + i));
  const target = pageNode('Match', 300);
  const context = pageContext([...nodes, target]);
  context.document.elementFromPoint.mockReturnValue(target);
  const full = runInNewContext(pageScript(site, { action: 'read' }, 'v1'), context);
  expect(full.truncated).toBe(true);
  expect(full.elements).toHaveLength(64);
  const found = runInNewContext(pageScript(site, { action: 'find', text: 'match' }, 'v2'), context);
  expect(found).toMatchObject({
    matched: true,
    truncated: false,
    elements: [{ ref: 0, label: 'Match', role: 'button', actions: [], reason: 'unsupported' }],
  });
  const shared = runInNewContext(
    pageScript(site, { action: 'read' }, 'v3', { top: 0.4, bottom: 0.6 }),
    context,
  );
  expect(shared.elements).toEqual(found.elements);
  expect(
    runInNewContext(pageScript(site, { action: 'click', ref: 0, revision: 'v3' }, 'v4'), context),
  ).toEqual({ kind: 'unavailable', reason: 'unsupported', actions: [] });
});

function visibleLink() {
  return {
    ...pageNode('Open post'),
    tagName: 'A',
    localName: 'a',
    protocol: 'https:',
    origin: site,
    href: site + '/post',
    click: jest.fn(),
    getAttribute: (name: string) => (name === 'aria-label' ? 'Open post' : null),
  };
}

test.each(['replaced', 'covered', 'moved', 'disabled', 'destination'] as const)(
  'does not transfer a reference to a %s target',
  (change) => {
    const link = { ...visibleLink(), disabled: false, parentElement: pageNode('Container') };
    const context = pageContext([link]);
    const before = runInNewContext(pageScript(site, { action: 'read' }, 'first'), context);
    expect(before.elements[0]).toMatchObject({ actions: ['click'] });
    if (change === 'replaced') link.isConnected = false;
    if (change === 'covered')
      context.document.elementFromPoint.mockReturnValue(pageNode('Overlay'));
    if (change === 'moved')
      link.parentElement = { ...pageNode('Another post'), tagName: 'ARTICLE' };
    if (change === 'disabled') link.disabled = true;
    if (change === 'destination') link.href = site + '/another';
    const click = pageScript(site, { action: 'click', ref: 0, revision: 'first' }, 'second');
    if (change === 'covered' || change === 'disabled') {
      expect(runInNewContext(click, context)).toEqual({
        kind: 'unavailable',
        reason: change,
        actions: [],
      });
    } else {
      expect(runInNewContext(click, context)).toEqual({ kind: 'stale' });
    }
    expect(link.click).not.toHaveBeenCalled();
    expect(context.location.assign).not.toHaveBeenCalled();
  },
);

test('keeps a live node when siblings move and binds local reads to the card', () => {
  const card = {
    ...pageNode('Item'),
    tagName: 'ARTICLE',
    getAttribute: (name: string) => (name === 'aria-label' ? 'Item' : null),
    contains: () => true,
    querySelectorAll: jest.fn(),
  };
  const link = { ...visibleLink(), parentElement: card };
  card.querySelectorAll.mockReturnValue([link]);
  const nodes: unknown[] = [link];
  const context = pageContext(nodes);
  context.document.elementFromPoint.mockReturnValue(link);
  const before = runInNewContext(pageScript(site, { action: 'read' }, 'first'), context);
  expect(before.elements).toMatchObject([
    { ref: 0, actions: ['read'] },
    { ref: 1, group: 0, actions: ['click'] },
  ]);
  nodes.unshift(pageNode('New'));
  const scoped = runInNewContext(
    pageScript(site, { action: 'read', ref: 0, revision: 'first' }, 'second'),
    context,
  );
  expect(scoped.elements).toMatchObject([{ ref: 0, label: 'Open post' }]);
  const click = pageScript(site, { action: 'click', ref: 0, revision: 'second' }, 'third');
  expect(runInNewContext(click, context)).toEqual({ kind: 'dispatched' });
  expect(link.click).toHaveBeenCalledTimes(1);
  expect(context.location.assign).not.toHaveBeenCalled();
});

test('waits through a temporary overlay and layout shift, then activates the same link once', async () => {
  const { runtime, driver, open } = fixture();
  const link = { ...visibleLink(), target: '_blank' };
  const context = pageContext([link]);
  link.click.mockImplementation(() => {
    expect(link.target).toBe('_self');
    context.document.title = 'Article';
  });
  driver.evaluate.mockImplementation(async (_id: string, script: string) =>
    JSON.stringify(runInNewContext(script, context)),
  );
  const first = await open();
  if (first.kind !== 'page') throw new Error('No page');
  context.document.elementFromPoint.mockReturnValueOnce(pageNode('Overlay'));
  link.getBoundingClientRect = pageNode('Open post', 95).getBoundingClientRect;
  const result = await runtime.use(scope, { action: 'click', ref: 0, revision: first.revision });
  expect(result).toMatchObject({ title: 'Article', observation: { outcome: 'changed' } });
  expect(link.click).toHaveBeenCalledTimes(1);
  expect(link.target).toBe('_blank');
  expect(context.location.assign).not.toHaveBeenCalled();
  expect(runtime.activity('session')?.control).toBe('agent');
});

test('an unoffered action returns alternatives without interrupting the task or consuming the ref', async () => {
  const { runtime, driver, open } = fixture();
  driver.evaluate.mockImplementationOnce(
    respond({ elements: [{ ref: 0, role: 'searchbox', label: 'Search', actions: ['fill'] }] }),
  );
  const first = await open();
  if (first.kind !== 'page') throw new Error('No page');
  const target = { ref: 0, revision: first.revision, text: 'Games' };
  await expect(runtime.use(scope, { ...target, action: 'search' })).resolves.toEqual({
    kind: 'unavailable',
    reason: 'unsupported',
    actions: ['fill'],
  });
  expect(runtime.activity('session')?.control).toBe('agent');
  expect(driver.evaluate).toHaveBeenCalledTimes(1);
  driver.evaluate.mockResolvedValueOnce('{"kind":"dispatched"}');
  await expect(runtime.use(scope, { ...target, action: 'fill' })).resolves.toMatchObject({
    kind: 'page',
  });
});

test('a takeover during pre-click waiting cancels the pending activation', async () => {
  const { runtime, driver, open, control } = fixture();
  driver.evaluate.mockImplementationOnce(
    respond({ elements: [{ ref: 0, role: 'link', label: 'Post', actions: ['click'] }] }),
  );
  const first = await open();
  if (first.kind !== 'page') throw new Error('No page');
  driver.evaluate.mockResolvedValueOnce('{"kind":"unavailable","reason":"disabled","actions":[]}');
  const pending = runtime.use(scope, { action: 'click', ref: 0, revision: first.revision });
  await flush();
  await control('take');
  await expect(pending).rejects.toThrow('Control changed');
  expect(driver.evaluate).toHaveBeenCalledTimes(2);
});

test('scrolls only the referenced container and measures movement and its boundary', () => {
  const container = {
    ...pageNode('Posts'),
    clientHeight: 100,
    scrollHeight: 180,
    scrollTop: 0,
    matches: () => false,
    scrollBy({ top }: { top: number }) {
      this.scrollTop = Math.min(80, this.scrollTop + top);
    },
  };
  const context = pageContext([container]);
  context.getComputedStyle = () => ({ visibility: 'visible', overflowY: 'auto' });
  const read = runInNewContext(pageScript(site, { action: 'read' }, 'first'), context);
  expect(read.elements[0].actions).toEqual(['read', 'scroll']);
  const scroll = (revision: string) =>
    runInNewContext(
      pageScript(
        site,
        {
          action: 'scroll',
          direction: 'down',
          ref: 0,
          revision,
        },
        'next',
      ),
      context,
    );
  expect(scroll('first').scroll).toEqual({ delta: 80, atBoundary: true });
  expect(scroll('next').scroll).toEqual({ delta: 0, atBoundary: true });
});

test('an explicit sign-in handoff resumes even when no password field was detected', async () => {
  const { runtime, open, control } = fixture();
  await open();
  const pending = runtime.use(scope, { action: 'handover', reason: 'login' });
  await flush();
  expect(runtime.activity('session')).toMatchObject({ step: 'login', control: 'waiting' });
  await control('take');
  await control('resume');
  await expect(pending).resolves.toMatchObject({ kind: 'page', handover: 'login' });
  expect(runtime.activity('session')?.step).toBe('read');
});

test('waits for a stable new page after one click and refuses unoffered references', async () => {
  const { runtime, driver, open } = fixture();
  driver.evaluate.mockImplementationOnce(
    respond({ elements: [{ ref: 2, label: 'Post', role: 'link', actions: ['click'] }] }),
  );
  const first = await open();
  if (first.kind !== 'page') throw new Error('No page');
  const click = { action: 'click', ref: 2, revision: first.revision } as const;
  await expect(runtime.use(scope, { ...click, ref: 1 })).resolves.toMatchObject({ kind: 'stale' });
  expect(driver.evaluate).toHaveBeenCalledTimes(1);
  driver.evaluate
    .mockResolvedValueOnce('{"kind":"dispatched"}')
    .mockImplementationOnce(respond({ text: 'Loading', busy: true }))
    .mockImplementation(respond({ text: 'Post' }));
  await expect(runtime.use(scope, click)).resolves.toMatchObject({
    text: 'Post',
    observation: { outcome: 'changed', changes: ['text', 'elements'] },
  });
  expect(
    driver.evaluate.mock.calls.filter(([, script]) => script.includes('"action":"click"')),
  ).toHaveLength(1);
  await expect(runtime.use(scope, click)).resolves.toEqual({ kind: 'stale' });
});

test('a failed observation cannot dispatch a second action', async () => {
  const { runtime, driver, open } = fixture();
  await open();
  driver.evaluate
    .mockResolvedValueOnce('{"kind":"dispatched"}')
    .mockRejectedValueOnce(new Error('Page replaced'));
  await expect(runtime.use(scope, { action: 'back' })).rejects.toThrow('Page replaced');
  expect(
    driver.evaluate.mock.calls.filter(([, script]) => script.includes('"action":"back"')),
  ).toHaveLength(1);
});

test('wait observes a visible condition and interrupts on takeover without another read', async () => {
  const { runtime, driver, open, control } = fixture();
  await open();
  driver.evaluate
    .mockImplementationOnce(respond({ matched: false }))
    .mockImplementation(respond({ matched: true }));
  const command = { action: 'wait', text: 'Posts' } as const;
  await expect(runtime.use(scope, command)).resolves.toMatchObject({
    observation: { outcome: 'ready' },
  });
  const pending = runtime.use(scope, { ...command, state: 'hidden' });
  await flush();
  await control('take');
  const calls = driver.evaluate.mock.calls.length;
  await expect(pending).rejects.toThrow('Control changed');
  expect(driver.evaluate).toHaveBeenCalledTimes(calls);
});

test('capture revokes targeting until a new visible snapshot is shared', async () => {
  const { runtime, driver, open } = fixture();
  driver.evaluate.mockImplementation(
    respond({ elements: [{ ref: 0, role: 'link', label: 'Item', actions: ['click'] }] }),
  );
  const first = await open();
  if (first.kind !== 'page') throw new Error('No page');
  driver.capture.mockResolvedValueOnce('pixels');
  await expect(runtime.capture(scope)).resolves.toBe('pixels');
  await expect(
    runtime.use(scope, { action: 'click', ref: 0, revision: first.revision }),
  ).resolves.toEqual({ kind: 'stale' });
  expect(driver.evaluate).toHaveBeenCalledTimes(2);
});

test('fills a dynamic search box without submit, then discovers the new suggestion link', () => {
  const write = jest.fn();
  const nodes: unknown[] = [];
  const suggestion = visibleLink();
  const input = {
    ...pageNode('Site search'),
    focus: jest.fn(),
    tagName: 'INPUT',
    type: 'text',
    matches: (selector: string) =>
      selector.startsWith('a[href]') || selector.includes('input[enterkeyhint=search]'),
    dispatchEvent(event: { type: string }) {
      if (event.type === 'input') nodes.push(suggestion);
    },
  };
  nodes.push(input);
  const context = pageContext(nodes, write);
  const initial = runInNewContext(pageScript(site, { action: 'read' }, 'initial'), context);
  expect(initial.elements).toMatchObject([{ role: 'searchbox', actions: ['fill', 'search'] }]);
  const fill = pageScript(
    site,
    { action: 'fill', revision: 'initial', ref: 0, text: 'games' },
    'next',
  );
  expect(runInNewContext(fill, context)).toEqual({ kind: 'dispatched' });
  expect(write).toHaveBeenCalledWith('games');
  expect(context.location.assign).not.toHaveBeenCalled();
  context.document.elementFromPoint.mockReturnValue(suggestion);
  const results = runInNewContext(
    pageScript(site, { action: 'find', text: 'Open post' }, 'found'),
    context,
  );
  expect(results.elements).toMatchObject([{ label: 'Open post', actions: ['click'] }]);
});

test.each(['enter', 'submit', 'replaced', 'navigated'])(
  'runs a placeholder-only search through one site handler (%s)',
  (mode) => {
    const events: string[] = [];
    const field = {
      ...pageNode(),
      tagName: 'INPUT',
      type: 'text',
      name: 'term',
      placeholder: '搜索笔记',
      getAttribute: () => null,
      focus() {
        events.push('focus');
        this.placeholder = '';
      },
      dispatchEvent(event: { type: string; key?: string }) {
        events.push(event.key ? event.type + ':' + event.key : event.type);
        if (event.type === 'input' && mode === 'replaced') this.isConnected = false;
        if (event.type === 'input' && mode === 'navigated')
          context.location.href = site + '/results';
        return true;
      },
    };
    if (mode === 'submit') {
      Object.assign(field, {
        form: {
          method: 'get',
          action: site,
          elements: [field],
          dispatchEvent(event: { type: string }) {
            events.push(event.type);
            return false;
          },
        },
      });
    }
    const context = pageContext([field], (value) => {
      events.push(value);
    });
    const before = runInNewContext(pageScript(site, { action: 'read' }, 'first'), context);
    expect(before.elements[0].actions).toEqual(['fill', 'search']);
    const search = pageScript(
      site,
      { action: 'search', text: '游戏', ref: 0, revision: 'first' },
      'next',
    );
    expect(runInNewContext(search, context)).toEqual({ kind: 'dispatched' });
    const activation =
      mode === 'enter'
        ? ['keydown:Enter', 'keypress:Enter', 'keyup:Enter']
        : mode === 'submit'
          ? ['submit']
          : [];
    expect(events).toEqual(['focus', '游戏', 'input', ...activation]);
    expect(context.location.assign).not.toHaveBeenCalled();
    expect(runInNewContext(search, context)).toEqual({ kind: 'stale' });
  },
);

test.each([
  ['BUTTON', 'button', '搜索'],
  ['DIV', 'option', '游戏推荐'],
  ['DIV', 'link', 'Article'],
  ['ARTICLE', 'button', '游戏评测'],
])('activates a dynamic %s with role %s and label %s', (tagName, role, label) => {
  const node = {
    ...pageNode(label),
    tagName,
    type: 'button',
    click: jest.fn(),
    getAttribute: (key: string) => (key === 'role' ? role : key === 'aria-label' ? label : null),
  };
  const context = pageContext([node]);
  const page = runInNewContext(pageScript(site, { action: 'read' }, 'first'), context);
  expect(page.elements[0].actions).toContain('click');
  const click = pageScript(site, { action: 'click', ref: 0, revision: 'first' }, 'next');
  expect(runInNewContext(click, context)).toEqual({ kind: 'dispatched' });
  expect(node.click).toHaveBeenCalledTimes(1);
});

test('exposes a pointer-driven card and refuses it after the list recycles it', () => {
  let id = 'post-1';
  const card = {
    ...pageNode(),
    tagName: 'ARTICLE',
    matches: () => false,
    click: jest.fn(),
    getAttribute: (key: string) => (key === 'data-id' ? id : null),
  };
  const context = pageContext([card]);
  context.getComputedStyle = () => ({ visibility: 'visible', cursor: 'pointer' });
  const page = runInNewContext(pageScript(site, { action: 'read' }, 'first'), context);
  expect(page.elements[0].actions).toEqual(['read', 'click']);
  id = 'post-2';
  const click = pageScript(site, { action: 'click', ref: 0, revision: 'first' }, 'next');
  expect(runInNewContext(click, context)).toEqual({ kind: 'stale' });
  expect(card.click).not.toHaveBeenCalled();
});

test('a regular text field and an account action are not search or browsing controls', () => {
  for (const node of [
    { ...pageNode('Comment'), tagName: 'INPUT', type: 'text' },
    { ...pageNode('关注'), tagName: 'BUTTON', type: 'button', click: jest.fn() },
    { ...pageNode('搜索'), tagName: 'BUTTON', type: 'submit', form: {}, click: jest.fn() },
    {
      ...visibleLink(),
      origin: 'https://other.org',
      href: 'https://other.org/file.pdf',
      hasAttribute: (name: string) => name === 'download',
    },
  ]) {
    const page = runInNewContext(
      pageScript(site, { action: 'read' }, 'first'),
      pageContext([node]),
    );
    expect(page.elements[0]).toMatchObject({ actions: [], reason: 'unsupported' });
  }
  const external = {
    ...visibleLink(),
    origin: 'https://other.org',
    href: 'https://other.org/post',
  };
  const page = runInNewContext(
    pageScript(site, { action: 'read' }, 'first'),
    pageContext([external]),
  );
  expect(page.elements[0]).toMatchObject({
    actions: [],
    reason: 'cross_origin',
    href: 'https://other.org/post',
  });
});

test('clicking a cross-origin link returns cross_origin immediately without retrying, while scroll reports unsupported', async () => {
  const { runtime, driver, open } = fixture();
  driver.evaluate.mockImplementationOnce(
    respond({
      elements: [
        {
          ref: 0,
          role: 'link',
          label: 'External article',
          href: 'https://other.org/post',
          actions: [],
          reason: 'cross_origin',
        },
      ],
    }),
  );
  const first = await open();
  if (first.kind !== 'page') throw new Error('No page');
  await expect(
    runtime.use(scope, { action: 'click', ref: 0, revision: first.revision }),
  ).resolves.toEqual({
    kind: 'unavailable',
    reason: 'cross_origin',
    actions: [],
  });
  await expect(
    runtime.use(scope, { action: 'scroll', direction: 'down', ref: 0, revision: first.revision }),
  ).resolves.toEqual({
    kind: 'unavailable',
    reason: 'unsupported',
    actions: [],
  });
  expect(driver.evaluate).toHaveBeenCalledTimes(1);
});

test('a cross-origin link card remains readable while reporting cross_origin on click and unsupported on scroll', () => {
  const card = {
    ...visibleLink(),
    origin: 'https://other.org',
    href: 'https://other.org/post',
    matches: (selector: string) =>
      selector.startsWith('a[href]') || selector.includes('[data-article-id]'),
    getAttribute: (key: string) =>
      key === 'data-article-id' ? 'post-1' : key === 'aria-label' ? 'External card' : null,
    contains: () => true,
    querySelectorAll: () => [],
  };
  const context = pageContext([card]);
  const initial = runInNewContext(pageScript(site, { action: 'read' }, 'first'), context);
  expect(initial.elements[0]).toMatchObject({
    ref: 0,
    actions: ['read'],
    reason: 'cross_origin',
    href: 'https://other.org/post',
  });
  expect(
    runInNewContext(
      pageScript(site, { action: 'click', ref: 0, revision: 'first' }, 'c1'),
      context,
    ),
  ).toEqual({
    kind: 'unavailable',
    reason: 'cross_origin',
    actions: ['read'],
  });
  expect(
    runInNewContext(
      pageScript(site, { action: 'scroll', direction: 'down', ref: 0, revision: 'first' }, 's1'),
      context,
    ),
  ).toEqual({
    kind: 'unavailable',
    reason: 'unsupported',
    actions: ['read'],
  });
  expect(
    runInNewContext(pageScript(site, { action: 'read', ref: 0, revision: 'first' }, 'r1'), context),
  ).toMatchObject({
    kind: 'page',
    revision: 'r1',
  });
});

test.each([
  { tagName: 'LI' },
  {
    tagName: 'DIV',
    className: 'action',
    nextElementSibling: { tagName: 'DIV', className: 'action' },
  },
  { tagName: 'BUTTON', type: 'button', closest: (selector: string) => selector.includes('nav') },
])('grouping or navigation alone cannot authorize a $tagName account action', (attributes) => {
  const node = { ...pageNode('取消关注'), ...attributes, click: jest.fn() };
  const context = pageContext([node]);
  const before = runInNewContext(pageScript(site, { action: 'read' }, 'first'), context);
  expect(before.elements[0].actions).not.toContain('click');
  const click = pageScript(site, { action: 'click', ref: 0, revision: 'first' }, 'next');
  expect(runInNewContext(click, context)).toMatchObject({ kind: 'unavailable' });
  expect(node.click).not.toHaveBeenCalled();
});

test('a result row remains clickable until its heading is replaced by a plain action', () => {
  const heading = pageNode('游戏评测');
  let hasHeading = true;
  const row = {
    ...pageNode('游戏评测'),
    tagName: 'LI',
    querySelector: (selector: string) => (hasHeading && selector.includes('h1') ? heading : null),
    click: jest.fn(),
  };
  const context = pageContext([row]);
  const before = runInNewContext(pageScript(site, { action: 'read' }, 'first'), context);
  expect(before.elements[0].actions).toEqual(['read', 'click']);
  hasHeading = false;
  const click = pageScript(site, { action: 'click', ref: 0, revision: 'first' }, 'next');
  expect(runInNewContext(click, context)).toEqual({ kind: 'stale' });
  expect(row.click).not.toHaveBeenCalled();
});

test('a modal restricts the snapshot even if an underlying link is geometrically visible', () => {
  const background = visibleLink();
  const foreground = pageNode('Dialog action');
  const dialog = { ...pageNode(), contains: (element: unknown) => element === foreground };
  const context = pageContext();
  context.document.querySelectorAll = (selector: string) =>
    selector.startsWith('dialog')
      ? [dialog]
      : selector.startsWith('a[href]')
        ? [background, foreground]
        : [];
  context.document.elementFromPoint.mockReturnValue(foreground);
  const page = runInNewContext(pageScript(site, { action: 'read' }, 'first'), context);
  expect(page.elements).toMatchObject([{ label: 'Dialog action' }]);
});

test.each(['transparent', 'aria-hidden', 'inert', 'clipped'])(
  'a mounted but %s dialog leaves the visible page usable',
  (state) => {
    const link = visibleLink();
    const parent = pageNode('Panel', 300);
    const dialog = {
      ...pageNode('Closed dialog'),
      parentElement: parent,
      closest: (selector: string) => (selector.includes('[' + state) ? parent : null),
    };
    const context = {
      ...pageContext([link]),
      getComputedStyle: (el: unknown) => ({
        visibility: 'visible',
        opacity: state === 'transparent' && el === dialog ? '0' : '1',
        overflowY: state === 'clipped' && el === parent ? 'hidden' : 'visible',
      }),
    };
    const select = context.document.querySelectorAll;
    context.document.querySelectorAll = (selector: string) =>
      selector.startsWith('dialog') ? [dialog] : select(selector);
    const before = runInNewContext(pageScript(site, { action: 'read' }, 'first'), context);
    expect(before.elements).toMatchObject([{ label: 'Open post', actions: ['click'] }]);
    const click = pageScript(site, { action: 'click', ref: 0, revision: 'first' }, 'next');
    expect(runInNewContext(click, context)).toEqual({ kind: 'dispatched' });
    expect(link.click).toHaveBeenCalledTimes(1);
  },
);

test.each([
  [
    { code: 'ERR_BROWSER_MULTI_PROFILE_UNSUPPORTED', message: 'no multi profile' },
    'browser_isolation_unavailable',
    false,
    'missing_multi_profile',
  ],
  [
    { code: 'ERR_BROWSER_ACTIVITY_UNAVAILABLE', message: 'no activity' },
    'browser_backgrounded',
    true,
    'no_activity',
  ],
  [
    { code: 'ERR_BROWSER_WEBVIEW_UNAVAILABLE', message: 'webview crashed' },
    'browser_webview_unavailable',
    true,
    'webview_init_failed',
  ],
  [
    { code: 'ERR_BROWSER_PROFILE_INIT_FAILED', message: 'profile init failed' },
    'browser_webview_unavailable',
    false,
    'profile_init_failed',
  ],
  [
    { code: 'ERR_BROWSER_INVALID_REQUEST', message: 'invalid https://secret.example' },
    'browser_access_blocked',
    false,
    'invalid_request',
  ],
  [
    new Error('Isolated browsing unavailable'),
    'browser_isolation_unavailable',
    false,
    'isolated_browsing_unavailable',
  ],
  [
    Object.assign(
      new Error(
        "Call to function 'AgentBrowser.open' has been rejected.\n→ Caused by: java.lang.IllegalStateException: Isolated browsing unavailable",
      ),
      { code: 'ERR_UNEXPECTED' },
    ),
    'browser_isolation_unavailable',
    false,
    'isolated_browsing_unavailable',
  ],
  [
    {
      code: 'ERR_UNEXPECTED',
      message: 'IllegalStateException: Isolated browsing unavailable',
    },
    'browser_isolation_unavailable',
    false,
    'isolated_browsing_unavailable',
  ],
  [
    new Error('Unexpected OEM crash for https://secret.example'),
    'browser_open_failed',
    true,
    'unknown_native_error',
  ],
] as const)(
  'classifies native open error %j, cleans up the failed tab, and strips raw URLs',
  async (nativeError, code, retryable, sourceCode) => {
    const { runtime, driver, open } = fixture();
    driver.open.mockRejectedValueOnce(nativeError);
    let caught: unknown;
    try {
      await open();
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(BrowserRuntimeError);
    expect(caught).toMatchObject({ code, retryable, sourceCode });
    expect((caught as Error).message).not.toContain('secret.example');
    expect(driver.close).toHaveBeenCalledTimes(1);
    expect(runtime.activity('session')).toBeNull();
  },
);

test('classifies stopped, backgrounded, missing-driver, and no-active-browser errors', async () => {
  const { runtime, open, control } = fixture();
  await open();
  await control('stop');
  await expect(open()).rejects.toMatchObject({
    name: 'BrowserRuntimeError',
    code: 'browser_stopped',
    retryable: false,
    sourceCode: 'stopped_by_user',
  });

  Object.defineProperty(AppState, 'currentState', { value: 'background', configurable: true });
  await expect(runtime.open({ ...scope, turnId: 'bg' }, site)).rejects.toMatchObject({
    name: 'BrowserRuntimeError',
    code: 'browser_backgrounded',
    retryable: true,
    sourceCode: 'app_backgrounded',
  });

  Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true });
  await expect(
    runtime.use({ ...scope, turnId: 'missing' }, { action: 'read' }),
  ).rejects.toMatchObject({
    name: 'BrowserRuntimeError',
    code: 'browser_unavailable',
    retryable: false,
    sourceCode: 'no_active_browser',
  });

  jest.mocked(getBrowserDriver).mockReturnValueOnce(null);
  await expect(runtime.open({ ...scope, turnId: 'no-driver' }, site)).rejects.toMatchObject({
    name: 'BrowserRuntimeError',
    code: 'browser_unavailable',
    retryable: false,
    sourceCode: 'native_module_missing',
  });
});

test('clearData returns unavailable on isolation-unsupported errors and rethrows others', async () => {
  const { runtime, driver } = fixture();
  driver.clearData.mockRejectedValueOnce({
    code: 'ERR_BROWSER_MULTI_PROFILE_UNSUPPORTED',
    message: 'unsupported',
  });
  await expect(runtime.clearData()).resolves.toBe('unavailable');

  driver.clearData.mockRejectedValueOnce({
    code: 'ERR_UNEXPECTED',
    message: 'IllegalStateException: Isolated browsing unavailable',
  });
  await expect(runtime.clearData()).resolves.toBe('unavailable');

  driver.clearData.mockRejectedValueOnce(new Error('disk error'));
  await expect(runtime.clearData()).rejects.toThrow('disk error');
});

test('stopping during an in-flight open or read rejects with browser_stopped without logging open failure', async () => {
  const warn = jest.spyOn(loggerService, 'warn').mockImplementation(() => {});
  try {
    const first = fixture();
    let rejectOpen!: (error: Error) => void;
    first.driver.open.mockImplementationOnce(
      () =>
        new Promise<void>((_, reject) => {
          rejectOpen = reject;
        }),
    );
    const opening = first.open();
    await flush();
    await first.control('stop');
    await expect(opening).rejects.toMatchObject({
      name: 'BrowserRuntimeError',
      code: 'browser_stopped',
      retryable: false,
      sourceCode: 'stopped_by_user',
    });
    rejectOpen(new Error('late native failure'));
    await flush();
    expect(first.runtime.activity('session')).toBeNull();
    expect(first.driver.close).toHaveBeenCalledTimes(1);
    expect(warn).not.toHaveBeenCalledWith('Browser open failed', expect.anything());

    const second = fixture();
    await second.open();
    second.driver.evaluate.mockImplementationOnce(() => new Promise(() => {}));
    const reading = second.use('read');
    await flush();
    await second.control('stop');
    await expect(reading).rejects.toMatchObject({
      name: 'BrowserRuntimeError',
      code: 'browser_stopped',
      retryable: false,
      sourceCode: 'stopped_by_user',
    });
  } finally {
    warn.mockRestore();
  }
});
