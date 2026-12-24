import { useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import { observeAppLifecycle } from '@/frontend/utils/appLifecycle';
import {
  type AsyncActionContext,
  type AsyncActionMachine,
  type AsyncActionMode,
  type AsyncActionOutcome,
  type AsyncActionState,
  createAsyncActionMachine,
} from '@/frontend/utils/asyncAction';

export type { AsyncActionContext, AsyncActionMode, AsyncActionOutcome, AsyncActionState };

export type UseAsyncActionOptions<TKind extends string = 'default'> = {
  mode?: AsyncActionMode;
  /** Defaults to `true`. Set `false` for focus-scoped owners driven by `useFocusEffect`. */
  autoActivate?: boolean;
  defaultKind?: TKind;
  /** Cancels any running action when changed (`Object.is`) without deactivating the owner. */
  resetKey?: unknown;
  /** Cancels the running action when `AppState` leaves `'active'`. */
  cancelOnBackground?: boolean | ((kind: TKind) => boolean);
};

export interface AsyncAction<
  TKind extends string = 'default',
  TRequireKind extends boolean = 'default' extends TKind ? false : true,
> {
  state: AsyncActionState<TKind>;
  isRunning: boolean;
  kind: TKind | null;
  run: AsyncActionMachine<TKind, TRequireKind>['run'];
  cancel: AsyncActionMachine<TKind, TRequireKind>['cancel'];
  abort: AsyncActionMachine<TKind, TRequireKind>['abort'];
  activate: AsyncActionMachine<TKind, TRequireKind>['activate'];
  deactivate: AsyncActionMachine<TKind, TRequireKind>['deactivate'];
  getState: AsyncActionMachine<TKind, TRequireKind>['getState'];
  isActive: AsyncActionMachine<TKind, TRequireKind>['isActive'];
}

/**
 * React adapter over `createAsyncActionMachine`: owns mount/unmount deactivation,
 * optional reset-key cancellation, and optional AppState background cancellation.
 */
export function useAsyncAction<TKind extends string = 'default'>(
  options: UseAsyncActionOptions<TKind> & { defaultKind: TKind },
): AsyncAction<TKind, false>;
export function useAsyncAction<TKind extends string = 'default'>(
  options?: UseAsyncActionOptions<TKind>,
): AsyncAction<TKind>;
export function useAsyncAction<TKind extends string = 'default'>(
  options?: UseAsyncActionOptions<TKind>,
) {
  const autoActivate = options?.autoActivate ?? true;
  const resetKey = options?.resetKey;
  const hasBackgroundCancel = Boolean(options?.cancelOnBackground);

  const [machine] = useState(() => {
    const machineOptions = { mode: options?.mode, initiallyActive: autoActivate };
    const defaultKind = options?.defaultKind;
    return defaultKind !== undefined
      ? createAsyncActionMachine<TKind>({ ...machineOptions, defaultKind })
      : createAsyncActionMachine<TKind>(machineOptions);
  });

  const state = useSyncExternalStore(machine.subscribe, machine.getState, machine.getState);

  useEffect(() => {
    if (autoActivate) machine.activate();
    return () => {
      machine.deactivate();
    };
  }, [autoActivate, machine]);

  const previousResetKeyRef = useRef(resetKey);
  useEffect(() => {
    if (Object.is(previousResetKeyRef.current, resetKey)) return;
    previousResetKeyRef.current = resetKey;
    machine.cancel();
  }, [machine, resetKey]);

  const shouldCancelOnBackground = useEffectEvent((kind: TKind) => {
    const rule = options?.cancelOnBackground;
    return typeof rule === 'function' ? rule(kind) : Boolean(rule);
  });

  useEffect(() => {
    if (!hasBackgroundCancel) return;
    const subscription = observeAppLifecycle({
      onChange: (nextState) => {
        if (nextState === 'active') return;
        const current = machine.getState();
        if (current.status === 'running' && shouldCancelOnBackground(current.kind)) {
          machine.cancel();
        }
      },
    });
    return () => {
      subscription.remove();
    };
  }, [hasBackgroundCancel, machine]);

  return useMemo(
    () => ({
      state,
      isRunning: state.status === 'running',
      kind: state.status === 'running' ? state.kind : null,
      run: machine.run,
      cancel: machine.cancel,
      abort: machine.abort,
      activate: machine.activate,
      deactivate: machine.deactivate,
      getState: machine.getState,
      isActive: machine.isActive,
    }),
    [machine, state],
  );
}
