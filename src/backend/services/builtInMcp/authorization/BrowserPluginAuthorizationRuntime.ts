import { randomUUID } from 'expo-crypto';

import { raceAbort } from '@/backend/utils/raceAbort';
import {
  PluginError,
  type PluginAuthorizationState,
  type PluginErrorReason,
} from '@/shared/contracts/plugins';
import type { PluginConnectionStatus } from '@/shared/data/types/plugin';

import { withoutPluginDiagnostics, type RecordPluginOperation } from '../pluginDiagnostics';
import {
  createPluginAuthorizationLifetime,
  createPluginAuthorizationQueue,
  type PluginAuthorizationRuntime,
  type PluginAuthorizationStore,
} from './pluginAuthorization';
import type { PluginCredential } from './pluginCredential';

type BrowserTokens = {
  accessToken: string;
  expiresAt?: number;
  refreshToken?: string;
  refreshExpiresAt?: number;
};

type BrowserCredential<TApplication, TTokens, TAccount> = {
  version: 1;
  application: TApplication;
  tokens: TTokens;
  account: TAccount;
  rejected?: boolean;
};

type BrowserAuthorizationAdapter<TApplication, TTokens extends BrowserTokens, TAccount> = {
  name: string;
  getApplication(
    store: PluginAuthorizationStore,
    signal: AbortSignal,
  ): TApplication | Promise<TApplication>;
  oauth: {
    challenge(application: TApplication): Promise<{
      state: string;
      verifier: string;
      authorizationUrl: string;
    }>;
    exchangeCode(
      application: TApplication,
      code: string,
      verifier: string,
      signal: AbortSignal,
    ): Promise<TTokens>;
    getAccount(accessToken: string, signal: AbortSignal): Promise<TAccount>;
    refresh(application: TApplication, tokens: TTokens, signal: AbortSignal): Promise<TTokens>;
  };
  parseCredential(
    value: unknown,
  ):
    | { success: true; data: BrowserCredential<TApplication, TTokens, TAccount> }
    | { success: false };
  accountLabel(account: TAccount): string;
  managementUrl(application: TApplication): string;
};

type Pending<TApplication, TCredential> =
  | {
      status: 'callback';
      id: string;
      application: TApplication;
      previousId?: string;
      state: string;
      verifier: string;
      authorizationUrl: string;
      expiresAt: number;
    }
  | {
      status: 'review' | 'ready';
      id: string;
      previousId?: string;
      credential: TCredential;
      requiresDisconnect: boolean;
    }
  | { status: 'expired' | 'denied'; id: string };

const asCredential = (value: object): PluginCredential => JSON.parse(JSON.stringify(value));

/** Owns one in-memory authorization attempt and grant-scoped shared renewal. */
export class BrowserPluginAuthorizationRuntime<
  TApplication extends { redirectUrl: string },
  TTokens extends BrowserTokens,
  TAccount extends { id: string },
> implements PluginAuthorizationRuntime {
  private readonly lifecycle = createPluginAuthorizationLifetime();
  private pending?: Pending<TApplication, BrowserCredential<TApplication, TTokens, TAccount>>;
  private readonly resolutions = new Map<string, Promise<PluginCredential>>();
  private readonly failures = new Map<string, PluginErrorReason>();

  constructor(
    protected readonly store: PluginAuthorizationStore,
    private readonly adapter: BrowserAuthorizationAdapter<TApplication, TTokens, TAccount>,
    private readonly diagnostics: RecordPluginOperation = withoutPluginDiagnostics,
  ) {}

  private readonly cancelled = () =>
    new PluginError('cancelled', `${this.adapter.name} authorization cancelled.`);

  private readonly authorizationQueue = createPluginAuthorizationQueue(
    this.lifecycle.signal,
    this.cancelled,
  );

  private project(): PluginAuthorizationState {
    let pending = this.pending;
    if (pending?.status === 'callback' && Date.now() >= pending.expiresAt)
      this.pending = pending = { status: 'expired', id: pending.id };
    if (!pending) return { status: 'idle' };
    if (pending.status === 'callback')
      return {
        status: 'callback',
        attemptId: pending.id,
        stage: 'user',
        authorizationUrl: pending.authorizationUrl,
        redirectUrl: pending.application.redirectUrl,
        expiresAt: pending.expiresAt,
      };
    if (pending.status === 'review')
      return {
        status: 'review',
        attemptId: pending.id,
        accountLabel: this.adapter.accountLabel(pending.credential.account),
        requiresDisconnect: pending.requiresDisconnect,
      };
    return { status: pending.status, attemptId: pending.id };
  }

  getState() {
    return this.authorizationQueue.run(async () => this.project());
  }
  get attemptSignal() {
    return this.lifecycle.attemptSignal;
  }

  begin(owner?: AbortSignal) {
    const signal = this.attemptSignal;
    return this.authorizationQueue.run(async () => {
      signal.throwIfAborted();
      this.project();
      if (this.pending && ['callback', 'review', 'ready'].includes(this.pending.status))
        return this.project();
      this.lifecycle.bindAttempt(owner, () => this.cancel());
      const registration = this.adapter.getApplication(this.store, signal);
      const application = registration instanceof Promise ? await registration : registration;
      const previousId = await this.store.getCurrentAuthorizationId();
      const challenge = await this.adapter.oauth.challenge(application);
      signal.throwIfAborted();
      this.pending = {
        status: 'callback',
        id: randomUUID(),
        application,
        previousId,
        ...challenge,
        expiresAt: Date.now() + 10 * 60_000,
      };
      return this.project();
    });
  }

  private async requiresDisconnect(previousId: string | undefined, accountId: string) {
    const currentId = await this.store.getCurrentAuthorizationId();
    if (currentId !== previousId) return true;
    if (!currentId) return false;
    try {
      const current = await this.store.getGrant(currentId);
      const parsed = this.adapter.parseCredential(current?.credential);
      return !parsed.success || parsed.data.account.id !== accountId;
    } catch (error) {
      if (error instanceof PluginError && error.reason === 'authorization') return true;
      throw error;
    }
  }

  receiveCallback(attemptId: string, rawUrl: string) {
    const signal = this.attemptSignal;
    return this.authorizationQueue.run(async () => {
      signal.throwIfAborted();
      this.project();
      const pending = this.pending;
      if (!pending || pending.id !== attemptId) throw this.cancelled();
      // Only the first valid callback consumes a code. Duplicate delivery returns the current state.
      if (pending.status !== 'callback') return this.project();
      const callback = parsePluginOauthCallback(
        rawUrl,
        pending.application.redirectUrl,
        pending.state,
      );
      if ('error' in callback) {
        this.pending = { status: 'denied', id: pending.id };
        if (callback.error !== 'access_denied') {
          this.pending = undefined;
          throw new PluginError(
            'request',
            `${this.adapter.name} could not complete authorization.`,
          );
        }
        return this.project();
      }
      // Drop the verifier before exchange: failed/ambiguous exchanges require a new attempt.
      this.pending = undefined;
      const tokens = await this.adapter.oauth.exchangeCode(
        pending.application,
        callback.code,
        pending.verifier,
        signal,
      );
      const account = await this.adapter.oauth.getAccount(tokens.accessToken, signal);
      const requiresDisconnect = await this.requiresDisconnect(pending.previousId, account.id);
      signal.throwIfAborted();
      this.pending = {
        status: 'review',
        id: pending.id,
        previousId: pending.previousId,
        requiresDisconnect,
        credential: {
          version: 1,
          application: pending.application,
          tokens,
          account,
        },
      };
      return this.project();
    });
  }

  private requireReview(id: string) {
    if (
      this.pending?.id === id &&
      (this.pending.status === 'review' || this.pending.status === 'ready')
    )
      return this.pending;
    throw new PluginError(
      'authorization',
      `${this.adapter.name} authorization is no longer available.`,
    );
  }

  private async refreshed(
    credential: BrowserCredential<TApplication, TTokens, TAccount>,
    signal: AbortSignal,
  ): Promise<BrowserCredential<TApplication, TTokens, TAccount>> {
    if (credential.rejected)
      throw new PluginError('authorization', `${this.adapter.name} rejected this authorization.`);
    if (
      credential.tokens.expiresAt === undefined ||
      credential.tokens.expiresAt > Date.now() + 60_000
    )
      return credential;
    if (
      !credential.tokens.refreshToken ||
      (credential.tokens.refreshExpiresAt !== undefined &&
        credential.tokens.refreshExpiresAt <= Date.now())
    )
      throw new PluginError('authorization', `${this.adapter.name} authorization expired.`);
    const tokens = await this.diagnostics('refresh', () =>
      this.adapter.oauth.refresh(credential.application, credential.tokens, signal),
    );
    signal.throwIfAborted();
    return { ...credential, tokens };
  }

  confirm(attemptId: string) {
    const signal = this.attemptSignal;
    return this.authorizationQueue.run(async () => {
      signal.throwIfAborted();
      const pending = this.requireReview(attemptId);
      try {
        pending.credential = await this.refreshed(pending.credential, signal);
        pending.requiresDisconnect = await this.requiresDisconnect(
          pending.previousId,
          pending.credential.account.id,
        );
        signal.throwIfAborted();
        pending.status = pending.requiresDisconnect ? 'review' : 'ready';
        return this.project();
      } catch (error) {
        // Never retry an uncertain rotation of uncommitted credentials.
        this.pending = undefined;
        throw error;
      }
    });
  }

  prepare(attemptId: string, signal: AbortSignal) {
    return this.authorizationQueue.run(async () => {
      signal.throwIfAborted();
      const pending = this.requireReview(attemptId);
      if (
        pending.status !== 'ready' ||
        (await this.requiresDisconnect(pending.previousId, pending.credential.account.id))
      )
        throw new PluginError(
          'requires-disconnect',
          `Disconnect before changing the ${this.adapter.name} account.`,
        );
      try {
        pending.credential = await this.refreshed(pending.credential, signal);
      } catch (error) {
        this.pending = undefined;
        throw error;
      }
      return {
        credential: asCredential(pending.credential),
        accountLabel: this.adapter.accountLabel(pending.credential.account),
        signal,
      };
    });
  }

  commit(attemptId: string, accountLabel: string, signal: AbortSignal) {
    return this.authorizationQueue.run(async () => {
      signal.throwIfAborted();
      const pending = this.requireReview(attemptId);
      if (pending.status !== 'ready')
        throw new PluginError(
          'authorization',
          `Confirm the ${this.adapter.name} connection first.`,
        );
      this.pending = undefined;
      return this.store.commit(asCredential(pending.credential), accountLabel, signal, {
        authorizationId: pending.previousId,
      });
    });
  }

  resolveCredential(id: string, callerSignal?: AbortSignal): Promise<PluginCredential> {
    if (callerSignal?.aborted) return Promise.reject(this.cancelled());
    let operation = this.resolutions.get(id);
    if (!operation) {
      const signal = this.lifecycle.renewalSignal;
      operation = this.authorizationQueue.run(async () => {
        signal.throwIfAborted();
        const failure = this.failures.get(id);
        if (failure)
          throw new PluginError(
            failure,
            `${this.adapter.name} authorization requires reconnecting.`,
          );
        const grant = await this.store.getGrant(id).catch((error: unknown) => {
          this.store.notifyChanged();
          throw error;
        });
        const parsed = this.adapter.parseCredential(grant?.credential);
        if (!parsed.success) {
          this.store.notifyChanged();
          throw new PluginError('authorization', `${this.adapter.name} credentials are missing.`);
        }
        const previous = parsed.data;
        try {
          const credential = await this.refreshed(previous, signal);
          if (
            credential !== previous &&
            !(await this.store.updateCredential(id, asCredential(credential), signal))
          )
            throw this.cancelled();
          signal.throwIfAborted();
          return asCredential(credential);
        } catch (error) {
          if (signal.aborted) throw this.cancelled();
          const reason = error instanceof PluginError ? error.reason : 'storage';
          this.failures.set(id, reason);
          if (reason === 'authorization')
            await this.store
              .updateCredential(id, asCredential({ ...previous, rejected: true }), signal)
              .catch(() => {});
          this.store.notifyChanged();
          throw new PluginError(
            reason,
            `${this.adapter.name} authorization requires reconnecting.`,
          );
        }
      });
      this.resolutions.set(id, operation);
      const current = operation;
      void operation
        .finally(() => {
          if (this.resolutions.get(id) === current) this.resolutions.delete(id);
        })
        .catch(() => {});
    }
    return callerSignal ? raceAbort(operation, callerSignal, this.cancelled) : operation;
  }

  async describeConnection(id: string): Promise<PluginConnectionStatus> {
    // Reading the plugin list projects local state without renewing a token.
    const grant = await this.store.getGrant(id);
    const parsed = this.adapter.parseCredential(grant?.credential);
    if (!parsed.success) return { status: 'needs-reauthorization', reason: 'authorization' };
    const credential = parsed.data;
    const reason =
      this.failures.get(id) ??
      (credential.rejected ||
      (credential.tokens.expiresAt !== undefined &&
        credential.tokens.expiresAt <= Date.now() &&
        (!credential.tokens.refreshToken ||
          (credential.tokens.refreshExpiresAt !== undefined &&
            credential.tokens.refreshExpiresAt <= Date.now())))
        ? 'authorization'
        : undefined);
    return {
      status:
        reason === 'authorization' ? 'needs-reauthorization' : reason ? 'unavailable' : 'connected',
      reason,
      managementUrl: this.adapter.managementUrl(credential.application),
    };
  }

  async rejectCredential(id: string, rejected: PluginCredential) {
    const signal = this.lifecycle.renewalSignal;
    await this.authorizationQueue.run(async () => {
      signal.throwIfAborted();
      const current = this.adapter.parseCredential((await this.store.getGrant(id))?.credential);
      const sent = this.adapter.parseCredential(rejected);
      if (
        !current.success ||
        !sent.success ||
        current.data.tokens.accessToken !== sent.data.tokens.accessToken
      )
        return;
      this.failures.set(id, 'authorization');
      try {
        await this.store.updateCredential(
          id,
          asCredential({ ...current.data, rejected: true }),
          signal,
        );
      } finally {
        this.store.notifyChanged();
      }
    });
  }

  cancel(callbackAttemptId?: string) {
    if (callbackAttemptId)
      return this.authorizationQueue.run(async () => {
        if (this.pending?.status === 'callback' && this.pending.id === callbackAttemptId)
          this.pending = undefined;
        return this.project();
      });
    this.interrupt();
    return this.authorizationQueue.run(async () => {
      this.pending = undefined;
      return this.project();
    });
  }
  interrupt() {
    this.lifecycle.interruptAttempt();
  }
  invalidateGrant() {
    this.lifecycle.interruptRenewal();
    this.resolutions.clear();
    this.failures.clear();
    this.store.notifyChanged();
  }
  async stop() {
    this.lifecycle.stop();
    await this.authorizationQueue.drain();
    this.pending = undefined;
    this.resolutions.clear();
    this.failures.clear();
  }
}

function parsePluginOauthCallback(
  rawUrl: string,
  redirectUrl: string,
  state: string,
): { code: string } | { error: string } {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw invalidCallback();
  }
  const redirect = new URL(redirectUrl);
  if (
    rawUrl.length > 16_384 ||
    url.protocol !== redirect.protocol ||
    url.host !== redirect.host ||
    url.pathname !== redirect.pathname ||
    url.username ||
    url.password ||
    url.hash ||
    url.searchParams.getAll('state').length !== 1 ||
    url.searchParams.get('state') !== state
  )
    throw invalidCallback();

  const error = url.searchParams.get('error');
  if (error !== null) {
    if (url.searchParams.getAll('error').length !== 1 || url.searchParams.has('code'))
      throw invalidCallback();
    return { error };
  }

  const code = url.searchParams.get('code');
  if (url.searchParams.getAll('code').length !== 1 || !code || !/^\S{1,4096}$/.test(code))
    throw invalidCallback();
  return { code };
}

function invalidCallback(): PluginError {
  return new PluginError('request', 'Invalid authorization callback.');
}
