import type { BrowserPage } from '../page';
import { observePage } from '../pageObservation';

const page: BrowserPage = {
  kind: 'page',
  revision: 'first',
  title: 'Catalog',
  text: 'Post',
  elements: [],
  truncated: false,
};

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

test('a fresh version alone does not prove navigation, and explicit reads can recover omitted text', async () => {
  const next = { ...page, revision: 'second' };
  const read = jest.fn().mockResolvedValue(next);
  const pending = observePage(
    { action: 'back' },
    { kind: 'dispatched' },
    page,
    read,
    Date.now() + 12000,
  );
  await jest.runAllTimersAsync();
  await expect(pending).resolves.toMatchObject({
    observation: { outcome: 'unchanged', sameTextAs: 'first', changes: [] },
  });
  await expect(
    observePage({ action: 'read' }, next, page, read, Date.now() + 12000),
  ).resolves.toEqual({ ...next, observation: { outcome: 'unchanged', changes: [] } });
});

test('a boundary is distinct from movement and loading is not evidence of an empty result', async () => {
  const scroll = { delta: 0, atBoundary: true };
  const pending = observePage(
    { action: 'scroll', direction: 'down' },
    { ...page, scroll },
    page,
    async () => page,
    Date.now() + 12000,
  );
  await jest.runAllTimersAsync();
  await expect(pending).resolves.toMatchObject({ scroll, observation: { outcome: 'boundary' } });
  const busy = { ...page, matched: false, busy: true };
  const wait = observePage(
    { action: 'wait', state: 'hidden', text: 'Spinner' },
    busy,
    undefined,
    async () => busy,
    Date.now() + 12000,
  );
  await jest.runAllTimersAsync();
  await expect(wait).resolves.toMatchObject({ observation: { outcome: 'timeout' } });
});

test('a sensitive screen ends observation before any other page can be read', async () => {
  const read = jest.fn().mockResolvedValueOnce({ kind: 'login' }).mockResolvedValue(page);
  const pending = observePage(
    { action: 'search', text: 'games', revision: 'first', ref: 0 },
    { kind: 'dispatched' },
    page,
    read,
    Date.now() + 12000,
  );
  await jest.runAllTimersAsync();
  await expect(pending).resolves.toEqual({ kind: 'login' });
  expect(read).toHaveBeenCalledTimes(1);
});

test('a visible match wins immediately even when the rest of the page is busy', async () => {
  const read = jest.fn();
  const result = await observePage(
    { action: 'wait', text: 'Post' },
    { ...page, matched: true, busy: true },
    undefined,
    read,
    Date.now() + 12000,
  );
  expect(result).toMatchObject({ observation: { outcome: 'ready' } });
  expect(read).not.toHaveBeenCalled();
});

test('unrelated title changes do not delay a confirmed disappearance', async () => {
  const read = jest.fn().mockResolvedValue({ ...page, title: 'Updated', matched: false });
  const pending = observePage(
    { action: 'wait', text: 'Loading', state: 'hidden' },
    { ...page, matched: false },
    undefined,
    read,
    Date.now() + 12000,
  );
  await jest.runAllTimersAsync();
  await expect(pending).resolves.toMatchObject({ observation: { outcome: 'ready' } });
  expect(read).toHaveBeenCalledTimes(1);
});
