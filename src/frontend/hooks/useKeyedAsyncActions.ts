import { useCallback, useEffect, useRef } from 'react';

/** Admits independent keyed actions and invalidates their presentation when the owner leaves. */
export function useKeyedAsyncActions() {
  const scope = useRef<Set<string> | undefined>(new Set());
  useEffect(() => {
    scope.current ??= new Set();
    return () => {
      scope.current = undefined;
    };
  }, []);
  return useCallback(async <T>(key: string, action: (isCurrent: () => boolean) => Promise<T>) => {
    const active = scope.current;
    if (!active || active.has(key)) return undefined;
    active.add(key);
    try {
      return await action(() => scope.current === active);
    } finally {
      active.delete(key);
    }
  }, []);
}
