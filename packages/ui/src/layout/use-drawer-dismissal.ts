import { useCallback, useEffect, useRef } from 'react';
import { type SharedValue, useAnimatedReaction, useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { useCommittedCallback } from '../utils/use-committed-callback';

type DrawerDismissalOptions = {
  progress: Pick<SharedValue<number>, 'get'>;
  status: 'closed' | 'open';
  isPermanent: boolean;
  isClosed: () => boolean;
  close: () => void;
};

/** Wait for both a settled drawer and a confirmed closed state, ignoring superseded closes. */
export function useDrawerDismissal({
  progress,
  status,
  isPermanent,
  isClosed,
  close,
}: DrawerDismissalOptions) {
  const requestId = useSharedValue(0);
  const nextId = useRef(0);
  const pending = useRef<{ id: number; finish(ready: boolean): void } | null>(null);
  const cancelPending = useCallback(() => pending.current?.finish(false), []);

  const finishClose = useCommittedCallback((id: number) => {
    if (pending.current?.id === id && progress.get() === 0 && isClosed()) {
      pending.current.finish(true);
    }
  });

  // A parent route event can precede the physical close. Send only completion to JS
  // and correlate it with the request that actually awaited this gesture.
  useAnimatedReaction(
    () => ({ id: requestId.get(), closed: progress.get() === 0 }),
    ({ id, closed }) => {
      if (id && closed) scheduleOnRN(finishClose, id);
    },
  );

  useEffect(() => {
    if (isPermanent || (status === 'closed' && progress.get() === 0)) {
      pending.current?.finish(true);
    } else if (status === 'open') {
      cancelPending();
    }
  }, [cancelPending, isPermanent, progress, status]);

  useEffect(() => cancelPending, [cancelPending]);

  const waitForClose = useCallback(
    (signal?: AbortSignal): Promise<boolean> => {
      if (signal?.aborted) return Promise.resolve(false);
      cancelPending();
      if (isPermanent || (isClosed() && progress.get() === 0)) {
        return Promise.resolve(true);
      }

      const id = ++nextId.current;
      return new Promise((resolve) => {
        const finish = (ready: boolean) => {
          pending.current = null;
          requestId.set(0);
          signal?.removeEventListener('abort', abort);
          resolve(ready);
        };
        const abort = () => finish(false);
        pending.current = { id, finish };
        signal?.addEventListener('abort', abort, { once: true });
        requestId.set(id);
        close();
      });
    },
    [cancelPending, close, isClosed, isPermanent, progress, requestId],
  );
  return { cancelPending, waitForClose };
}
