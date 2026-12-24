import { AppState, type AppStateStatus } from 'react-native';

export function getAppState() {
  return AppState?.currentState;
}

type LifecycleObserver = {
  onChange?(
    state: AppStateStatus,
    transition: { previous: ReturnType<typeof getAppState>; resumed: boolean },
  ): void;
  onActive?(): void;
  onInactive?(): void;
  onResume?(): void;
  onFocus?(): void;
};

// Native sheets can interrupt activity without entering the background.
// Remember a real background through any intermediate inactive events.
export function observeAppLifecycle(observer: LifecycleObserver) {
  let previous = getAppState();
  let backgrounded = previous === 'background';
  const focus = observer.onFocus && AppState?.addEventListener?.('focus', observer.onFocus);
  const changes =
    (observer.onChange || observer.onActive || observer.onInactive || observer.onResume) &&
    AppState?.addEventListener?.('change', (state) => {
      const resumed = backgrounded && state === 'active';
      if (state === 'background') backgrounded = true;
      if (state === 'active') backgrounded = false;
      const transition = { previous, resumed };
      previous = state;
      observer.onChange?.(state, transition);
      if (state === 'active') observer.onActive?.();
      else observer.onInactive?.();
      if (resumed) observer.onResume?.();
    });
  return {
    remove() {
      changes?.remove();
      focus?.remove();
    },
  };
}

export function waitForAppActive(signal: AbortSignal): Promise<void> {
  if (signal.aborted || getAppState() === 'active') {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      subscription.remove();
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const subscription = observeAppLifecycle({ onActive: finish });
    signal.addEventListener('abort', finish, { once: true });
    // Re-check after subscribing in case the state became active synchronously.
    if (getAppState() === 'active' || signal.aborted) {
      finish();
    }
  });
}
