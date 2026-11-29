import { AppState, type AppStateStatus } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { type AsyncAction, useAsyncAction } from '../useAsyncAction';

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('useAsyncAction', () => {
  afterEach(() => {
    AppState.currentState = 'active';
    jest.restoreAllMocks();
  });

  it('requires an explicit kind when a custom kind union has no defaultKind', () => {
    function useMissingKind() {
      const action = useAsyncAction<'a' | 'b'>();
      // @ts-expect-error An explicit kind is required for this hook.
      return action.run(async () => 1);
    }

    expect(useMissingKind).toBeInstanceOf(Function);
  });

  it('maintains stable method references across state transitions and cancels on unmount', async () => {
    let latest!: AsyncAction;
    function Probe() {
      latest = useAsyncAction();
      return null;
    }

    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(<Probe />);
    });

    const initialMethods = {
      run: latest.run,
      cancel: latest.cancel,
      abort: latest.abort,
      activate: latest.activate,
      deactivate: latest.deactivate,
      getState: latest.getState,
      isActive: latest.isActive,
    };

    const deferred = createDeferred<string>();
    let observedSignal!: AbortSignal;
    let outcomePromise!: ReturnType<AsyncAction['run']>;

    act(() => {
      outcomePromise = latest.run(async ({ signal }) => {
        observedSignal = signal;
        return deferred.promise;
      });
    });

    expect(latest.isRunning).toBe(true);
    expect(latest.state).toEqual({ status: 'running', kind: 'default', runId: 1 });
    expect(latest.run).toBe(initialMethods.run);
    expect(latest.cancel).toBe(initialMethods.cancel);
    expect(latest.abort).toBe(initialMethods.abort);
    expect(latest.activate).toBe(initialMethods.activate);
    expect(latest.deactivate).toBe(initialMethods.deactivate);
    expect(latest.getState).toBe(initialMethods.getState);
    expect(latest.isActive).toBe(initialMethods.isActive);

    act(() => renderer.unmount());
    expect(observedSignal.aborted).toBe(true);
    expect(latest.isActive()).toBe(false);

    deferred.resolve('after-unmount');
    expect(await outcomePromise).toEqual({ status: 'cancelled' });
    expect(await latest.run(async () => 'late')).toEqual({ status: 'ignored' });
  });

  it('keeps aborted and deactivated runs visible until settlement', async () => {
    let latest!: AsyncAction<'preparing' | 'presenting', false>;
    function Probe() {
      latest = useAsyncAction<'preparing' | 'presenting'>({ defaultKind: 'preparing' });
      return null;
    }

    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(<Probe />);
    });

    const first = createDeferred<string>();
    const firstAbort = jest.fn();
    let firstOutcome!: ReturnType<typeof latest.run<string>>;
    act(() => {
      firstOutcome = latest.run(({ signal }) => {
        signal.addEventListener('abort', firstAbort);
        return first.promise;
      });
    });

    act(() => latest.abort());
    expect(firstAbort).toHaveBeenCalledTimes(1);
    expect(latest.state).toEqual({ status: 'running', kind: 'preparing', runId: 1 });
    expect(await latest.run(async () => 'duplicate')).toEqual({ status: 'ignored' });

    await act(async () => {
      first.resolve('ok');
      expect(await firstOutcome).toEqual({ status: 'completed', value: 'ok' });
    });
    expect(latest.isRunning).toBe(false);

    const second = createDeferred<string>();
    const secondAbort = jest.fn();
    let secondOutcome!: ReturnType<typeof latest.run<string>>;
    act(() => {
      secondOutcome = latest.run(({ signal }) => {
        signal.addEventListener('abort', secondAbort);
        return second.promise;
      });
    });

    act(() => latest.deactivate({ release: 'settled' }));
    expect(secondAbort).toHaveBeenCalledTimes(1);
    expect(latest.isActive()).toBe(false);
    expect(latest.isRunning).toBe(true);
    act(() => latest.activate());
    expect(await latest.run(async () => 'duplicate')).toEqual({ status: 'ignored' });

    await act(async () => {
      second.resolve('discarded');
      expect(await secondOutcome).toEqual({ status: 'cancelled' });
    });
    expect(latest.isRunning).toBe(false);

    act(() => renderer.unmount());
  });

  it('cancels active run on resetKey change while remaining active for new work', async () => {
    let latest!: AsyncAction;
    function Probe({ resetKey }: { resetKey: string }) {
      latest = useAsyncAction({ resetKey });
      return null;
    }

    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(<Probe resetKey="a" />);
    });

    const first = createDeferred<string>();
    let firstSignal!: AbortSignal;
    let firstOutcome!: ReturnType<AsyncAction['run']>;

    act(() => {
      firstOutcome = latest.run(({ signal }) => {
        firstSignal = signal;
        return first.promise;
      });
    });
    expect(latest.isRunning).toBe(true);

    act(() => {
      renderer.update(<Probe resetKey="b" />);
    });
    expect(firstSignal.aborted).toBe(true);
    expect(latest.isRunning).toBe(false);
    expect(latest.isActive()).toBe(true);

    const second = createDeferred<string>();
    let secondOutcome!: ReturnType<AsyncAction['run']>;
    act(() => {
      secondOutcome = latest.run(() => second.promise);
    });
    expect(latest.isRunning).toBe(true);

    await act(async () => {
      first.resolve('stale');
      expect(await firstOutcome).toEqual({ status: 'cancelled' });
    });
    expect(latest.isRunning).toBe(true);

    await act(async () => {
      second.resolve('ok');
      expect(await secondOutcome).toEqual({ status: 'completed', value: 'ok' });
    });
    expect(latest.isRunning).toBe(false);

    act(() => renderer.unmount());
  });

  it('respects cancelOnBackground predicate and boolean modes', async () => {
    let listener: ((state: AppStateStatus) => void) | undefined;
    const remove = jest.fn();
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, cb) => {
      listener = cb;
      return { remove };
    });

    let latest!: AsyncAction<'preparing' | 'presenting'>;
    function Probe() {
      latest = useAsyncAction<'preparing' | 'presenting'>({
        cancelOnBackground: (kind) => kind === 'preparing',
      });
      return null;
    }

    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(<Probe />);
    });

    const first = createDeferred<string>();
    let firstSignal!: AbortSignal;
    let firstOutcome!: ReturnType<typeof latest.run<string>>;
    act(() => {
      firstOutcome = latest.run(
        ({ signal }) => {
          firstSignal = signal;
          return first.promise;
        },
        { kind: 'preparing' },
      );
    });

    act(() => listener?.('background'));
    expect(firstSignal.aborted).toBe(true);
    expect(latest.isRunning).toBe(false);
    first.resolve('stale');
    expect(await firstOutcome).toEqual({ status: 'cancelled' });

    const second = createDeferred<string>();
    let secondSignal!: AbortSignal;
    let secondOutcome!: ReturnType<typeof latest.run<string>>;
    act(() => {
      secondOutcome = latest.run(
        ({ signal, setKind }) => {
          secondSignal = signal;
          setKind('presenting');
          return second.promise;
        },
        { kind: 'preparing' },
      );
    });
    expect(latest.kind).toBe('presenting');

    act(() => listener?.('background'));
    expect(secondSignal.aborted).toBe(false);
    expect(latest.isRunning).toBe(true);

    await act(async () => {
      second.resolve('done');
      expect(await secondOutcome).toEqual({ status: 'completed', value: 'done' });
    });

    act(() => renderer.unmount());
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it('supports manual activation lifecycle with autoActivate: false', async () => {
    let latest!: AsyncAction;
    function Probe() {
      latest = useAsyncAction({ autoActivate: false });
      return null;
    }

    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(<Probe />);
    });

    expect(latest.isActive()).toBe(false);
    expect(await latest.run(async () => 'ignored')).toEqual({ status: 'ignored' });

    act(() => latest.activate());
    expect(latest.isActive()).toBe(true);

    const first = createDeferred<string>();
    let firstOutcome!: ReturnType<AsyncAction['run']>;
    act(() => {
      firstOutcome = latest.run(() => first.promise);
    });
    expect(latest.isRunning).toBe(true);

    act(() => latest.deactivate());
    expect(latest.isRunning).toBe(false);
    expect(latest.isActive()).toBe(false);

    act(() => latest.activate());
    const second = createDeferred<string>();
    let secondOutcome!: ReturnType<AsyncAction['run']>;
    act(() => {
      secondOutcome = latest.run(() => second.promise);
    });
    expect(latest.isRunning).toBe(true);

    await act(async () => {
      first.resolve('stale');
      expect(await firstOutcome).toEqual({ status: 'cancelled' });
    });
    expect(latest.isRunning).toBe(true);

    await act(async () => {
      second.resolve('active');
      expect(await secondOutcome).toEqual({ status: 'completed', value: 'active' });
    });
    expect(latest.isRunning).toBe(false);

    act(() => renderer.unmount());
  });
});
