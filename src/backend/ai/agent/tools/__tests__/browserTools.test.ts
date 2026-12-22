import { createBrowserTools } from '../web/browserTools';

const browser = {
  isAvailable: () => true,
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
  const [open, use, capture] = createBrowserTools(browser, 'chat', true);
  expect([open.approval, use.approval, capture.approval]).toEqual(['ask', 'auto', 'ask']);
  expect([open, capture].every((t) => t.autoApprovalEligible === false)).toBe(true);
  browser.capture.mockResolvedValueOnce('pixels');
  const result = await capture.execute({ ...call, input: { purpose: 'Check layout' } });
  expect(result.modelImages).toEqual([{ data: 'pixels', mediaType: 'image/jpeg' }]);
  expect(result.value).toEqual({ status: 'captured' });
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

test('returns fresh page refs in the same model step without replaying a mutation', async () => {
  const usePage = jest.fn().mockResolvedValueOnce({ kind: 'changed' }).mockResolvedValueOnce({
    kind: 'page',
    revision: 'after',
    tab: 1,
    tabs: 1,
    elements: [],
    text: 'Next',
    title: 'Next',
  });
  const [, use] = createBrowserTools({ ...browser, use: usePage }, 'chat', false);
  const result = await use.execute({
    ...call,
    input: { command: { action: 'scroll', direction: 'down' } },
  });
  expect(result.modelValue).toMatchObject({ kind: 'page', revision: 'after' });
  expect(usePage.mock.calls.map(([, command]) => command.action)).toEqual(['scroll', 'read']);
});
test('never repeats a click if the page disappears before the next read', async () => {
  const usePage = jest
    .fn()
    .mockResolvedValueOnce({ kind: 'changed' })
    .mockRejectedValueOnce(new Error('Page replaced'));
  const [, use] = createBrowserTools({ ...browser, use: usePage }, 'chat', false);
  const result = await use.execute({
    ...call,
    input: { command: { action: 'click', revision: 'r1', ref: 0 } },
  });
  expect(result.value).toMatchObject({ status: 'error' });
  expect(usePage.mock.calls.map(([, command]) => command.action)).toEqual(['click', 'read']);
});

test('an action and requested handover return only the new viewport in one call', async () => {
  const page = { kind: 'page', text: 'Before', title: 'Example', tab: 1, tabs: 1 };
  const use = jest
    .fn()
    .mockResolvedValueOnce(page)
    .mockResolvedValueOnce({ ...page, text: 'After', handover: 'completed' });
  const [, tool] = createBrowserTools({ ...browser, use }, 'chat', false);
  const result = await tool.execute({
    ...call,
    input: { command: { action: 'scroll', direction: 'down' }, next: 'handover' },
  });
  expect(use.mock.calls.map(([, command]) => command.action)).toEqual(['scroll', 'handover']);
  expect(result.modelValue).toMatchObject({ text: 'After', handover: 'completed', action: 'read' });
  expect(result.value).not.toHaveProperty('text');
});

test.each([{ kind: 'stale' }, { kind: 'page', handover: 'completed' }])(
  'never requests a second handover after %j',
  async (outcome) => {
    const use = jest.fn().mockResolvedValueOnce(outcome);
    const [, tool] = createBrowserTools({ ...browser, use }, 'chat', false);
    const result = await tool.execute({
      ...call,
      input: { command: { action: 'read' }, next: 'handover' },
    });
    expect(use).toHaveBeenCalledTimes(1);
    expect(result.modelValue).toMatchObject(outcome);
  },
);
