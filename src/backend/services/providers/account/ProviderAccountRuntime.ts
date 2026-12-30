import { randomUUID } from 'expo-crypto';

import {
  AppStatePolicy,
  BaseService,
  DependsOn,
  Injectable,
  Phase,
  ServicePhase,
} from '@/backend/core/lifecycle';
import type { ProviderAccountService } from '@/backend/data/services/providerAccount';
import {
  ProviderAccountError,
  type ProviderAccountIdentity,
  type ProviderAccountsModule,
  type ProviderAccountStatus,
  type ProviderSignInInteraction,
} from '@/shared/contracts/providerAccounts';

import type { ProviderAccountAdapter } from './providerAccountAdapter';
import {
  getAccountCapabilities,
  type ProviderAccountConnection,
  type ProviderAccountDefinition,
} from './providerAccountDefinition';
import { providerAccountStorage, type StoredProviderAccount } from './providerAccountStorage';
import { providerAccountError } from './providerOauth';

const SIGNED_OUT: ProviderAccountStatus = {
  signedIn: false,
  balance: null,
  displayName: null,
  email: null,
  updatedAt: null,
};
type AccountProvider = Awaited<ReturnType<ProviderAccountService['get']>>;
/** Held in memory only: if the app is killed during sign-in, the user signs in again. */
type PendingAuthorization = {
  definitionId: string;
  connection: ProviderAccountConnection;
  state: string;
  verifier: string;
  providerId: string;
  providerCreatedAt: number;
  expiresAt: number;
};
function accountStatus(account: StoredProviderAccount | null): ProviderAccountStatus {
  return account?.authorized
    ? {
        signedIn: true,
        balance: account.balance,
        displayName: account.displayName,
        email: account.email,
        updatedAt: account.updatedAt,
      }
    : { ...SIGNED_OUT };
}

function needsRenewal({ tokens }: StoredProviderAccount): boolean {
  return tokens.expiresAt !== undefined && tokens.expiresAt <= Date.now() + 60_000;
}

/** Owns provider grants and browser attempts; vendor adapters never manage local session state. */
@Injectable('ProviderAccountRuntime')
@DependsOn(['DbService'])
@ServicePhase(Phase.Gate)
@AppStatePolicy('continue')
export class ProviderAccountRuntime extends BaseService implements ProviderAccountsModule {
  private store: Pick<ProviderAccountService, 'get' | 'replaceKeys'> | undefined;
  private definitions: ReadonlyMap<string, ProviderAccountDefinition> = new Map();
  private stopped = false;
  private adapter: ProviderAccountAdapter | undefined;
  private tail: Promise<unknown> = Promise.resolve();
  private active: AbortController | undefined;
  private pending: PendingAuthorization | undefined;
  private readonly callbacks = new Map<string, Promise<string | null>>();
  private readonly refreshes = new Map<string, Promise<ProviderAccountStatus>>();

  configure(
    store: Pick<ProviderAccountService, 'get' | 'replaceKeys'>,
    definitions: readonly ProviderAccountDefinition[],
    adapter?: ProviderAccountAdapter,
  ) {
    this.store = store;
    this.adapter = adapter;
    adapter?.configure(store);
    this.definitions = new Map(definitions.map((definition) => [definition.id, definition]));
  }

  getCapabilities(provider: ProviderAccountIdentity) {
    const capabilities = this.adapter?.getCapabilities(provider);
    if (capabilities) return capabilities;
    return getAccountCapabilities(this.definitions.get(provider.presetProviderId ?? provider.id));
  }

  signIn(providerId: string, interaction: ProviderSignInInteraction) {
    if (!this.adapter || this.stopped) return Promise.reject(new ProviderAccountError('cancelled'));
    return this.adapter.signIn(providerId, interaction);
  }

  getStatus(providerId: string) {
    return this.run(async () => {
      const provider = await this.store!.get(providerId);
      if (this.adapter?.getCapabilities(provider)) return this.adapter.getStatus(providerId);
      const definition = this.definitions.get(provider.presetProviderId ?? provider.id);
      return definition
        ? accountStatus(await this.readAccount(provider, definition))
        : { ...SIGNED_OUT };
    });
  }

  begin(providerId: string) {
    return this.run(async (signal) => {
      const { provider, definition } = await this.requireProvider(providerId);
      const connection = await this.connect(definition, provider, signal);
      const { application } = connection;
      const challenge = await connection.oauth.challenge(application);
      signal.throwIfAborted();
      this.pending = {
        definitionId: definition.id,
        connection,
        providerId,
        providerCreatedAt: provider.createdAt,
        state: challenge.state,
        verifier: challenge.verifier,
        expiresAt: Date.now() + 10 * 60_000,
      };
      this.callbacks.clear();
      return {
        attemptId: challenge.state,
        authorizationUrl: challenge.authorizationUrl,
        redirectUrl: application.redirectUrl,
      };
    });
  }

  cancel(attemptId: string) {
    return this.run(async () => {
      if (this.pending?.state === attemptId) this.pending = undefined;
    });
  }

  receiveRedirect(rawUrl: string): Promise<string | null> {
    let url: URL;
    try {
      url = new URL(rawUrl);
    } catch {
      return Promise.reject(new ProviderAccountError('callback'));
    }
    const state = url.searchParams.get('state');
    if (
      !state ||
      !/^[\w-]{43}$/.test(state) ||
      url.searchParams.getAll('state').length !== 1 ||
      url.username ||
      url.password ||
      url.hash ||
      url.searchParams.getAll('code').length > 1 ||
      url.searchParams.getAll('error').length > 1
    ) {
      return Promise.reject(new ProviderAccountError('callback'));
    }
    const previous = this.callbacks.get(url.href);
    if (previous) return previous;
    const completion = this.run(async (signal) => {
      const { pending } = this;
      if (!pending || pending.state !== state) throw new ProviderAccountError('callback');
      // Each provider owns its registered callback; another provider's route cannot complete it.
      const expected = new URL(pending.connection.application.redirectUrl);
      if (
        url.protocol !== expected.protocol ||
        url.host !== expected.host ||
        url.pathname !== expected.pathname
      )
        throw new ProviderAccountError('callback');
      this.pending = undefined;
      if (pending.expiresAt < Date.now()) throw new ProviderAccountError('callback');
      const code = url.searchParams.get('code');
      const error = url.searchParams.get('error');
      if (error === 'access_denied' && !code) return null;
      if (!code || error || code.length > 16_384) throw new ProviderAccountError('callback');
      await this.completeLogin(pending, code, signal);
      return pending.providerId;
    });
    // Native browser completion and the shared router may deliver the same callback.
    if (this.callbacks.size >= 8) this.callbacks.delete(this.callbacks.keys().next().value!);
    this.callbacks.set(url.href, completion);
    return completion;
  }

  refresh(providerId: string): Promise<ProviderAccountStatus> {
    const previous = this.refreshes.get(providerId);
    if (previous) return previous;
    const result = this.run(async (signal) => {
      const provider = await this.store!.get(providerId);
      if (this.adapter?.getCapabilities(provider)) return this.adapter.refresh(providerId);
      const definition = this.definitions.get(provider.presetProviderId ?? provider.id);
      if (!definition) throw new ProviderAccountError('unsupported');
      let account = await this.readAccount(provider, definition);
      if (!account?.authorized) return { ...SIGNED_OUT };
      if (!definition.getBalance && !definition.getProfile) return accountStatus(account);
      const refresh = async () => {
        account = await this.renew(provider, definition, account!, signal);
      };
      let refreshed = false;
      if (needsRenewal(account)) {
        await refresh();
        refreshed = true;
      }
      const withAccountToken = async <T>(
        request: (token: string, signal: AbortSignal) => Promise<T>,
      ) =>
        request(account!.tokens.accessToken, signal)
          .catch(async (error: unknown) => {
            if (refreshed || providerAccountError(error, signal).reason !== 'authorization')
              throw error;
            await refresh();
            refreshed = true;
            return request(account!.tokens.accessToken, signal);
          })
          .catch(async (error: unknown) => {
            if (providerAccountError(error, signal).reason === 'authorization')
              await providerAccountStorage.writeAccount(providerId, {
                ...account!,
                authorized: false,
              });
            throw error;
          });
      const balance = definition.getBalance ? await withAccountToken(definition.getBalance) : null;
      // Profile enrichment is optional when balance already established the account session.
      const profile = definition.getProfile
        ? definition.getBalance
          ? await definition.getProfile(account.tokens.accessToken, signal).catch(() => null)
          : await withAccountToken(definition.getProfile)
        : null;
      signal.throwIfAborted();
      account = { ...account, ...profile, balance, updatedAt: Date.now() };
      await providerAccountStorage.writeAccount(providerId, account);
      return accountStatus(account);
    }).finally(() => this.refreshes.delete(providerId));
    this.refreshes.set(providerId, result);
    return result;
  }

  /**
   * The current access token of a session that authenticates model requests; undefined when this
   * provider authenticates them another way. The shared queue makes concurrent callers renew once.
   * A `rejectedToken` the gateway refused is renewed early, unless another caller already did.
   */
  async getAccessToken(
    identity: ProviderAccountIdentity,
    signal?: AbortSignal,
    rejectedToken?: string,
  ): Promise<string | undefined> {
    if (!this.definitions.get(identity.presetProviderId ?? identity.id)?.session) return undefined;
    signal?.throwIfAborted();
    // The caller's signal must not cancel a renewal: the issuer may already have rotated the grant.
    const token = await this.run(async (runSignal) => {
      const { provider, definition } = await this.requireProvider(identity.id);
      const account = await this.readAccount(provider, definition);
      if (!account?.authorized)
        throw new ProviderAccountError('authorization', { detail: 'not_signed_in' });
      const { accessToken, refreshToken } = account.tokens;
      const current =
        needsRenewal(account) || (refreshToken && accessToken === rejectedToken)
          ? await this.renew(provider, definition, account, runSignal)
          : account;
      return current.tokens.accessToken;
    });
    signal?.throwIfAborted();
    return token;
  }

  async logout(providerId: string) {
    await this.adapter?.logout(providerId);
    this.active?.abort();
    return this.run(async (signal) => {
      const account = await providerAccountStorage.readAccount(providerId);
      await this.clearAccount(providerId, account);
      const definition = account && this.definitions.get(account.definitionId);
      if (definition && 'oauth' in definition)
        await definition.oauth.revoke(account.tokens.accessToken, signal).catch(() => undefined);
    });
  }

  /** Provider deletion clears credentials independently of any mounted account panel. */
  async forget(providerId: string) {
    await this.adapter?.logout(providerId);
    this.active?.abort();
    return this.run(async () => {
      await this.clearAccount(providerId, await providerAccountStorage.readAccount(providerId));
    });
  }

  private async requireProvider(providerId: string) {
    const provider = await this.store!.get(providerId);
    const definition = this.definitions.get(provider.presetProviderId ?? provider.id);
    if (!definition) throw new ProviderAccountError('unsupported');
    return { provider, definition };
  }

  private connect(
    definition: ProviderAccountDefinition,
    provider: AccountProvider,
    signal: AbortSignal,
  ): Promise<ProviderAccountConnection> | ProviderAccountConnection {
    return 'connect' in definition ? definition.connect(provider, signal) : definition;
  }

  /** Renews and stores the grant. A rejected grant signs the account out. */
  private async renew(
    provider: AccountProvider,
    definition: ProviderAccountDefinition,
    account: StoredProviderAccount,
    signal: AbortSignal,
  ): Promise<StoredProviderAccount> {
    try {
      const { oauth } = await this.connect(definition, provider, signal);
      const tokens = await oauth.refresh(account.application, account.tokens, signal);
      const renewed = { ...account, tokens };
      await providerAccountStorage.writeAccount(provider.id, renewed);
      signal.throwIfAborted();
      return renewed;
    } catch (error) {
      const safe = providerAccountError(error, signal);
      if (safe.reason === 'authorization')
        await providerAccountStorage.writeAccount(provider.id, { ...account, authorized: false });
      throw safe;
    }
  }

  private async clearAccount(providerId: string, account: StoredProviderAccount | null) {
    if (this.pending?.providerId === providerId) this.pending = undefined;
    if (!account) return;
    await providerAccountStorage.writeAccount(providerId, null);
    try {
      await this.store!.replaceKeys(providerId, account.providerCreatedAt, account.ownedKeys, []);
    } catch (error) {
      await providerAccountStorage.writeAccount(providerId, account);
      throw error;
    }
  }

  private async readAccount(provider: AccountProvider, definition: ProviderAccountDefinition) {
    const account = await providerAccountStorage.readAccount(provider.id);
    if (
      account &&
      (account.providerCreatedAt !== provider.createdAt ||
        account.definitionId !== definition.id ||
        ('isCurrent' in definition && !definition.isCurrent(account.binding, provider)))
    ) {
      await providerAccountStorage.writeAccount(provider.id, null);
      return null;
    }
    return account;
  }

  private async completeLogin(pending: PendingAuthorization, code: string, signal: AbortSignal) {
    const { provider, definition } = await this.requireProvider(pending.providerId);
    if (provider.createdAt !== pending.providerCreatedAt || definition.id !== pending.definitionId)
      throw new ProviderAccountError('callback');
    const { application, binding, oauth } = pending.connection;
    // The user may have edited the connection while the browser was open.
    if ('isCurrent' in definition && !definition.isCurrent(binding, provider))
      throw new ProviderAccountError('callback');
    const tokens = await oauth.exchange(application, code, pending.verifier, signal);
    const keys = (await definition.getApiKeys?.(tokens.accessToken, signal)) ?? [];
    if (definition.getApiKeys && !keys.length) throw new ProviderAccountError('no-keys');
    const previous = await this.readAccount(provider, definition);
    const ownedKeys = keys.map((key) => ({
      id: randomUUID(),
      key,
      label: `${provider.name} OAuth`,
      isEnabled: true,
    }));
    const account: StoredProviderAccount = {
      definitionId: definition.id,
      application,
      ...(binding ? { binding } : {}),
      tokens,
      providerCreatedAt: pending.providerCreatedAt,
      ownedKeys,
      authorized: true,
      balance: null,
      displayName: null,
      email: null,
      updatedAt: null,
    };
    signal.throwIfAborted();
    // Once credential persistence starts, finish or compensate both stores before yielding ownership.
    await providerAccountStorage.writeAccount(pending.providerId, account);
    try {
      const saved = await this.store!.replaceKeys(
        pending.providerId,
        pending.providerCreatedAt,
        previous?.ownedKeys ?? [],
        ownedKeys,
      );
      if (!saved) throw new ProviderAccountError('callback');
    } catch (error) {
      await providerAccountStorage.writeAccount(pending.providerId, previous);
      throw error;
    }
  }

  protected override async onStop() {
    this.stopped = true;
    this.active?.abort();
    await this.adapter?.stop();
    await this.tail;
    this.pending = undefined;
    this.callbacks.clear();
    this.refreshes.clear();
  }

  private run<T>(operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const result = this.tail.then(async () => {
      if (this.stopped || !this.store) throw new ProviderAccountError('cancelled');
      const controller = new AbortController();
      this.active = controller;
      try {
        return await operation(controller.signal);
      } catch (error) {
        throw providerAccountError(error, controller.signal);
      } finally {
        if (this.active === controller) this.active = undefined;
      }
    });
    this.tail = result.catch(() => undefined);
    return result;
  }
}
