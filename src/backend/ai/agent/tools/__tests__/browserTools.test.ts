import { BrowserRuntimeError } from '@/backend/services/browser';

import { selectTurnTools } from '../../host/turnToolPolicy';
import { createBrowserTools } from '../browser';

const browser = {
  isAvailable: () => true,
  checkOpenAccess: jest.fn(),
  open: jest.fn(),
  use: jest.fn(),
  capture: jest.fn(),
  activity: () => null,
};
const call = { turnId: 'turn', toolCallId: 'call', signal: new AbortController().signal };

test('keeps screenshots opt-in and restricts the tool to image models', async () => {
  expect(createBrowserTools(browser, 'chat', false).map((t) => t.providerName)).toEqual([
    'browser_open',
    'browser_use',
  ]);
  const page = {
    turnId: 'turn',
    control: 'agent',
    step: 'read',
    site: 'https://example.org',
    tabId: 'tab',
    tabIds: ['tab'],
  } as const;
  const [open, use, capture] = createBrowserTools(
    { ...browser, activity: () => page },
    'chat',
    true,
  );
  expect([open.approval, use.approval, capture.approval]).toEqual(['ask', 'auto', 'ask']);
  const catalog = { tools: [open, use, capture], pluginGuides: [], mcpNamespaces: [] };
  const automatic = selectTurnTools(catalog, 'auto', {});
  expect(automatic.tools.map((tool) => tool.approval)).toEqual(['auto', 'auto', 'ask']);
  expect(capture.autoApprovalEligible).toBe(false);
  expect(selectTurnTools(catalog, 'auto', { delegated: true }).tools).toEqual([]);
  const input = { purpose: 'Check layout' };
  expect(capture.checkTurnAccess?.(input, 'other')).toHaveProperty('block');
  expect(capture.checkTurnAccess?.(input, 'turn')).toBeUndefined();
  expect(capture.approvalInput?.(input)).toEqual({ site: page.site, input });
  browser.capture.mockResolvedValueOnce('pixels');
  const result = await capture.execute({ ...call, input });
  expect(result.modelImages).toEqual([{ data: 'pixels', mediaType: 'image/jpeg' }]);
  expect(result.value).toEqual({ status: 'captured', site: page.site });
  expect(result.modelValue).toMatchObject({ refsInvalidated: true });
});

test('checks the live turn and shows the normalized site alongside the full request', () => {
  const [open] = createBrowserTools(browser, 'chat', false);
  const input = { url: 'https://EXAMPLE.org:443/products/1', purpose: 'Inspect' };
  expect(open.approvalInput?.(input)).toEqual({ site: 'https://example.org', input });
  browser.checkOpenAccess.mockReturnValueOnce('granted');
  expect(open.checkTurnAccess?.(input, 'current')).toBe('granted');
  expect(browser.checkOpenAccess).toHaveBeenCalledWith('chat', 'current', input.url);
  expect(
    open.checkTurnAccess?.({ ...input, site: 'https://example.org' }, 'current'),
  ).toHaveProperty('block');
});

test('opening a page offers the next authorized command without leaking page data into instructions', async () => {
  const [open, use, capture] = createBrowserTools(browser, 'chat', true);
  expect([open.deferred, use.deferred, capture.deferred]).toEqual([false, true, true]);
  browser.open.mockResolvedValueOnce({ kind: 'page', text: 'Untrusted content', title: 'Example' });
  const result = await open.execute({
    ...call,
    input: { url: 'https://example.org', purpose: 'Inspect' },
  });
  expect(browser.open).toHaveBeenCalledWith(
    { sessionId: 'chat', turnId: 'turn', signal: call.signal },
    'https://example.org',
    'Inspect',
  );
  expect(result.addTools).toEqual(['browser_use']);
  expect(result.instructions?.text).not.toContain('Untrusted content');
  expect(result.instructions?.text).toContain('browser_use');
  browser.open.mockRejectedValueOnce(new Error('Stopped'));
  const failed = await open.execute({
    ...call,
    input: { url: 'https://example.org', purpose: 'Inspect' },
  });
  expect(failed.addTools).toBeUndefined();
  expect(failed.instructions).toBeUndefined();
});

test.each([
  [undefined, undefined, []],
  ['down', undefined, ['scroll']],
  [undefined, 'handover', ['handover']],
  ['up', 'handover', ['scroll', 'handover']],
] as const)(
  'resolves viewport %s and control %s independently on an approved open',
  async (scroll, next, actions) => {
    const page = { kind: 'page', text: 'Public', title: 'Example' };
    const use = jest.fn().mockResolvedValue(page);
    const [open] = createBrowserTools(
      { ...browser, open: jest.fn().mockResolvedValue(page), use },
      'chat',
      false,
    );
    await open.execute({
      ...call,
      input: {
        url: 'https://example.org',
        purpose: 'Inspect',
        ...(scroll ? { scroll } : {}),
        ...(next ? { next } : {}),
      },
    });
    expect(use.mock.calls.map(([, command]) => command.action)).toEqual(actions);
  },
);

test('an open that already returned from user control keeps extra commands discoverable', async () => {
  const page = { kind: 'page', text: 'Before', elements: [] };
  const [open] = createBrowserTools(
    {
      ...browser,
      open: jest.fn().mockResolvedValue(page),
      use: jest.fn().mockResolvedValue({ ...page, text: 'After', handover: 'completed' }),
    },
    'chat',
    false,
  );
  const result = await open.execute({
    ...call,
    input: { url: 'https://example.org', purpose: 'Inspect', next: 'handover' },
  });
  expect(result.addTools).toBeUndefined();
  expect(result.instructions?.text).toContain('browser_use');
  expect(result.instructions?.text).toContain('tool_search');
  expect(result.modelValue).toMatchObject({ control: 'agent', text: 'After' });
});

test('sign-in resumes with live tools and fresh evidence, without replaying the opening plan', async () => {
  const use = jest.fn();
  const [open] = createBrowserTools(
    {
      ...browser,
      open: jest.fn().mockResolvedValue({
        kind: 'page',
        text: 'Current contents',
        handover: 'login',
        elements: [],
      }),
      use,
    },
    'chat',
    false,
  );
  expect(open.inputSchema).toHaveProperty('properties.url');
  expect(open.inputSchema).not.toHaveProperty('properties.remember');
  const result = await open.execute({
    ...call,
    input: { url: 'https://example.org', purpose: 'Read', scroll: 'down' },
  });
  expect(use).not.toHaveBeenCalled();
  expect(result.addTools).toEqual(['browser_use']);
  expect(result.instructions?.text).toContain('Continue remaining actions');
  expect(result.instructions?.text).not.toContain('Current contents');
  expect(result.modelValue).toMatchObject({ control: 'agent', text: 'Current contents' });
  expect(result.value).not.toHaveProperty('text');
});

test('a manual interstitial cancels all preplanned viewport changes', async () => {
  const use = jest.fn();
  const [open] = createBrowserTools(
    {
      ...browser,
      open: jest.fn().mockResolvedValue({ kind: 'page', handover: 'completed', elements: [] }),
      use,
    },
    'chat',
    false,
  );
  const result = await open.execute({
    ...call,
    input: {
      url: 'https://example.org',
      purpose: 'Inspect',
      scroll: 'down',
      next: 'handover',
    },
  });
  expect(use).not.toHaveBeenCalled();
  expect(result.modelValue).toMatchObject({ handover: 'completed', control: 'agent' });
  expect(result.addTools).toBeUndefined();
  expect(result.instructions?.text).toContain('load via tool_search');
});

test('separates chat receipt from page content and binds operations to the active turn', async () => {
  const [, use] = createBrowserTools(browser, 'chat', true);
  const page = {
    kind: 'page',
    text: 'Document',
    title: 'Test',
    revision: 'r1',
    elements: [],
    tabs: 1,
    tab: 1,
  };
  browser.use.mockResolvedValueOnce(page);
  const result = await use.execute({ ...call, input: { command: { action: 'read' } } });
  expect(browser.use).toHaveBeenCalledWith(
    { sessionId: 'chat', turnId: 'turn', signal: call.signal },
    { action: 'read' },
  );
  expect(result.value).not.toHaveProperty('text');
  expect(result.modelValue).toEqual(page);
  await use.execute({
    ...call,
    input: { command: { action: 'evaluate', script: 'document.cookie' } },
  });
  expect(browser.use).toHaveBeenCalledTimes(1);
});

test('reports a single observed mutation without a second request or duplicate body', async () => {
  const usePage = jest.fn().mockResolvedValueOnce({
    kind: 'page',
    revision: 'after',
    text: 'Repeated body',
    elements: [],
    observation: { outcome: 'boundary', changes: [], sameTextAs: 'before' },
  });
  const [, use] = createBrowserTools({ ...browser, use: usePage }, 'chat', false);
  const result = await use.execute({
    ...call,
    input: { command: { action: 'scroll', direction: 'down' } },
  });
  expect(result.modelValue).toMatchObject({
    kind: 'page',
    revision: 'after',
    text: '',
    observation: { sameTextAs: 'before' },
  });
  expect(result.value).toMatchObject({ outcome: 'boundary' });
  expect(usePage).toHaveBeenCalledTimes(1);
});

test('explicit login on an ordinary page promotes live actions only once control returns', async () => {
  const page = { kind: 'page', text: 'Before', elements: [] };
  const use = jest.fn().mockResolvedValueOnce({ ...page, text: 'Fresh view', handover: 'login' });
  const [open] = createBrowserTools(
    { ...browser, open: jest.fn().mockResolvedValue(page), use },
    'chat',
    false,
  );
  const result = await open.execute({
    ...call,
    input: { url: 'https://example.org', purpose: 'Sign in', next: 'login' },
  });
  expect(use.mock.calls.map(([, command]) => command)).toEqual([
    { action: 'handover', reason: 'login' },
  ]);
  expect(result.addTools).toEqual(['browser_use']);
  expect(result.value).toMatchObject({ outcome: 'returned' });
  expect(result.modelValue).toMatchObject({ text: 'Fresh view', handover: 'login' });
});

test('a stale initial read cannot promote live tools', async () => {
  const [open] = createBrowserTools(
    { ...browser, open: jest.fn().mockResolvedValue({ kind: 'stale' }) },
    'chat',
    false,
  );
  const result = await open.execute({
    ...call,
    input: { url: 'https://example.org', purpose: 'Inspect', next: 'login' },
  });
  expect(result.addTools).toBeUndefined();
  expect(result.value).toMatchObject({ status: 'stale' });
});

test('an action and requested handover return only the new viewport in one call', async () => {
  const page = { kind: 'page', text: 'Before', title: 'Example', tab: 1, tabs: 1 };
  const use = jest
    .fn()
    .mockResolvedValueOnce(page)
    .mockResolvedValueOnce({
      ...page,
      text: 'After',
      handover: 'completed',
      elements: [
        {
          ref: 3,
          role: 'a',
          label: 'Source',
          href: 'https://example.org/article',
          actions: ['click'],
          group: 2,
        },
      ],
    });
  const [, tool] = createBrowserTools({ ...browser, use }, 'chat', false);
  const result = await tool.execute({
    ...call,
    input: { command: { action: 'scroll', direction: 'down' }, next: 'handover' },
  });
  expect(use.mock.calls.map(([, command]) => command.action)).toEqual(['scroll', 'handover']);
  expect(result.instructions?.text).toContain('Control returned');
  expect(result.modelValue).toMatchObject({
    text: 'After',
    handover: 'completed',
    event: expect.stringContaining('returned control'),
    control: 'agent',
    elements: [
      {
        ref: 3,
        role: 'a',
        label: 'Source',
        href: 'https://example.org/article',
        actions: ['click'],
        group: 2,
      },
    ],
  });
  expect(result.value).not.toHaveProperty('text');
});

test.each([
  { kind: 'stale' },
  { kind: 'unavailable', reason: 'unsupported', actions: ['fill'] },
  { kind: 'page', handover: 'completed', elements: [] },
])('never requests a second handover after %j', async (outcome) => {
  const use = jest.fn().mockResolvedValueOnce(outcome);
  const [, tool] = createBrowserTools({ ...browser, use }, 'chat', false);
  const result = await tool.execute({
    ...call,
    input: { command: { action: 'read' }, next: 'handover' },
  });
  expect(use).toHaveBeenCalledTimes(1);
  expect(result.modelValue).toMatchObject(outcome);
});

test('adds actionable hints for cross-origin clicks and non-scrollable ref scrolls', async () => {
  const use = jest
    .fn()
    .mockResolvedValueOnce({ kind: 'unavailable', reason: 'cross_origin', actions: [] })
    .mockResolvedValueOnce({ kind: 'unavailable', reason: 'unsupported', actions: ['read'] })
    .mockResolvedValueOnce({ kind: 'unavailable', reason: 'unsupported', actions: [] });
  const [, tool] = createBrowserTools({ ...browser, use }, 'chat', false);

  const crossOrigin = await tool.execute({
    ...call,
    input: { command: { action: 'click', ref: 0, revision: 'r1' } },
  });
  expect(crossOrigin.modelValue).toMatchObject({
    kind: 'unavailable',
    reason: 'cross_origin',
    next: expect.stringContaining('If an href is listed'),
  });

  const wrongScroll = await tool.execute({
    ...call,
    input: { command: { action: 'scroll', direction: 'down', ref: 0, revision: 'r1' } },
  });
  expect(wrongScroll.modelValue).toMatchObject({
    kind: 'unavailable',
    reason: 'unsupported',
    actions: ['read'],
    next: expect.stringContaining('Omit ref and revision'),
  });

  const unsupportedClick = await tool.execute({
    ...call,
    input: { command: { action: 'click', ref: 1, revision: 'r1' } },
  });
  expect(unsupportedClick.modelValue).toEqual({
    kind: 'unavailable',
    reason: 'unsupported',
    actions: [],
  });
});

test('assigns browser failureGroup and maps open errors to distinct actionable results', async () => {
  const [open, use, capture] = createBrowserTools(browser, 'chat', true);
  expect([open.failureGroup, use.failureGroup, capture.failureGroup]).toEqual([
    'browser',
    'browser',
    'browser',
  ]);

  browser.open.mockRejectedValueOnce(
    new BrowserRuntimeError('browser_isolation_unavailable', 'No Multi-Profile', {
      retryable: false,
      sourceCode: 'missing_multi_profile',
    }),
  );
  const isolated = await open.execute({
    ...call,
    input: { url: 'https://example.org', purpose: 'Inspect' },
  });
  expect(isolated.failure).toMatchObject({
    scope: 'tool',
    failureGroup: 'browser',
    error: {
      code: 'browser_isolation_unavailable',
      sourceCode: 'missing_multi_profile',
      retryable: false,
      origin: 'tool',
    },
  });
  expect(isolated.failure?.error.message).toContain('Android System WebView');
  expect(isolated.failure?.error.message).toContain('web_fetch');
  expect(isolated.failure?.error.message).not.toContain('No active browser');

  browser.open.mockRejectedValueOnce(
    new BrowserRuntimeError('browser_webview_unavailable', 'WebView init failed', {
      retryable: true,
      sourceCode: 'webview_init_failed',
    }),
  );
  const webview = await open.execute({
    ...call,
    input: { url: 'https://example.org', purpose: 'Inspect' },
  });
  expect(webview.failure).toMatchObject({
    scope: 'call',
    error: {
      code: 'browser_webview_unavailable',
      sourceCode: 'webview_init_failed',
      retryable: true,
      origin: 'tool',
    },
  });

  browser.open.mockRejectedValueOnce(
    new BrowserRuntimeError('browser_stopped', 'Browser stopped by user.', {
      retryable: false,
      sourceCode: 'stopped_by_user',
    }),
  );
  const stopped = await open.execute({
    ...call,
    input: { url: 'https://example.org', purpose: 'Inspect' },
  });
  expect(stopped.failure).toMatchObject({
    scope: 'tool',
    failureGroup: 'browser',
    error: {
      code: 'browser_stopped',
      sourceCode: 'stopped_by_user',
      retryable: false,
      origin: 'tool',
    },
  });

  browser.open.mockRejectedValueOnce(new Error('raw native error'));
  const unknownOpen = await open.execute({
    ...call,
    input: { url: 'https://example.org', purpose: 'Inspect' },
  });
  expect(unknownOpen.failure).toMatchObject({
    scope: 'call',
    error: {
      code: 'browser_open_failed',
      sourceCode: 'unknown_native_error',
      retryable: true,
      origin: 'tool',
    },
  });
  expect(unknownOpen.failure?.error.message).toContain('web_fetch');

  browser.use.mockRejectedValueOnce(new Error('interrupted'));
  const [_, liveUse] = createBrowserTools(
    {
      ...browser,
      activity: () => ({
        turnId: 'turn',
        control: 'agent',
        step: 'read',
        site: 'https://example.org',
        tabId: 'tab',
        tabIds: ['tab'],
      }),
    },
    'chat',
    false,
  );
  const interrupted = await liveUse.execute({
    ...call,
    input: { command: { action: 'read' } },
  });
  expect(interrupted.failure).toMatchObject({
    scope: 'call',
    error: {
      code: 'browser_interrupted',
      sourceCode: 'interrupted',
      retryable: true,
      origin: 'tool',
    },
  });
  expect(interrupted.failure?.error.message).toContain('Outcome uncertain');
});
