import {
  configureOAuthPlatform,
  githubCopilotOAuth,
  kimiCodingOAuth,
  ModelsError,
  openaiCodexOAuth,
  openRouterOAuth,
  resolveProviderAuth,
  xaiOAuth,
  type CredentialStore,
  type OAuthAuth,
} from '@earendil-works/pi-ai/native-oauth';

import type { ProviderAccountService } from '@/backend/data/services/providerAccount';
import { isHttpError } from '@/backend/services/http';
import type { ProviderAccountAdapter } from '@/backend/services/providers/account/providerAccountAdapter';
import { createProviderAccountFetch } from '@/backend/services/providers/account/providerAccountFetch';
import { providerAccountStorage } from '@/backend/services/providers/account/providerAccountStorage';
import { providerAccountError } from '@/backend/services/providers/account/providerOauth';
import { createPkceChallenge } from '@/backend/utils/oauth';
import {
  ProviderAccountError,
  readProviderAccountErrorDiagnostic,
  type ProviderAccountIdentity,
  type ProviderAccountStatus,
  type ProviderSignInInteraction,
} from '@/shared/contracts/providerAccounts';
import { getPiOAuthProviderId, type PiOAuthProviderId } from '@/shared/data/providerOAuth';

let flows: Record<PiOAuthProviderId, OAuthAuth> | undefined;

function getFlows() {
  if (!flows) {
    configureOAuthPlatform({
      fetch: createProviderAccountFetch(),
      generatePKCE: createPkceChallenge,
    });
    flows = {
      'github-copilot': githubCopilotOAuth,
      'kimi-coding': kimiCodingOAuth,
      xai: xaiOAuth,
      'openai-codex': openaiCodexOAuth,
      openrouter: openRouterOAuth,
    };
  }
  return flows;
}

const SIGNED_OUT: ProviderAccountStatus = {
  signedIn: false,
  balance: null,
  displayName: null,
  email: null,
  updatedAt: null,
};
type AccountProvider = Awaited<ReturnType<ProviderAccountService['get']>>;

/** Owned by ProviderAccountRuntime. Credentials and locks belong to concrete app provider instances. */
export class PiProviderAccountAdapter implements ProviderAccountAdapter {
  private readonly tails = new Map<string, Promise<unknown>>();
  private readonly operations = new Map<string, Set<AbortController>>();
  private readonly work = new Set<Promise<unknown>>();
  private stopped = false;

  private providers: Pick<ProviderAccountService, 'get'> | undefined;

  configure(providers: Pick<ProviderAccountService, 'get'>) {
    this.providers = providers;
  }

  getCapabilities(provider: ProviderAccountIdentity) {
    const id = getPiOAuthProviderId(provider);
    return id
      ? {
          signIn: true,
          apiKeys: false,
          balance: false,
          flow: 'interactive' as const,
          ...(id === 'github-copilot' ? { enterpriseDomain: true } : {}),
        }
      : undefined;
  }

  async getStatus(providerId: string): Promise<ProviderAccountStatus> {
    return this.lock(providerId, async () => {
      const provider = await this.providers!.get(providerId);
      const id = getPiOAuthProviderId(provider);
      const account = id ? await this.read(provider, id) : null;
      return account
        ? { ...SIGNED_OUT, signedIn: true, updatedAt: account.updatedAt }
        : { ...SIGNED_OUT };
    });
  }

  async signIn(providerId: string, interaction: ProviderSignInInteraction) {
    // A replacement attempt cancels the old one before either can persist credentials.
    this.abort(providerId);
    await this.operation(providerId, interaction.signal, async (signal) => {
      const provider = await this.providers!.get(providerId);
      const id = getPiOAuthProviderId(provider);
      if (!id) throw new ProviderAccountError('unsupported');
      const attempt = getFlows()[id].login({
        signal,
        prompt: async (prompt) => {
          if (id === 'openai-codex' && prompt.type === 'select') return 'device_code';
          if (id === 'github-copilot' && prompt.type === 'text') {
            return interaction.prompt({ type: 'enterprise-domain', signal });
          }
          if (id === 'openrouter' && prompt.type === 'manual_code') {
            return interaction.prompt({
              type: 'authorization-code',
              signal: prompt.signal ? AbortSignal.any([signal, prompt.signal]) : signal,
            });
          }
          throw new ProviderAccountError('unsupported');
        },
        notify: (event) => {
          if (signal.aborted) return;
          if (event.type === 'device_code') {
            requireBrowserUrl(event.verificationUri);
            interaction.notify({
              type: 'device-code',
              code: event.userCode,
              url: event.verificationUri,
            });
          } else if (event.type === 'auth_url') {
            requireBrowserUrl(event.url);
            interaction.notify({ type: 'browser', url: event.url });
          } else if (event.type === 'progress') {
            interaction.notify({ type: 'progress' });
          }
        },
      });
      const credential = await attempt.catch((error: unknown) => {
        const failure = piProviderAccountError(error);
        // A rejected new attempt does not establish that the previous session expired.
        throw failure.reason === 'authorization'
          ? new ProviderAccountError('request', {
              detail: 'sign_in_rejected',
              statusCode: readProviderAccountErrorDiagnostic(failure)?.statusCode,
            })
          : failure;
      });
      signal.throwIfAborted();
      await this.credentials(provider, id, 'login').modify(id, async () => credential, { signal });
    });
  }

  async resolveAuth(provider: ProviderAccountIdentity, signal?: AbortSignal) {
    const id = getPiOAuthProviderId(provider);
    if (!id) return undefined;
    return this.operation(provider.id, signal, async (operationSignal) => {
      const identity = await this.providers!.get(provider.id);
      if (getPiOAuthProviderId(identity) !== id)
        throw new ProviderAccountError('configuration', { detail: 'provider_mismatch' });
      const store = this.credentials(identity, id, 'refresh');
      const result = await resolveProviderAuth(
        { id, auth: { oauth: getFlows()[id] } },
        store,
        { env: async () => undefined, fileExists: async () => false },
        { signal: operationSignal },
      );
      if (!result) return undefined;
      const credential = await store.read(id, { signal: operationSignal });
      return {
        id,
        auth: result.auth,
        availableModelIds:
          credential?.type === 'oauth' && Array.isArray(credential.availableModelIds)
            ? credential.availableModelIds.filter(
                (value): value is string => typeof value === 'string',
              )
            : undefined,
      };
    });
  }

  async refresh(providerId: string) {
    const provider = await this.providers!.get(providerId);
    await this.resolveAuth(provider);
    return this.getStatus(providerId);
  }

  async logout(providerId: string) {
    this.abort(providerId);
    await this.lock(providerId, () => providerAccountStorage.writePiAccount(providerId, null));
  }

  async stop() {
    this.stopped = true;
    for (const id of this.operations.keys()) this.abort(id);
    await Promise.allSettled(this.work);
    await Promise.allSettled(this.tails.values());
  }

  private credentials(
    provider: AccountProvider,
    id: PiOAuthProviderId,
    operation: 'login' | 'refresh',
  ): CredentialStore {
    return {
      read: (_, options) =>
        this.lock(provider.id, async () => {
          options?.signal?.throwIfAborted();
          return (await this.read(provider, id))?.credential;
        }),
      list: async () =>
        (await this.getStatus(provider.id)).signedIn ? [{ providerId: id, type: 'oauth' }] : [],
      modify: (_, fn, options) =>
        this.lock(provider.id, async () => {
          options?.signal?.throwIfAborted();
          const previous = await this.read(provider, id);
          const current = previous?.credential;
          const next = await fn(current).catch(async (error: unknown) => {
            const failure = piProviderAccountError(error);
            if (current && failure.reason === 'authorization') {
              // Refresh and invalidation share the lock, so an older failure cannot clear a new login.
              await providerAccountStorage.writePiAccount(provider.id, null);
            }
            throw failure;
          });
          options?.signal?.throwIfAborted();
          if (!next) return current;
          if (next.type !== 'oauth')
            throw new ProviderAccountError('configuration', { detail: 'invalid_credential_type' });
          const latest = await this.providers!.get(provider.id);
          if (latest.createdAt !== provider.createdAt || getPiOAuthProviderId(latest) !== id) {
            throw new ProviderAccountError('cancelled', { detail: 'provider_mismatch' });
          }
          options?.signal?.throwIfAborted();
          await providerAccountStorage.writePiAccount(provider.id, {
            definitionId: id,
            providerCreatedAt: provider.createdAt,
            credential: next,
            updatedAt: Date.now(),
          });
          // Restore a cancelled sign-in under the same lock. A refresh may already have rotated the old token.
          if (operation === 'login' && options?.signal?.aborted) {
            await providerAccountStorage.writePiAccount(provider.id, previous);
            options.signal.throwIfAborted();
          }
          return next;
        }),
      delete: () => this.logout(provider.id),
    };
  }

  private async read(provider: AccountProvider, id: PiOAuthProviderId) {
    const account = await providerAccountStorage.readPiAccount(provider.id);
    if (
      account &&
      (account.providerCreatedAt !== provider.createdAt || account.definitionId !== id)
    ) {
      await providerAccountStorage.writePiAccount(provider.id, null);
      return null;
    }
    return account;
  }

  private abort(providerId: string) {
    for (const controller of this.operations.get(providerId) ?? []) controller.abort();
  }

  private async operation<T>(
    providerId: string,
    callerSignal: AbortSignal | undefined,
    fn: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    if (this.stopped) throw new ProviderAccountError('cancelled', { detail: 'stopped' });
    const controller = new AbortController();
    const active = this.operations.get(providerId) ?? new Set<AbortController>();
    this.operations.set(providerId, active);
    active.add(controller);
    const signal = callerSignal
      ? AbortSignal.any([controller.signal, callerSignal])
      : controller.signal;
    try {
      signal.throwIfAborted();
      const work = fn(signal);
      this.work.add(work);
      try {
        return await work;
      } finally {
        this.work.delete(work);
      }
    } catch (error) {
      if (signal.aborted) throw new ProviderAccountError('cancelled', { detail: 'aborted' });
      throw piProviderAccountError(error);
    } finally {
      active.delete(controller);
      if (!active.size) this.operations.delete(providerId);
    }
  }

  private lock<T>(providerId: string, fn: () => Promise<T>): Promise<T> {
    const result = (this.tails.get(providerId) ?? Promise.resolve()).then(() => {
      if (this.stopped) throw new ProviderAccountError('cancelled', { detail: 'stopped' });
      return fn();
    });
    const tail = result.catch(() => undefined);
    this.tails.set(providerId, tail);
    void tail.then(() => {
      if (this.tails.get(providerId) === tail) this.tails.delete(providerId);
    });
    return result;
  }
}

function piProviderAccountError(error: unknown): ProviderAccountError {
  // Upstream errors may contain server responses and tokens: expose a closed, safe reason only.
  let cause: unknown = error;
  for (let depth = 0; depth < 4; depth++) {
    if (cause instanceof ProviderAccountError) return cause;
    if (isHttpError(cause)) {
      if (cause.kind === 'http') return providerAccountError(cause);
      const statusCode = cause.status;
      return new ProviderAccountError(
        cause.kind === 'cancelled'
          ? 'cancelled'
          : cause.kind === 'network' || cause.kind === 'timeout'
            ? 'network'
            : cause.kind === 'internal'
              ? 'configuration'
              : 'request',
        {
          detail:
            cause.kind === 'cancelled'
              ? 'http_cancelled'
              : cause.kind === 'network'
                ? 'http_network'
                : cause.kind === 'timeout'
                  ? 'http_timeout'
                  : cause.kind === 'internal'
                    ? 'http_internal'
                    : 'http_error',
          ...(statusCode !== undefined ? { statusCode } : {}),
        },
      );
    }
    if (cause instanceof TypeError)
      return new ProviderAccountError('network', { detail: 'type_error' });
    if (!(cause instanceof Error) || !cause.cause) break;
    cause = cause.cause;
  }
  return new ProviderAccountError(
    error instanceof ModelsError && error.code === 'auth' ? 'storage' : 'request',
    error instanceof ModelsError && error.code === 'auth' ? { detail: 'auth_storage' } : undefined,
  );
}

function requireBrowserUrl(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) return;
  } catch {
    /* Invalid URLs never reach the browser. */
  }
  throw new ProviderAccountError('configuration', { detail: 'invalid_auth_url' });
}
