import { useCallback, useEffect, useRef, useState } from 'react';

import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { createDebouncedAction } from '@/frontend/utils/scheduling';

import type { AppSearchGroup, AppSearchPage, AppSearchRequest } from './types';

type SearchPhase = 'idle' | 'loading' | 'ready' | 'error';
type StoredSearchRequest = AppSearchRequest<unknown, unknown, unknown>;

/** Owns debounce, cancellation and independent group continuations for the search route. */
export function useAppSearchResults(request: StoredSearchRequest) {
  const [query, setQuery] = useState('');
  const [matchedQuery, setMatchedQuery] = useState('');
  const [filters, setFilters] = useState(() => request.filter?.initialValue);
  const [groups, setGroups] = useState<readonly AppSearchGroup<unknown>[]>([]);
  const [nextCursor, setNextCursor] = useState<string>();
  const [phase, setPhase] = useState<SearchPhase>(request.loadRecent ? 'loading' : 'idle');
  const [loadingGroupKey, setLoadingGroupKey] = useState<string | null>();
  const [failedGroupKeys, setFailedGroupKeys] = useState<readonly (string | null)[]>([]);
  const [reloadVersion, setReloadVersion] = useState(0);
  const [resultVersion, setResultVersion] = useState(0);
  const requestNumberRef = useRef(0);
  const searchAbortRef = useRef<AbortController | null>(null);
  const { cancel: cancelPagination, run: runPagination } = useAsyncAction({ resetKey: request });

  useEffect(() => {
    const searchQuery = query.trim();
    const loadPage = searchQuery ? request.search : request.loadRecent;
    if (!loadPage) return;

    const requestNumber = ++requestNumberRef.current;
    const controller = new AbortController();
    searchAbortRef.current = controller;
    const input = { filters, query: searchQuery, signal: controller.signal };
    const load = () => {
      void Promise.resolve()
        .then(() => {
          controller.signal.throwIfAborted();
          return loadPage(input);
        })
        .then(
          (page) => {
            if (controller.signal.aborted || requestNumber !== requestNumberRef.current) return;
            setLoadingGroupKey(undefined);
            setFailedGroupKeys([]);
            setGroups(page.groups);
            setMatchedQuery(searchQuery);
            setNextCursor(page.nextCursor);
            setPhase('ready');
            setResultVersion((current) => current + 1);
          },
          () => {
            if (controller.signal.aborted || requestNumber !== requestNumberRef.current) return;
            setGroups([]);
            setMatchedQuery('');
            setNextCursor(undefined);
            setPhase('error');
          },
        );
    };
    const delay = searchQuery ? (request.debounceMs ?? 0) : 0;
    const action = createDebouncedAction(load, delay);
    action.schedule();
    return () => {
      action.cancel();
      controller.abort();
    };
  }, [filters, query, reloadVersion, request]);

  const cancelRequests = useCallback(() => {
    searchAbortRef.current?.abort();
    cancelPagination();
    requestNumberRef.current += 1;
    setNextCursor(undefined);
    setLoadingGroupKey(undefined);
    setFailedGroupKeys([]);
  }, [cancelPagination]);

  const changeQuery = useCallback(
    (value: string) => {
      if (value === query) return;
      cancelRequests();
      setQuery(value);
      const searchQuery = value.trim();
      if (!searchQuery) setMatchedQuery('');
      const nextPhase = searchQuery || request.loadRecent ? 'loading' : 'idle';
      if (nextPhase === 'idle') setGroups([]);
      setPhase(nextPhase);
    },
    [cancelRequests, query, request.loadRecent],
  );
  const changeFilters = useCallback(
    (value: unknown) => {
      if (Object.is(value, filters)) return;
      cancelRequests();
      setFilters(value);
      const nextPhase = query.trim() || request.loadRecent ? 'loading' : 'idle';
      if (nextPhase === 'idle') setGroups([]);
      setPhase(nextPhase);
    },
    [cancelRequests, filters, query, request.loadRecent],
  );

  const loadMore = useCallback(
    (groupKey?: string) => {
      const searchQuery = query.trim();
      const loadPage = searchQuery ? request.search : request.loadRecent;
      const cursor =
        groupKey === undefined
          ? nextCursor
          : groups.find((group) => group.key === groupKey)?.nextCursor;
      if (!loadPage || !cursor || phase !== 'ready') return;

      const requestNumber = requestNumberRef.current;
      const key = groupKey ?? null;
      void runPagination(async ({ signal }) => {
        setLoadingGroupKey(key);
        await Promise.resolve();
        signal.throwIfAborted();
        return loadPage({ cursor, filters, groupKey, query: searchQuery, signal });
      }).then((outcome) => {
        if (
          requestNumber !== requestNumberRef.current ||
          outcome.status === 'ignored' ||
          outcome.status === 'cancelled'
        )
          return;
        setLoadingGroupKey(undefined);
        if (outcome.status === 'failed') {
          setFailedGroupKeys((keys) => (keys.includes(key) ? keys : [...keys, key]));
          return;
        }
        setFailedGroupKeys((keys) => keys.filter((failed) => failed !== key));
        const page = outcome.value;
        setGroups((current) => mergeSearchGroups(current, page, request.keyExtractor));
        if (groupKey === undefined) setNextCursor(page.nextCursor);
      });
    },
    [filters, groups, nextCursor, phase, query, request, runPagination],
  );
  const retry = useCallback(() => {
    cancelRequests();
    setGroups([]);
    setPhase('loading');
    setReloadVersion((current) => current + 1);
  }, [cancelRequests]);

  return {
    changeFilters,
    changeQuery,
    failedGroupKeys,
    filters,
    groups,
    loadingGroupKey,
    loadMore,
    matchedQuery,
    phase,
    query,
    resultVersion,
    retry,
  };
}

function mergeSearchGroups(
  currentGroups: readonly AppSearchGroup<unknown>[],
  page: AppSearchPage<unknown>,
  keyExtractor: (item: unknown) => string,
): readonly AppSearchGroup<unknown>[] {
  const pageGroups = new Map(page.groups.map((group) => [group.key, group]));
  const mergedGroups = currentGroups.map((group) => {
    const incoming = pageGroups.get(group.key);
    if (!incoming) return group;
    pageGroups.delete(group.key);
    const existingKeys = new Set(group.items.map(keyExtractor));
    return {
      ...group,
      items: [
        ...group.items,
        ...incoming.items.filter((item) => !existingKeys.has(keyExtractor(item))),
      ],
      nextCursor: incoming.nextCursor,
      title: incoming.title ?? group.title,
    };
  });
  return [...mergedGroups, ...pageGroups.values()];
}
