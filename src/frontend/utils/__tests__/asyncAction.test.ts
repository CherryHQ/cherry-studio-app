import { createAsyncActionMachine } from '../asyncAction';

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('createAsyncActionMachine', () => {
  it('requires an explicit kind when the kind union excludes default and no defaultKind is set', () => {
    const machine = createAsyncActionMachine<'preview' | 'import'>();
    const runWithoutKind = () =>
      // @ts-expect-error An explicit kind is required for this machine.
      machine.run(async () => 'missing-kind');

    expect(runWithoutKind).toBeInstanceOf(Function);
  });

  it('drops concurrent runs synchronously in drop mode and tracks state transitions', async () => {
    const machine = createAsyncActionMachine<'preview' | 'import'>();
    const states: ReturnType<typeof machine.getState>[] = [];
    const unsubscribe = machine.subscribe(() => states.push(machine.getState()));

    expect(machine.getState()).toEqual({ status: 'idle' });
    expect(machine.isActive()).toBe(true);

    const deferred = createDeferred<string>();
    const firstPromise = machine.run(() => deferred.promise, { kind: 'preview' });
    expect(machine.getState()).toEqual({ status: 'running', kind: 'preview', runId: 1 });

    const secondOp = jest.fn(async () => 'ignored');
    const secondOutcome = await machine.run(secondOp, { kind: 'import' });
    expect(secondOutcome).toEqual({ status: 'ignored' });
    expect(secondOp).not.toHaveBeenCalled();

    deferred.resolve('ok');
    expect(await firstPromise).toEqual({ status: 'completed', value: 'ok' });
    expect(machine.getState()).toEqual({ status: 'idle' });
    expect(states).toEqual([{ status: 'running', kind: 'preview', runId: 1 }, { status: 'idle' }]);

    const failure = new Error('boom');
    const failedOutcome = await machine.run(
      () => {
        throw failure;
      },
      { kind: 'import' },
    );
    expect(failedOutcome).toEqual({ status: 'failed', error: failure });
    expect(machine.getState()).toEqual({ status: 'idle' });

    unsubscribe();
  });

  it('aborts prior run in replace mode before starting next run and ignores stale settlement', async () => {
    const machine = createAsyncActionMachine({ mode: 'replace' });
    const events: string[] = [];
    const firstDeferred = createDeferred<string>();
    const secondDeferred = createDeferred<string>();

    const firstPromise = machine.run(async ({ signal }) => {
      events.push(`first:start:aborted=${signal.aborted}`);
      signal.addEventListener('abort', () => {
        const current = machine.getState();
        events.push(
          `first:abort:state=${current.status}:runId=${current.status === 'running' ? current.runId : 'none'}`,
        );
      });
      return firstDeferred.promise;
    });

    const secondPromise = machine.run(async ({ signal, runId }) => {
      events.push(`second:start:runId=${runId}:aborted=${signal.aborted}`);
      return secondDeferred.promise;
    });

    expect(events).toEqual([
      'first:start:aborted=false',
      'first:abort:state=running:runId=2',
      'second:start:runId=2:aborted=false',
    ]);
    expect(machine.getState()).toEqual({ status: 'running', kind: 'default', runId: 2 });

    firstDeferred.resolve('stale');
    expect(await firstPromise).toEqual({ status: 'cancelled' });
    expect(machine.getState()).toEqual({ status: 'running', kind: 'default', runId: 2 });

    secondDeferred.resolve('fresh');
    expect(await secondPromise).toEqual({ status: 'completed', value: 'fresh' });
    expect(machine.getState()).toEqual({ status: 'idle' });
  });

  it('publishes idle before firing abort listeners and safely handles re-entrant abort listeners', async () => {
    const machine = createAsyncActionMachine({ mode: 'replace' });
    const seenStatuses: string[] = [];
    const firstDeferred = createDeferred<void>();

    const firstPromise = machine.run(async ({ signal }) => {
      signal.addEventListener('abort', () => {
        seenStatuses.push(machine.getState().status);
        machine.cancel();
      });
      return firstDeferred.promise;
    });

    const secondPromise = machine.run(async () => 'never');
    expect(seenStatuses).toEqual(['running']);
    expect(await secondPromise).toEqual({ status: 'cancelled' });
    expect(machine.getState()).toEqual({ status: 'idle' });

    firstDeferred.reject(new Error('stale rejection'));
    expect(await firstPromise).toEqual({ status: 'cancelled' });
  });

  it('releases a replacement aborted synchronously before its operation starts', async () => {
    const machine = createAsyncActionMachine({ mode: 'replace' });
    const first = machine.run(({ signal }) => {
      signal.addEventListener('abort', () => machine.abort());
    });

    const replacement = jest.fn(async () => 'never');
    expect(await machine.run(replacement)).toEqual({ status: 'cancelled' });
    expect(replacement).not.toHaveBeenCalled();
    expect(await first).toEqual({ status: 'cancelled' });
    expect(machine.getState()).toEqual({ status: 'idle' });
  });

  it('prevents stale aborted runs from clearing a newer run after cancel + re-run', async () => {
    const machine = createAsyncActionMachine();
    const firstDeferred = createDeferred<string>();
    const secondDeferred = createDeferred<string>();
    const abortOrder: string[] = [];

    const firstPromise = machine.run(async ({ signal }) => {
      signal.addEventListener('abort', () => {
        abortOrder.push(machine.getState().status);
      });
      return firstDeferred.promise;
    });

    machine.cancel();
    expect(abortOrder).toEqual(['idle']);
    expect(machine.getState()).toEqual({ status: 'idle' });

    const secondPromise = machine.run(() => secondDeferred.promise);
    expect(machine.getState()).toEqual({ status: 'running', kind: 'default', runId: 2 });

    firstDeferred.reject(new Error('late error'));
    expect(await firstPromise).toEqual({ status: 'cancelled' });
    expect(machine.getState()).toEqual({ status: 'running', kind: 'default', runId: 2 });

    secondDeferred.resolve('winner');
    expect(await secondPromise).toEqual({ status: 'completed', value: 'winner' });
    expect(machine.getState()).toEqual({ status: 'idle' });
  });

  it('aborts without releasing a drop run and accepts a successful settlement', async () => {
    const machine = createAsyncActionMachine();
    const deferred = createDeferred<string>();
    const onAbort = jest.fn();
    const outcome = machine.run(async ({ signal, isCurrent }) => {
      signal.addEventListener('abort', onAbort);
      const value = await deferred.promise;
      expect(isCurrent()).toBe(false);
      return value;
    });

    machine.abort();
    expect(onAbort).toHaveBeenCalledTimes(1);
    expect(machine.getState()).toEqual({ status: 'running', kind: 'default', runId: 1 });
    const duplicate = jest.fn(async () => 'duplicate');
    expect(await machine.run(duplicate)).toEqual({ status: 'ignored' });
    expect(duplicate).not.toHaveBeenCalled();

    deferred.resolve('ok');
    expect(await outcome).toEqual({ status: 'completed', value: 'ok' });
    expect(machine.getState()).toEqual({ status: 'idle' });
  });

  it('reports a rejection after abort as cancelled and releases the run', async () => {
    const machine = createAsyncActionMachine();
    const deferred = createDeferred<void>();
    const outcome = machine.run(() => deferred.promise);

    machine.abort();
    expect(machine.getState().status).toBe('running');
    deferred.reject(new Error('aborted'));

    expect(await outcome).toEqual({ status: 'cancelled' });
    expect(machine.getState()).toEqual({ status: 'idle' });
  });

  it('discards a successful result and keeps the run until it settles', async () => {
    const machine = createAsyncActionMachine();
    const deferred = createDeferred<string>();
    const outcome = machine.run(() => deferred.promise);

    machine.abort({ discard: true });
    expect(machine.getState().status).toBe('running');
    deferred.resolve('discarded');

    expect(await outcome).toEqual({ status: 'cancelled' });
    expect(machine.getState()).toEqual({ status: 'idle' });
  });

  it('keeps a deactivated drop run until settlement even when reactivated', async () => {
    const machine = createAsyncActionMachine();
    const deferred = createDeferred<string>();
    const onAbort = jest.fn();
    const outcome = machine.run(({ signal }) => {
      signal.addEventListener('abort', onAbort);
      return deferred.promise;
    });

    machine.deactivate({ release: 'settled' });
    expect(onAbort).toHaveBeenCalledTimes(1);
    expect(machine.isActive()).toBe(false);
    expect(machine.getState().status).toBe('running');

    machine.activate();
    expect(machine.isActive()).toBe(true);
    expect(machine.getState().status).toBe('running');
    const duplicate = jest.fn(async () => 'duplicate');
    expect(await machine.run(duplicate)).toEqual({ status: 'ignored' });
    expect(duplicate).not.toHaveBeenCalled();

    deferred.resolve('discarded');
    expect(await outcome).toEqual({ status: 'cancelled' });
    expect(machine.getState()).toEqual({ status: 'idle' });
    expect(await machine.run(async () => 'fresh')).toEqual({ status: 'completed', value: 'fresh' });
  });

  it('supports deactivate/activate gating and updates kind via setKind while current', async () => {
    const machine = createAsyncActionMachine<'preparing' | 'presenting'>({
      initiallyActive: false,
      defaultKind: 'preparing',
    });

    expect(machine.isActive()).toBe(false);
    expect(await machine.run(async () => 'nope')).toEqual({ status: 'ignored' });

    machine.activate();
    expect(machine.isActive()).toBe(true);

    const deferred = createDeferred<string>();
    const runPromise = machine.run(async ({ setKind, isCurrent }) => {
      expect(machine.getState()).toEqual({ status: 'running', kind: 'preparing', runId: 1 });
      setKind('presenting');
      expect(machine.getState()).toEqual({ status: 'running', kind: 'presenting', runId: 1 });
      const value = await deferred.promise;
      expect(isCurrent()).toBe(false);
      setKind('preparing');
      return value;
    });

    machine.deactivate();
    expect(machine.isActive()).toBe(false);
    expect(machine.getState()).toEqual({ status: 'idle' });

    deferred.resolve('late');
    expect(await runPromise).toEqual({ status: 'cancelled' });
    expect(machine.getState()).toEqual({ status: 'idle' });
    expect(await machine.run(async () => 'after-deactivate')).toEqual({ status: 'ignored' });
  });
});
