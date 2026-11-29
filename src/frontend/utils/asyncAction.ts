export type AsyncActionMode = 'drop' | 'replace';

export type AsyncActionState<TKind extends string = 'default'> =
  | Readonly<{ status: 'idle' }>
  | Readonly<{ status: 'running'; kind: TKind; runId: number }>;

export type AsyncActionOutcome<TValue> =
  | Readonly<{ status: 'completed'; value: TValue }>
  | Readonly<{ status: 'failed'; error: unknown }>
  | Readonly<{ status: 'cancelled' }>
  | Readonly<{ status: 'ignored' }>;

export type AsyncActionContext<TKind extends string = 'default'> = Readonly<{
  signal: AbortSignal;
  runId: number;
  isCurrent: () => boolean;
  setKind: (kind: TKind) => void;
}>;

export type CreateAsyncActionMachineOptions<TKind extends string = 'default'> = {
  mode?: AsyncActionMode;
  initiallyActive?: boolean;
  defaultKind?: TKind;
};

type AsyncActionRunArgs<
  TKind extends string,
  TRequireKind extends boolean,
> = TRequireKind extends true ? [options: { kind: TKind }] : [options?: { kind?: TKind }];

export interface AsyncActionMachine<
  TKind extends string = 'default',
  TRequireKind extends boolean = 'default' extends TKind ? false : true,
> {
  getState: () => AsyncActionState<TKind>;
  isActive: () => boolean;
  subscribe: (listener: () => void) => () => void;
  run: <TValue>(
    operation: (context: AsyncActionContext<TKind>) => Promise<TValue> | TValue,
    ...args: AsyncActionRunArgs<TKind, TRequireKind>
  ) => Promise<AsyncActionOutcome<TValue>>;
  cancel: () => void;
  abort: (options?: { discard?: boolean }) => void;
  activate: () => void;
  deactivate: (options?: { release?: 'immediate' | 'settled' }) => void;
}

const IDLE_STATE: AsyncActionState<never> = Object.freeze({ status: 'idle' });

/**
 * Pure explicit state machine for single-flight (`drop`) or latest-wins (`replace`)
 * abortable async operations with monotonic run tokens and synchronous abort ordering.
 */
export function createAsyncActionMachine<TKind extends string = 'default'>(
  options: CreateAsyncActionMachineOptions<TKind> & { defaultKind: TKind },
): AsyncActionMachine<TKind, false>;
export function createAsyncActionMachine<TKind extends string = 'default'>(
  options?: CreateAsyncActionMachineOptions<TKind>,
): AsyncActionMachine<TKind>;
export function createAsyncActionMachine<TKind extends string = 'default'>(
  options?: CreateAsyncActionMachineOptions<TKind>,
): AsyncActionMachine<TKind, false> {
  const mode: AsyncActionMode = options?.mode ?? 'drop';
  const defaultKind = options?.defaultKind;
  let active = options?.initiallyActive ?? true;
  let nextRunId = 0;
  let activeRun: {
    readonly runId: number;
    kind: TKind;
    readonly controller: AbortController;
    discarded: boolean;
  } | null = null;
  let state: AsyncActionState<TKind> = IDLE_STATE;
  const listeners = new Set<() => void>();

  const setState = (next: AsyncActionState<TKind>) => {
    if (Object.is(state, next)) return;
    state = next;
    for (const listener of [...listeners]) {
      listener();
    }
  };

  const getState = () => state;
  const isActive = () => active;

  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const cancel = () => {
    const previous = activeRun;
    if (!previous) return;
    // Clear ownership and publish idle before aborting so synchronous abort listeners
    // observe the settled machine state and cannot corrupt a subsequent run.
    previous.discarded = true;
    activeRun = null;
    setState(IDLE_STATE);
    previous.controller.abort();
  };

  const abort = (abortOptions?: { discard?: boolean }) => {
    const previous = activeRun;
    if (!previous) return;
    if (abortOptions?.discard) previous.discarded = true;
    previous.controller.abort();
  };

  const activate = () => {
    active = true;
  };

  const deactivate = (deactivateOptions?: { release?: 'immediate' | 'settled' }) => {
    active = false;
    if (deactivateOptions?.release === 'settled') {
      abort({ discard: true });
    } else {
      cancel();
    }
  };

  const run = async <TValue>(
    operation: (context: AsyncActionContext<TKind>) => Promise<TValue> | TValue,
    ...args: AsyncActionRunArgs<TKind, false>
  ): Promise<AsyncActionOutcome<TValue>> => {
    if (!active) return { status: 'ignored' };
    const previous = activeRun;
    if (previous && mode === 'drop') return { status: 'ignored' };

    const [runOptions] = args;
    const runId = ++nextRunId;
    const kind = runOptions?.kind ?? defaultKind ?? ('default' as TKind);
    const controller = new AbortController();
    const runEntry = { runId, kind, controller, discarded: false };

    activeRun = runEntry;
    setState(Object.freeze({ status: 'running', kind, runId }));

    if (previous) {
      previous.controller.abort();
    }

    const isCurrent = () =>
      active && activeRun === runEntry && !runEntry.discarded && !controller.signal.aborted;

    const context: AsyncActionContext<TKind> = {
      signal: controller.signal,
      runId,
      isCurrent,
      setKind(nextKind) {
        if (!isCurrent() || runEntry.kind === nextKind) return;
        runEntry.kind = nextKind;
        setState(Object.freeze({ status: 'running', kind: nextKind, runId }));
      },
    };

    if (!isCurrent()) {
      if (activeRun === runEntry) {
        activeRun = null;
        setState(IDLE_STATE);
      }
      return { status: 'cancelled' };
    }

    try {
      const value = await operation(context);
      if (activeRun !== runEntry) {
        return { status: 'cancelled' };
      }
      activeRun = null;
      setState(IDLE_STATE);
      if (!active || runEntry.discarded) {
        return { status: 'cancelled' };
      }
      return { status: 'completed', value };
    } catch (error) {
      if (activeRun !== runEntry) {
        return { status: 'cancelled' };
      }
      activeRun = null;
      setState(IDLE_STATE);
      if (!active || runEntry.discarded || controller.signal.aborted) {
        return { status: 'cancelled' };
      }
      return { status: 'failed', error };
    }
  };

  return {
    getState,
    isActive,
    subscribe,
    run,
    cancel,
    abort,
    activate,
    deactivate,
  };
}
