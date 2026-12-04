import { useEffect, useRef } from 'react';

type ScrollToOffset = {
  scrollToOffset(options: { offset: number; animated: boolean }): void | Promise<void>;
};

/** Keeps the list mounted and resets its offset when it starts showing a different result set. */
export function useResetScrollOnChange<T extends ScrollToOffset>(identity: string | number) {
  const listRef = useRef<T>(null);
  const previousIdentity = useRef(identity);
  useEffect(() => {
    if (previousIdentity.current === identity) return;
    previousIdentity.current = identity;
    void listRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, [identity]);
  return listRef;
}
