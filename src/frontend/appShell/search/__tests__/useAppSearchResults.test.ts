import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { AppSearchPage, AppSearchRequest } from '../types';
import { useAppSearchResults } from '../useAppSearchResults';

type Request = AppSearchRequest<unknown, unknown, unknown>;

describe('search route requests', () => {
  let renderer: ReactTestRenderer | undefined;
  let observed: ReturnType<typeof useAppSearchResults>;
  const search = jest.fn();

  function Probe({ request }: { request: Request }) {
    observed = useAppSearchResults(request);
    return null;
  }

  async function render(options: Partial<Request> = {}) {
    const request: Request = {
      emptyText: 'No results',
      keyExtractor: String,
      getAccessibilityLabel: String,
      placeholder: 'Search',
      renderItem: String,
      search,
      ...options,
    };
    await act(async () => {
      renderer = create(createElement(Probe, { request }));
    });
  }

  beforeEach(() => {
    jest.useFakeTimers();
    search.mockReset().mockResolvedValue({ groups: [] });
  });
  afterEach(async () => {
    await act(async () => renderer?.unmount());
    jest.useRealTimers();
  });

  test('keeps text responsive while debouncing expensive queries and cancelling the previous request', async () => {
    const recents = [{ key: 'recent', items: ['recent'] }];
    const results = [{ key: 'sessions', items: ['current'] }];
    const pending = deferred<AppSearchPage<unknown>>();
    search.mockReturnValueOnce(pending.promise).mockResolvedValueOnce({ groups: results });
    await render({ debounceMs: 250, loadRecent: () => ({ groups: recents }) });
    await act(async () => observed.changeQuery('计'));
    expect(observed.query).toBe('计');
    expect(observed.groups).toBe(recents);
    await act(async () => jest.advanceTimersByTime(200));
    await act(async () => observed.changeQuery('计划'));
    await act(async () => jest.advanceTimersByTime(249));
    expect(search).not.toHaveBeenCalled();
    await act(async () => jest.advanceTimersByTime(1));
    expect(search).toHaveBeenCalledTimes(1);
    expect(search.mock.calls[0][0].query).toBe('计划');

    await act(async () => observed.changeQuery('新计划'));
    expect(search.mock.calls[0][0].signal.aborted).toBe(true);
    expect(observed.groups).toBe(recents);
    await act(async () => pending.resolve({ groups: [{ key: 'old', items: ['stale'] }] }));
    expect(observed.groups).toBe(recents);
    expect(observed.phase).toBe('loading');
    expect(observed.matchedQuery).toBe('');
    await act(async () => jest.advanceTimersByTime(250));
    expect(search.mock.calls[1][0].query).toBe('新计划');
    expect(observed.phase).toBe('ready');
    expect(observed.groups).toBe(results);
    expect(observed.matchedQuery).toBe('新计划');
  });

  test('keeps the old results while applying filters and drops them when cleared to idle', async () => {
    const original = [{ key: 'sessions', items: ['original'], nextCursor: 'group-page' }];
    const filtered = [{ key: 'sessions', items: ['filtered'] }];
    const pagination = deferred<AppSearchPage<unknown>>();
    const filterSearch = deferred<AppSearchPage<unknown>>();
    const clearedSearch = deferred<AppSearchPage<unknown>>();
    search
      .mockResolvedValueOnce({ groups: original, nextCursor: 'next-page' })
      .mockReturnValueOnce(pagination.promise)
      .mockReturnValueOnce(filterSearch.promise)
      .mockReturnValueOnce(clearedSearch.promise);
    await render({
      debounceMs: 250,
      filter: { component: () => null, context: undefined, initialValue: 'all' },
    });
    await act(async () => observed.changeQuery('plan'));
    await act(async () => jest.advanceTimersByTime(250));
    await act(async () => observed.loadMore('sessions'));
    expect(observed.loadingGroupKey).toBe('sessions');

    await act(async () => observed.changeFilters('messages'));
    expect(search.mock.calls[1][0].signal.aborted).toBe(true);
    expect(observed.phase).toBe('loading');
    expect(observed.groups).toBe(original);
    expect(observed.loadingGroupKey).toBeUndefined();
    await act(async () => {
      observed.loadMore();
      observed.loadMore('sessions');
      pagination.resolve({ groups: [{ key: 'sessions', items: ['stale page'] }] });
      jest.advanceTimersByTime(249);
    });
    expect(search).toHaveBeenCalledTimes(2);
    expect(observed.failedGroupKeys).toEqual([]);
    expect(observed.groups).toBe(original);

    await act(async () => jest.advanceTimersByTime(1));
    expect(search.mock.calls[2][0]).toMatchObject({ query: 'plan', filters: 'messages' });
    expect(observed.groups).toBe(original);
    await act(async () => filterSearch.resolve({ groups: filtered }));
    expect(observed.phase).toBe('ready');
    expect(observed.groups).toBe(filtered);

    await act(async () => observed.changeQuery('another plan'));
    await act(async () => jest.advanceTimersByTime(250));
    await act(async () => observed.changeQuery('  '));
    expect(search.mock.calls[3][0].signal.aborted).toBe(true);
    expect(observed.phase).toBe('idle');
    expect(observed.groups).toEqual([]);
    expect(observed.matchedQuery).toBe('');
    await act(async () => clearedSearch.resolve({ groups: original }));
    expect(observed.phase).toBe('idle');
    expect(observed.groups).toEqual([]);
    expect(observed.matchedQuery).toBe('');
  });

  test('loads recents immediately and cancels a pending query when cleared', async () => {
    const loadRecent = jest.fn().mockResolvedValue({ groups: [{ key: 'recent', items: ['a'] }] });
    await render({ debounceMs: 250, loadRecent });
    expect(loadRecent).toHaveBeenCalledTimes(1);
    await act(async () => observed.changeQuery('plan'));
    await act(async () => observed.changeQuery(''));
    await act(async () => jest.advanceTimersByTime(250));
    expect(search).not.toHaveBeenCalled();
    expect(loadRecent).toHaveBeenCalledTimes(2);
    expect(observed.groups).toEqual([{ key: 'recent', items: ['a'] }]);
  });

  test('clears the matched query immediately when returning to recent items', async () => {
    const recents = [{ key: 'recent', items: ['recent'] }];
    const results = [{ key: 'sessions', items: ['Plan'] }];
    const pending = deferred<AppSearchPage<unknown>>();
    const loadRecent = jest
      .fn()
      .mockResolvedValueOnce({ groups: recents })
      .mockReturnValueOnce(pending.promise);
    search.mockResolvedValueOnce({ groups: results });
    await render({ loadRecent });
    expect(observed.matchedQuery).toBe('');
    await act(async () => observed.changeQuery('plan'));
    expect(observed.matchedQuery).toBe('plan');

    await act(async () => observed.changeQuery(''));
    expect(observed.phase).toBe('loading');
    expect(observed.groups).toBe(results);
    expect(observed.matchedQuery).toBe('');

    await act(async () => pending.resolve({ groups: recents }));
    expect(observed.phase).toBe('ready');
    expect(observed.groups).toBe(recents);
    expect(observed.matchedQuery).toBe('');
  });

  test('drops the previous matched query if the replacement search fails', async () => {
    await render();
    await act(async () => observed.changeQuery('plan'));
    expect(observed.matchedQuery).toBe('plan');

    search.mockRejectedValueOnce(new Error('temporary search failure'));
    await act(async () => observed.changeQuery('a different plan'));
    expect(observed.phase).toBe('error');
    expect(observed.groups).toEqual([]);
    expect(observed.matchedQuery).toBe('');
  });

  test('continues one group without moving or advancing its sibling and suppresses duplicate presses', async () => {
    const sessions = { key: 'sessions', items: ['session-1'], nextCursor: 'titles-next' };
    search.mockResolvedValueOnce({
      groups: [sessions, { key: 'messages', items: [], nextCursor: 'scan-next' }],
    });
    await render();
    await act(async () => observed.changeQuery('plan'));
    const pending = deferred<AppSearchPage<unknown>>();
    search.mockReturnValueOnce(pending.promise);
    await act(async () => {
      observed.loadMore('messages');
      observed.loadMore('messages');
    });
    expect(search).toHaveBeenCalledTimes(2);
    expect(search.mock.calls[1][0]).toMatchObject({ groupKey: 'messages', cursor: 'scan-next' });
    expect(observed.loadingGroupKey).toBe('messages');
    await act(async () => pending.resolve({ groups: [{ key: 'messages', items: ['message-1'] }] }));
    expect(observed.groups[0]).toBe(sessions);
    expect(observed.groups[0].nextCursor).toBe('titles-next');
    expect(observed.groups[1]).toMatchObject({ items: ['message-1'], nextCursor: undefined });
    expect(observed.loadingGroupKey).toBeUndefined();
  });

  test('discards pagination from an old query and keeps a failed continuation retryable', async () => {
    search.mockResolvedValue({
      groups: [{ key: 'messages', items: ['initial'], nextCursor: 'next' }],
    });
    await render();
    await act(async () => observed.changeQuery('old'));
    const pending = deferred<AppSearchPage<unknown>>();
    search.mockReturnValueOnce(pending.promise);
    await act(async () => observed.loadMore('messages'));
    await act(async () => observed.changeQuery('new'));
    expect(search.mock.calls[1][0].signal.aborted).toBe(true);
    await act(async () => pending.resolve({ groups: [{ key: 'messages', items: ['stale'] }] }));
    expect(observed.groups[0].items).toEqual(['initial']);
    search.mockRejectedValueOnce(new Error('temporary read failure'));
    await act(async () => observed.loadMore('messages'));
    expect(observed.groups[0].nextCursor).toBe('next');
    expect(observed.loadingGroupKey).toBeUndefined();
    expect(observed.failedGroupKeys).toEqual(['messages']);
    search.mockResolvedValueOnce({ groups: [{ key: 'messages', items: ['second'] }] });
    await act(async () => observed.loadMore('messages'));
    expect(search.mock.lastCall?.[0]).toMatchObject({
      cursor: 'next',
      groupKey: 'messages',
      query: 'new',
    });
    expect(observed.groups[0].items).toEqual(['initial', 'second']);
    expect(observed.failedGroupKeys).toEqual([]);
  });

  test('keeps failures independent and clears them when filters change', async () => {
    const groups = [{ key: 'sessions', items: ['first'], nextCursor: 'title' }];
    search.mockResolvedValue({ groups, nextCursor: 'page' });
    await render();
    await act(async () => observed.changeQuery('plan'));
    search.mockRejectedValueOnce(new Error('page')).mockRejectedValueOnce(new Error('title'));
    await act(async () => observed.loadMore());
    await act(async () => observed.loadMore('sessions'));
    expect(observed.failedGroupKeys).toEqual([null, 'sessions']);
    await act(async () => observed.loadMore());
    expect(search.mock.lastCall?.[0].cursor).toBe('page');
    expect(observed.failedGroupKeys).toEqual(['sessions']);
    await act(async () => observed.changeFilters('archived'));
    expect(observed.failedGroupKeys).toEqual([]);
  });

  test('aborts an in-flight continuation when the search route leaves', async () => {
    search.mockResolvedValueOnce({
      groups: [{ key: 'messages', items: ['initial'], nextCursor: 'next' }],
    });
    await render();
    await act(async () => observed.changeQuery('plan'));
    const pending = deferred<AppSearchPage<unknown>>();
    search.mockReturnValueOnce(pending.promise);
    await act(async () => observed.loadMore('messages'));

    await act(async () => renderer?.unmount());
    renderer = undefined;
    expect(search.mock.calls[1][0].signal.aborted).toBe(true);
    await act(async () => pending.resolve({ groups: [] }));
  });

  test('updates resultVersion and matchedQuery only when a new query settles', async () => {
    search.mockResolvedValueOnce({
      groups: [{ key: 'messages', items: ['first'], nextCursor: 'next' }],
    });
    await render({ debounceMs: 250 });
    const initialVersion = observed.resultVersion;

    await act(async () => observed.changeQuery('react'));
    await act(async () => jest.advanceTimersByTime(250));
    const settledVersion = observed.resultVersion;
    expect(settledVersion).toBe(initialVersion + 1);
    expect(observed.matchedQuery).toBe('react');

    // Pagination keeps the same resultVersion so list scroll position is preserved.
    search.mockResolvedValueOnce({
      groups: [{ key: 'messages', items: ['second'] }],
    });
    await act(async () => observed.loadMore('messages'));
    expect(observed.resultVersion).toBe(settledVersion);
    expect(observed.matchedQuery).toBe('react');

    // Changing query keeps resultVersion stable while debouncing/loading, then increments on settle.
    const nextSearch = deferred<AppSearchPage<unknown>>();
    search.mockReturnValueOnce(nextSearch.promise);
    await act(async () => observed.changeQuery('  react native  '));
    expect(observed.phase).toBe('loading');
    expect(observed.query).toBe('  react native  ');
    expect(observed.resultVersion).toBe(settledVersion);
    expect(observed.matchedQuery).toBe('react');

    await act(async () => jest.advanceTimersByTime(250));
    expect(search.mock.lastCall?.[0].query).toBe('react native');
    expect(observed.phase).toBe('loading');
    expect(observed.groups[0].items).toEqual(['first', 'second']);
    expect(observed.matchedQuery).toBe('react');

    await act(async () =>
      nextSearch.resolve({ groups: [{ key: 'messages', items: ['refined'] }] }),
    );
    expect(observed.resultVersion).toBe(settledVersion + 1);
    expect(observed.matchedQuery).toBe('react native');
  });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((nextResolve) => {
    resolve = nextResolve;
  });
  return { promise, resolve };
}
