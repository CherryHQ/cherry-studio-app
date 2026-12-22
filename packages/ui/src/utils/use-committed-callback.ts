import { useCallback, useLayoutEffect, useRef } from 'react';

/** Stable identity for native and asynchronous handlers that read the latest committed render. */
export function useCommittedCallback<TArgs extends unknown[], TResult>(
  callback: (...args: TArgs) => TResult,
) {
  const latest = useRef(callback);
  useLayoutEffect(() => {
    latest.current = callback;
  }, [callback]);
  return useCallback((...args: TArgs) => latest.current(...args), []);
}
