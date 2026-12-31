import type { PluginAuthorizationState } from '@/shared/contracts/plugins';
import type { PluginConnectionStatus, PluginConnection } from '@/shared/data/types/plugin';

import type { PluginCredential, PluginGrant } from './pluginCredential';

/** Method-scoped access to resolved grants and reusable application secrets. */
export interface PluginAuthorizationStore {
  notifyChanged(): void;
  getCurrentAuthorizationId(): Promise<string | undefined>;
  readApplication(): Promise<PluginCredential | undefined>;
  writeApplication(application: PluginCredential | undefined): Promise<void>;
  getGrant(authorizationId?: string): Promise<PluginGrant | undefined>;
  updateCredential(
    authorizationId: string,
    credential: PluginCredential,
    signal: AbortSignal,
  ): Promise<boolean>;
  commit(
    credential: PluginCredential,
    accountLabel: string,
    signal: AbortSignal,
    expected?: { authorizationId: string | undefined },
  ): Promise<PluginConnection>;
}

/**
 * One method owns attempts and shared renewal. The observer drives declared capabilities.
 * Callers own their waits; grant replacement and host lifetime own renewal cancellation.
 */
export interface PluginAuthorizationRuntime {
  readonly attemptSignal: AbortSignal;
  getState(): Promise<PluginAuthorizationState>;
  begin(owner?: AbortSignal): Promise<PluginAuthorizationState>;
  poll?(attemptId: string): Promise<PluginAuthorizationState>;
  receiveCallback?(attemptId: string, url: string): Promise<PluginAuthorizationState>;
  confirm?(attemptId: string): Promise<PluginAuthorizationState>;
  describeConnection?(authorizationId: string): Promise<PluginConnectionStatus>;
  rejectCredential?(authorizationId: string, credential: PluginCredential): Promise<void>;
  /** Provider-owned, backend-only challenge. It must never enter tool output or durable metadata. */
  requestAuthorization?(authorizationId: string, challenge: PluginCredential): Promise<void>;
  prepareRevocation?(
    authorizationId: string,
  ): Promise<{ managementUrl: string; revoke(signal: AbortSignal): Promise<void> }>;
  useApplication?(fields: Record<string, string>): Promise<PluginAuthorizationState>;
  resetApplication?(): Promise<PluginAuthorizationState>;
  prepare(
    attemptId: string,
    signal: AbortSignal,
  ): Promise<{
    credential: PluginCredential;
    accountLabel: string;
    signal: AbortSignal;
  }>;
  commit(attemptId: string, accountLabel: string, signal: AbortSignal): Promise<PluginConnection>;
  resolveCredential(authorizationId: string, signal?: AbortSignal): Promise<PluginCredential>;
  cancel(callbackAttemptId?: string): Promise<PluginAuthorizationState>;
  interrupt(): void;
  invalidateGrant(): void;
  stop(): Promise<void>;
}

/** Attempts and grant renewal can be interrupted independently. */
export function createPluginAuthorizationLifetime() {
  const lifetime = new AbortController();
  let attempt = new AbortController();
  let releaseOwner: (() => void) | undefined;
  let renewal = new AbortController();

  function nextGeneration() {
    const controller = new AbortController();
    if (lifetime.signal.aborted) controller.abort(lifetime.signal.reason);
    return controller;
  }

  return {
    signal: lifetime.signal,
    get attemptSignal() {
      return attempt.signal;
    },
    get renewalSignal() {
      return renewal.signal;
    },
    // Only a newly started attempt belongs to its caller. Observers may attach and detach freely.
    bindAttempt(owner: AbortSignal | undefined, cancel: () => Promise<unknown>) {
      owner?.throwIfAborted();
      releaseOwner?.();
      releaseOwner = undefined;
      if (!owner) return;
      const abort = () => {
        void cancel().catch(() => {});
      };
      owner.addEventListener('abort', abort, { once: true });
      releaseOwner = () => owner.removeEventListener('abort', abort);
    },
    interruptAttempt() {
      releaseOwner?.();
      releaseOwner = undefined;
      attempt.abort();
      attempt = nextGeneration();
    },
    interruptRenewal() {
      renewal.abort();
      renewal = nextGeneration();
    },
    stop(order: 'lifetime-first' | 'lifetime-last' = 'lifetime-last') {
      releaseOwner?.();
      releaseOwner = undefined;
      if (order === 'lifetime-first') lifetime.abort();
      attempt.abort();
      renewal.abort();
      if (order === 'lifetime-last') lifetime.abort();
    },
  };
}

export function isPluginAuthorizationAbort(error: unknown): boolean {
  // Native abort reasons can come from another realm.
  return (
    typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError'
  );
}

export function createPluginAuthorizationQueue(signal: AbortSignal, cancelled: () => Error) {
  let tail: Promise<unknown> = Promise.resolve();

  function run<T>(operation: () => Promise<T>): Promise<T> {
    const result = tail
      .catch(() => {})
      .then(async () => {
        if (signal.aborted) throw cancelled();
        try {
          return await operation();
        } catch (error) {
          if (signal.aborted || isPluginAuthorizationAbort(error)) throw cancelled();
          throw error;
        }
      });
    tail = result;
    return result;
  }

  return { run, drain: () => tail.catch(() => {}) };
}
