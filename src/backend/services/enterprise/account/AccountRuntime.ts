import type {
  AccountsPortal,
  AccountsPortalError,
  AuthState,
  ProfileChoice,
} from '@cherryinternal/accounts-portal/client';
import { loggerService } from '@logger';
import * as z from 'zod';

import { Emitter } from '@/backend/core/lifecycle/event';
import { isHttpError } from '@/backend/services/http';
import {
  AccountError,
  type AccountModule,
  type AccountSessionContext,
  type AccountState,
  normalizeEnterpriseAddress,
  type PrivateServer,
  type PrivateSignIn,
} from '@/shared/contracts/account';
import {
  type ActiveProfile,
  type EnterpriseIdentity,
  LOCAL_PROFILE,
} from '@/shared/data/activeProfile';

import type { EnterpriseApi, EnterpriseSession } from '../enterpriseApi';
import {
  type createPrivateAccountApi,
  type PrivateCredentials,
  PrivateCredentialsSchema,
  type PrivateSignInMethods,
  PrivateUserSchema,
} from './privateAccountApi';

const logger = loggerService.withContext('AccountRuntime');
const ServerIdentitySchema = z.object({ serverUniqueId: z.string().min(1) });

type Portal = Pick<
  AccountsPortal,
  | 'ready'
  | 'getState'
  | 'subscribe'
  | 'completeSignIn'
  | 'getProductToken'
  | 'getIdentityTokens'
  | 'getAccount'
  | 'listProfiles'
  | 'signOut'
> & {
  /**
   * Returns the page to open in the browser. `keepRegion` reauthenticates in the account's current
   * region; otherwise Config Service picks the region and the login page may offer the other one.
   */
  beginSignIn(options: {
    forceLogin: boolean;
    keepRegion: boolean;
  }): Promise<{ url: string; redirectUri: string }>;
};

type SignInRedirects = {
  callback?: { url: string; result: Promise<boolean> };
  routed: boolean;
  /** The private single sign-on this attempt opened; its callback must return the same state. */
  privateSso?: {
    state: string;
    address: string;
    redirectUri: string;
    /** Present when the server returns a code; it exists only in memory for this attempt. */
    codeVerifier?: string;
  };
};

type PrivatePasswordSignIn = Extract<PrivateSignIn, { method: 'password' }>;
type PrivateAccountApi = ReturnType<typeof createPrivateAccountApi>;

type PrivateTokens = {
  accessToken: string;
  refreshToken: string | null;
  serverUniqueId: string | null;
  /** The user the server named with the token, when it named one. */
  user?: { id: string };
};

export interface AccountRuntimeOptions {
  /** Official cloud sign-in; null without a Config Service origin, native callback or mobile OS. */
  portal: Portal | null;
  /** The SDK integration supplies app-owned context for this exact current or candidate session. */
  resolveSessionContext(session: AuthState): AccountSessionContext | null;
  /** The profile this runtime serves. */
  active: ActiveProfile;
  profiles: {
    resolve(identity: EnterpriseIdentity, address: string, displayName?: string): ActiveProfile;
    setActive(profile: ActiveProfile): void;
  };
  prompt: { read(): boolean; write(): void };
  /**
   * Set when a sign-out could not end the portal session, so the browser may still remember it.
   * The next browser sign-in then asks who signs in instead of reusing that session.
   */
  browserSession: { isStale(): boolean; setStale(stale: boolean): void };
  /** Persists a pending community sign-in across profile reloads back to `LOCAL_PROFILE`. */
  pendingCommunitySignIn?: { consume(): boolean; mark(): void; clear?(): void };
  createApi(baseUrl: string, session: EnterpriseSession): EnterpriseApi;
  createPrivateApi: typeof createPrivateAccountApi;
  /** SecureStore entries scoped to the resolved private data profile. Never stores passwords. */
  credentials: {
    read(profileId: string): Promise<string | null>;
    write(profileId: string, value: string): Promise<void>;
    delete(profileId: string): Promise<void>;
  };
  openBrowser(url: string, redirectUri: string): Promise<string | null>;
  /**
   * This build's callback for private single sign-on; each attempt appends its state as a path
   * segment. Absent where the build has no native callback scheme.
   */
  privateSsoCallback?: string;
  /** An unguessable single sign-on state, URL-safe without escaping. */
  createSsoState(): string;
  /** A fresh RFC 7636 S256 verifier and its challenge. */
  createPkceChallenge(): Promise<{ verifier: string; challenge: string }>;
  /** Restarts JavaScript so the selected profile's stores open from scratch. */
  reload(): Promise<void>;
}

function isPortalError(error: unknown): error is AccountsPortalError {
  return error instanceof Error && error.name === 'AccountsPortalError';
}

/** Whether the server refused the session, as opposed to being unreachable. */
function isAuthenticationRejection(error: unknown): boolean {
  if (error instanceof AccountError) return error.code === 'rejected';
  if (isHttpError(error)) return error.status === 401 || error.status === 403;
  if (isPortalError(error)) {
    const { code, status } = error;
    return code === 'signed_out' || code === 'no_profile' || status === 401 || status === 403;
  }
  return false;
}

/**
 * The installation's cloud or private session. Opening another profile writes the installation
 * registry and reloads; this object never swaps data stores in place.
 */
export class AccountRuntime implements AccountModule {
  private readonly portal: Portal | null;
  private readonly changes = new Emitter<void>();
  private state: AccountState;
  private privateCredentials: Promise<PrivateCredentials> | undefined;
  private privateRefresh: Promise<string> | undefined;
  private credentialRevision = 0;
  private isPrivateSessionClosed = false;
  private redirects: SignInRedirects = { routed: false };
  private sessionRevision = 0;
  private isCloudSessionClosing = false;
  private isCloudSignInCompleting = false;
  private deferredPortalSession: AuthState | undefined;
  private hasInteractiveCloudSignIn = false;

  constructor(private readonly options: AccountRuntimeOptions) {
    const { active, portal } = options;
    this.portal = portal;
    const restoringPortal = portal !== null;
    if (!active.identity) {
      const hadPendingCommunitySignIn = options.pendingCommunitySignIn?.consume() ?? false;
      this.hasInteractiveCloudSignIn = hadPendingCommunitySignIn && restoringPortal;
    }
    const isCloudProfile = active.identity !== null && !('authentication' in active.identity);
    const isPrivateProfile = active.identity !== null && 'authentication' in active.identity;
    this.state = {
      isSignedIn: false,
      isEnterprise: active.identity !== null,
      isRestoringSession: isPrivateProfile || (restoringPortal && isCloudProfile),
      isRestoringCommunitySession: active.identity === null && restoringPortal,
      needsSignIn: !restoringPortal && isCloudProfile,
      hasPrompted: options.prompt.read(),
      isBusy: false,
      privateAddress:
        active.identity && 'authentication' in active.identity ? active.address : undefined,
      organizationName: active.identity ? active.displayName : undefined,
    };
    if (portal) this.observePortal(portal);
  }

  private observePortal(portal: Portal): void {
    portal.subscribe((session) => {
      if (this.isCloudSignInCompleting) {
        this.deferredPortalSession = session;
        return;
      }
      if (!this.state.isRestoringSession && !this.state.isRestoringCommunitySession)
        this.updateCloudSession(session);
    });
    void portal.ready.then(
      () => {
        const restored = portal.getState();
        if (
          !this.state.isEnterprise &&
          (restored._tag !== 'signedIn' ||
            restored.profile?.product !== 'cloud' ||
            this.options.resolveSessionContext(restored) === null)
        ) {
          this.hasInteractiveCloudSignIn = false;
        }
        if (this.isCloudSignInCompleting) this.deferredPortalSession ??= restored;
        else this.updateCloudSession(restored);
        if (!this.state.privateAddress)
          this.update({ isRestoringSession: false, isRestoringCommunitySession: false });
      },
      () => {
        if (!this.state.privateAddress) {
          this.hasInteractiveCloudSignIn = false;
          this.update({
            isRestoringSession: false,
            isRestoringCommunitySession: false,
            ...(this.state.isEnterprise && { needsSignIn: true }),
          });
        }
      },
    );
  }

  readonly getState = () => this.state;
  readonly subscribe = (listener: () => void) => {
    const subscription = this.changes.event(listener);
    return () => subscription.dispose();
  };

  readonly signIn = async (options?: PrivateSignIn) =>
    (await this.busy(async () => {
      if (!options) return this.openCloudSignIn(true);
      if (options.method === 'sso') return this.openPrivateSso(options.address);
      return this.signInPrivate(options);
    })) ?? false;

  readonly inspectPrivateServer = async (address: string): Promise<PrivateServer> => {
    const enterpriseAddress = normalizeEnterpriseAddress(address);
    const methods = await this.readSignInMethods(this.options.createPrivateApi(enterpriseAddress));
    const sso = methods.sso !== null && this.options.privateSsoCallback !== undefined;
    // A build that cannot open single sign-on keeps the password form rather than offer nothing.
    return { address: enterpriseAddress, sso, canUsePassword: methods.canUsePassword || !sso };
  };

  private async readSignInMethods(api: PrivateAccountApi): Promise<PrivateSignInMethods> {
    try {
      return await api.readSignInMethods();
    } catch (error) {
      if (isConnectionFailure(error)) throw new AccountError('connection', { cause: error });
      throw error;
    }
  }

  readonly switchSpace = async () => (await this.busy(() => this.openCloudSignIn(false))) ?? false;

  private async openCloudSignIn(changeAccount: boolean): Promise<boolean> {
    const portal = this.requirePortal();
    await portal.ready;
    const signedIn = portal.getState()._tag === 'signedIn';
    const identity = this.options.active.identity;
    const redirects = { routed: false };
    this.redirects = redirects;
    const { url, redirectUri } = await portal.beginSignIn({
      forceLogin:
        (changeAccount && signedIn) ||
        this.state.needsSignIn ||
        this.options.browserSession.isStale(),
      // A workspace switch or reauthentication belongs to the existing account even after a VPN change.
      keepRegion: signedIn || (identity !== null && 'issuer' in identity),
    });
    const result = await this.options.openBrowser(url, redirectUri);
    if (!result) return false;
    const stayed = await this.finishRedirect(redirects, result);
    // Android may also route the callback. That screen owns navigation in that case.
    return stayed && !redirects.routed;
  }

  readonly receiveRedirect = (url: string): Promise<boolean> =>
    this.finishRedirect(this.redirects, url, true);

  private async finishRedirect(
    redirects: SignInRedirects,
    url: string,
    routed = false,
  ): Promise<boolean> {
    if (redirects !== this.redirects) throw new AccountError('rejected');
    // A private callback of another attempt, or a forged one, never takes this attempt's place.
    if (
      this.isPrivateSsoCallback(url) &&
      redirects.callback?.url !== url &&
      this.parsePrivateSsoCallback(url).state !== redirects.privateSso?.state
    )
      throw new AccountError('rejected');
    while (redirects.callback && redirects.callback.url !== url) {
      const previous = redirects.callback;
      // The SDK leaves the pending sign-in intact when a different attempt's state arrives.
      const stale = await previous.result.then(
        () => false,
        (error: unknown) => error instanceof AccountError && error.code === 'staleCallback',
      );
      if (!stale || redirects !== this.redirects) throw new AccountError('rejected');
      if (redirects.callback === previous) delete redirects.callback;
    }
    if (redirects.callback) {
      redirects.routed ||= routed;
      return redirects.callback.result;
    }
    redirects.routed = routed;
    const ownsBusy = !this.state.isBusy;
    if (ownsBusy) this.update({ isBusy: true });
    const completion = this.isPrivateSsoCallback(url)
      ? this.completePrivateSso(redirects, url)
      : this.completeCloudSignIn(url);
    const result = completion.finally(() => {
      if (ownsBusy) this.update({ isBusy: false });
    });
    // Keep the result until another sign-in starts; a late browser/deep-link duplicate is consumed once.
    redirects.callback = { url, result };
    return result;
  }

  private async completeCloudSignIn(url: string): Promise<boolean> {
    const portal = this.requirePortal();
    let target: ActiveProfile | undefined;
    let proposed: AuthState | undefined;
    // Suppress intermediate portal.subscribe updates until sessionRevision and profile state commit.
    this.isCloudSignInCompleting = true;
    this.deferredPortalSession = undefined;
    try {
      const session = await portal.completeSignIn(url, {
        validate: async (candidate) => {
          proposed = candidate.state;
          if (!proposed.subject || !proposed.profile?.profileId) throw new AccountError('rejected');
          const context = this.options.resolveSessionContext(proposed);
          if (!context) throw new AccountError('unavailable');
          await candidate.getAccount();
          if (proposed.profile.product === 'cloud') {
            target = LOCAL_PROFILE;
            return;
          }
          if (proposed.profile.product !== 'enterprise') throw new AccountError('rejected');
          const address = this.enterpriseAddress(context);
          const api = this.options.createApi(address, {
            getProductToken: () => candidate.getProductToken(address),
          });
          const configuration = ServerIdentitySchema.safeParse(await api.getConfiguration());
          if (!configuration.success)
            throw new AccountError('response', { cause: configuration.error });
          target = this.options.profiles.resolve(
            {
              deployment: configuration.data.serverUniqueId,
              issuer: context.issuer,
              subject: proposed.subject,
              productProfileId: proposed.profile.profileId,
            },
            address,
          );
        },
      });
      if (session._tag !== 'signedIn' || !session.profile || !target)
        throw new AccountError('rejected');
      this.options.browserSession.setStale(false);
      if (target.identity) {
        // Presentation lookup uses the newly committed account, never the previous account's token.
        const organization = await portal.listProfiles().then(
          ({ profiles }) =>
            profiles.find(
              (entry) => entry.product === 'enterprise' && entry.id === session.profile?.profileId,
            )?.displayName,
          () => undefined,
        );
        if (organization)
          target = this.options.profiles.resolve(target.identity, target.address, organization);
      }
      if (target.id === this.options.active.id && target.address === this.options.active.address) {
        if (!this.state.hasPrompted) this.options.prompt.write();
        this.sessionRevision++;
        if (!target.identity) this.hasInteractiveCloudSignIn = true;
        this.isCloudSignInCompleting = false;
        this.deferredPortalSession = undefined;
        this.updateCloudSession(session, {
          needsSignIn: false,
          ...(!this.state.hasPrompted && { hasPrompted: true }),
        });
        return true;
      }
      this.dismissPrompt();
      if (!target.identity) this.options.pendingCommunitySignIn?.mark();
      try {
        await this.open(target);
      } catch (error) {
        if (!target.identity) this.options.pendingCommunitySignIn?.clear?.();
        throw error;
      }
      return false;
    } catch (error) {
      // A refused admission for the open organization is also a refusal of that identity.
      if (proposed && this.matchesCloudProfile(proposed) && isAuthenticationRejection(error))
        this.reportRejected();
      // Other candidate failures leave the old session intact and never lift a prior rejection.
      if (error instanceof AccountError) throw error;
      if (isPortalError(error) && error.code === 'state_mismatch')
        throw new AccountError('staleCallback', { cause: error });
      if (isAuthenticationRejection(error)) throw new AccountError('rejected', { cause: error });
      if (isConnectionFailure(error)) throw new AccountError('connection', { cause: error });
      if (isPortalError(error) && error.code === 'invalid_response')
        throw new AccountError('response', { cause: error });
      throw error;
    } finally {
      if (this.isCloudSignInCompleting) {
        this.isCloudSignInCompleting = false;
        const deferred = this.deferredPortalSession;
        this.deferredPortalSession = undefined;
        if (deferred && !this.state.isRestoringSession && !this.state.isRestoringCommunitySession) {
          this.updateCloudSession(deferred);
        }
      }
    }
  }

  readonly signOut = async () => {
    this.redirects = { routed: false };
    await this.busy(async () => {
      this.sessionRevision++;
      this.hasInteractiveCloudSignIn = false;
      if (this.state.privateAddress) {
        // An in-flight rotation must finish before deletion, so it cannot restore signed-out tokens.
        this.isPrivateSessionClosed = true;
        this.credentialRevision++;
        this.update({ isSignedIn: false });
        await this.privateRefresh?.catch(() => {});
        await this.options.credentials.delete(this.options.active.id);
        this.privateCredentials = undefined;
        this.update({ isSignedIn: false, name: undefined, privateUsername: undefined });
      } else {
        await this.endCloudSession();
      }
      if (this.state.isEnterprise) await this.open(LOCAL_PROFILE);
    });
  };

  /**
   * Revokes the cloud session and ends the portal's browser sign-in. The SDK forgets local
   * credentials even when the server is unreachable; the browser may then still remember it.
   */
  private async endCloudSession(): Promise<void> {
    this.isCloudSessionClosing = true;
    this.update({
      isSignedIn: false,
      region: undefined,
      name: undefined,
      maskedIdentifier: undefined,
    });
    const logout = await this.portal?.signOut().catch(() => ({ loggedOut: false }));
    if (!logout?.loggedOut) this.options.browserSession.setStale(true);
    this.isCloudSessionClosing = false;
  }

  readonly dismissPrompt = () => {
    if (this.state.hasPrompted) return;
    this.options.prompt.write();
    this.update({ hasPrompted: true });
  };

  /** Backend-only identity boundary for the device-bound community product session. */
  readonly getCommunityIdentity = () => {
    const session = this.portal?.getState();
    const context = session ? this.options.resolveSessionContext(session) : null;
    if (
      this.options.active.identity ||
      !this.state.isSignedIn ||
      this.state.needsSignIn ||
      session?._tag !== 'signedIn' ||
      session.profile?.product !== 'cloud' ||
      !context ||
      context.region !== this.state.region
    )
      return null;
    return {
      key: JSON.stringify([
        context.issuer,
        context.region,
        session.subject,
        session.profile.profileId,
        context.cloudApiOrigin,
        this.sessionRevision,
      ]),
      profileId: session.profile.profileId,
      apiOrigin: context.cloudApiOrigin,
      region: context.region,
      justSignedIn: this.hasInteractiveCloudSignIn,
    };
  };

  readonly getCommunityTokens = async (key: string) => {
    if (this.getCommunityIdentity()?.key !== key) throw new AccountError('rejected');
    const tokens = await this.requirePortal().getIdentityTokens();
    if (this.getCommunityIdentity()?.key !== key) throw new AccountError('rejected');
    return tokens;
  };

  /** Captures one login for an enterprise attempt, including its later rejection callbacks. */
  readonly createEnterpriseSession = (): Required<EnterpriseSession> => {
    const revision = this.sessionRevision;
    return {
      getProductToken: async () => {
        if (revision !== this.sessionRevision) throw new AccountError('rejected');
        return this.getProductToken();
      },
      refuseProductToken: async (token) => {
        if (revision === this.sessionRevision) await this.refuseProductToken(token);
      },
      reportRejected: () => {
        if (revision === this.sessionRevision) this.reportRejected();
      },
    };
  };

  /** Backend-only Team context; token rotation keeps the current sign-in generation. */
  readonly getEnterpriseContext = () => {
    const { active } = this.options;
    if (
      !active.identity ||
      !this.state.isSignedIn ||
      this.state.isRestoringSession ||
      this.state.needsSignIn ||
      this.isPrivateSessionClosed ||
      this.isCloudSessionClosing
    )
      return null;
    return {
      key: JSON.stringify([active.id, active.address, this.sessionRevision]),
      profileId: active.id,
      address: active.address,
      name: this.state.organizationName,
    };
  };

  /** A token for the active enterprise profile; private tokens rotate on an API's 401 response. */
  readonly getProductToken = async (): Promise<string> => {
    const { identity, address } = this.options.active;
    if (!identity) throw new AccountError('rejected');
    const revision = this.sessionRevision;
    try {
      if ('authentication' in identity) {
        const credentials = await this.readPrivateCredentials();
        if (
          revision !== this.sessionRevision ||
          this.state.needsSignIn ||
          this.isPrivateSessionClosed
        )
          throw new AccountError('rejected');
        return credentials.accessToken;
      }
      const portal = this.requirePortal();
      await portal.ready;
      if (revision !== this.sessionRevision) throw new AccountError('rejected');
      this.assertCloudSession(portal.getState());
      const choice: ProfileChoice = { product: 'enterprise', profileId: identity.productProfileId };
      const token = await portal.getProductToken(address, choice);
      // A product entry can finish after the installation has switched accounts.
      if (revision !== this.sessionRevision) throw new AccountError('rejected');
      this.assertCloudSession(portal.getState());
      return token;
    } catch (error) {
      if (revision !== this.sessionRevision) throw new AccountError('rejected', { cause: error });
      if (isAuthenticationRejection(error)) this.reportRejected();
      throw error;
    }
  };

  /**
   * The enterprise server answered 401 to `rejectedToken`. A private session rotates it; concurrent
   * refusals share one rotation and a late one reuses the rotated token. A cloud product token has
   * no rotation, so the user must sign in again.
   */
  readonly refuseProductToken = async (rejectedToken: string): Promise<void> => {
    if (!this.state.privateAddress) return this.reportRejected();
    const revision = this.sessionRevision;
    this.privateRefresh ??= this.refreshPrivateCredentials(rejectedToken)
      .catch((error: unknown) => {
        if (revision === this.sessionRevision && isAuthenticationRejection(error))
          this.reportRejected();
        throw error;
      })
      .finally(() => {
        this.privateRefresh = undefined;
      });
    await this.privateRefresh;
  };

  /**
   * Admits work that spends the organization's credentials. It waits for the stored session to
   * be restored, so a missing credential cannot slip through at startup, and refuses a closed one.
   */
  readonly admit = async (): Promise<void> => {
    if (this.state.isRestoringSession)
      await new Promise<void>((resolve) => {
        const subscription = this.changes.event(() => {
          if (this.state.isRestoringSession) return;
          subscription.dispose();
          resolve();
        });
      });
    if (this.state.needsSignIn || this.isPrivateSessionClosed) throw new AccountError('rejected');
  };

  /** Records a server-side rejection observed by an authenticated enterprise request. */
  readonly reportRejected = () =>
    this.update({
      needsSignIn: true,
      isSignedIn: false,
      region: undefined,
      maskedIdentifier: undefined,
      // The private sign-in page keeps the user and asks only for the password.
      ...(!this.state.privateAddress && { name: undefined }),
    });

  /**
   * Confirms the restored session belongs to this profile. Offline launches keep working; only
   * an explicit rejection sends the user back to sign-in.
   */
  readonly verify = async (): Promise<void> => {
    const { active } = this.options;
    if (active.identity && 'authentication' in active.identity) {
      const revision = this.credentialRevision;
      try {
        const credentials = await this.readPrivateCredentials();
        if (revision !== this.credentialRevision) return;
        if (this.state.needsSignIn || this.isPrivateSessionClosed)
          throw new AccountError('rejected');
        this.update({
          isRestoringSession: false,
          isSignedIn: true,
          name: credentials.user.username ?? undefined,
          privateUsername: credentials.user.username || undefined,
        });
      } catch (error) {
        if (revision !== this.credentialRevision) return;
        this.update({
          isRestoringSession: false,
          needsSignIn: true,
          isSignedIn: false,
          name: undefined,
          privateUsername: undefined,
        });
        logger.warn('Could not restore the private session', error as Error);
        return;
      }
      // A matching local credential permits offline use; network verification is independent
      // of the initial restoration gate and must not turn storage errors into offline access.
      try {
        const api = this.options.createApi(active.address, this.createEnterpriseSession());
        const user = PrivateUserSchema.safeParse(await api.getUser());
        const server = ServerIdentitySchema.safeParse(await api.getConfiguration());
        if (revision !== this.credentialRevision) return;
        if (!user.success) throw new AccountError('response', { cause: user.error });
        if (!server.success) throw new AccountError('response', { cause: server.error });
        if (
          user.data.id !== active.identity.subject ||
          server.data.serverUniqueId !== active.identity.deployment
        )
          throw new AccountError('rejected');
        this.update({
          name: user.data.username ?? undefined,
          privateUsername: user.data.username || undefined,
        });
      } catch (error) {
        if (revision !== this.credentialRevision) return;
        // The API's own refusals already reached the session through its interceptor.
        if (error instanceof AccountError && error.code === 'rejected') this.reportRejected();
        else logger.warn('Could not verify the private session', error as Error);
      }
      return;
    }
    const portal = this.portal;
    if (!portal || this.isCloudSignInCompleting) return;
    try {
      await portal.ready;
      if (this.isCloudSignInCompleting) return;
      this.updateCloudSession(portal.getState());
      if (active.identity) await this.getProductToken();
      if (this.isCloudSignInCompleting) return;
      if (portal.getState()._tag === 'signedIn') {
        await portal.getAccount();
        if (this.isCloudSignInCompleting) return;
        this.updateCloudSession(portal.getState());
      }
    } catch (error) {
      if (this.isCloudSignInCompleting) return;
      if (!isAuthenticationRejection(error))
        logger.warn('Could not verify the session', error as Error);
    }
  };

  private matchesCloudProfile(session: AuthState): boolean {
    const { identity, address } = this.options.active;
    const context = this.options.resolveSessionContext(session);
    if (
      !identity ||
      'authentication' in identity ||
      !context ||
      identity.issuer !== context.issuer ||
      session._tag !== 'signedIn' ||
      session.subject !== identity.subject ||
      session.profile?.product !== 'enterprise' ||
      session.profile.profileId !== identity.productProfileId
    )
      return false;
    try {
      return address === this.enterpriseAddress(context);
    } catch {
      return false;
    }
  }

  private enterpriseAddress(context: AccountSessionContext): string {
    const address = context.enterpriseApiBaseUrl;
    if (!address) throw new AccountError('unavailable');
    return normalizeEnterpriseAddress(address);
  }

  private updateCloudSession(session: AuthState, patch?: Partial<AccountState>): void {
    if (this.state.privateAddress) return;
    const context = this.options.resolveSessionContext(session);
    // Community data is signed in only by a community session; an organization session left by a
    // failed enterprise sign-in does not count.
    const matchesProfile = this.state.isEnterprise
      ? this.matchesCloudProfile(session)
      : session._tag === 'signedIn' && session.profile?.product === 'cloud' && context !== null;
    const needsSignIn = patch?.needsSignIn ?? this.state.needsSignIn;
    const isSignedIn =
      session._tag === 'signedIn' && matchesProfile && !needsSignIn && !this.isCloudSessionClosing;
    if (!isSignedIn) this.hasInteractiveCloudSignIn = false;
    this.update({
      ...patch,
      isSignedIn,
      region: isSignedIn ? context?.region : undefined,
      name: isSignedIn ? (session.account?.displayName ?? session.name) : undefined,
      maskedIdentifier: isSignedIn ? session.account?.maskedIdentifier : undefined,
      // Only completed sign-in admission can clear a rejection; SDK notifications cannot.
      ...(this.state.isEnterprise && !matchesProfile && { needsSignIn: true }),
    });
  }

  private assertCloudSession(session: AuthState): void {
    if (this.state.needsSignIn || !this.matchesCloudProfile(session))
      throw new AccountError('rejected');
  }

  private async signInPrivate({
    address,
    username,
    password,
  }: PrivatePasswordSignIn): Promise<boolean> {
    const enterpriseAddress = normalizeEnterpriseAddress(address);
    if (!username.trim() || !password) throw new AccountError('credentials');
    return this.admitPrivateSession(
      enterpriseAddress,
      () => this.options.createPrivateApi(enterpriseAddress).signIn(username.trim(), password),
      'credentials',
    );
  }

  /**
   * Opens the deployment's single sign-on page. A server with PKCE returns a code bound to this
   * attempt's challenge; an older server returns the access token itself.
   */
  private async openPrivateSso(address: string): Promise<boolean> {
    const enterpriseAddress = normalizeEnterpriseAddress(address);
    const callback = this.options.privateSsoCallback;
    if (!callback) throw new AccountError('unavailable');
    const api = this.options.createPrivateApi(enterpriseAddress);
    const { sso: protocol } = await this.readSignInMethods(api);
    // The server can stop offering single sign-on after it was reached.
    if (!protocol) throw new AccountError('ssoUnavailable');
    const state = this.options.createSsoState();
    const redirectUri = `${callback}/${state}`;
    const pkce = protocol === 'code' ? await this.options.createPkceChallenge() : undefined;
    const redirects: SignInRedirects = {
      routed: false,
      privateSso: { state, address: enterpriseAddress, redirectUri, codeVerifier: pkce?.verifier },
    };
    this.redirects = redirects;
    const url = pkce
      ? api.codeSsoUrl({ redirectUri, state, codeChallenge: pkce.challenge })
      : api.tokenSsoUrl(redirectUri);
    const result = await this.options.openBrowser(url, redirectUri);
    if (!result) return false;
    const stayed = await this.finishRedirect(redirects, result);
    return stayed && !redirects.routed;
  }

  private isPrivateSsoCallback(url: string): boolean {
    const callback = this.options.privateSsoCallback;
    return callback !== undefined && url.startsWith(`${callback}/`);
  }

  /** A fragment the auth browser carried over from a sign-in page is not part of the callback. */
  private parsePrivateSsoCallback(url: string): { state: string; params: URLSearchParams } {
    const [rest] = url.slice(this.options.privateSsoCallback!.length + 1).split('#', 1);
    const queryAt = rest.indexOf('?');
    if (queryAt === -1) return { state: rest, params: new URLSearchParams() };
    return {
      state: rest.slice(0, queryAt),
      params: new URLSearchParams(rest.slice(queryAt + 1)),
    };
  }

  /**
   * Redeems the callback the open attempt expects: a code carries the same state in its query and
   * is exchanged with this attempt's verifier; a token never stands in for a code. A callback that
   * reports an error is refused even when it also carries a code or token.
   */
  private async completePrivateSso(redirects: SignInRedirects, url: string): Promise<boolean> {
    const pending = redirects.privateSso;
    const { state, params } = this.parsePrivateSsoCallback(url);
    if (!pending || state !== pending.state) throw new AccountError('rejected');
    // This callback ends the attempt; its verifier is not kept for another one.
    delete redirects.privateSso;
    if (params.has('error')) throw new AccountError('rejected');
    const { address, codeVerifier, redirectUri } = pending;
    if (codeVerifier) {
      const code = params.get('code');
      if (!code || params.get('state') !== state) throw new AccountError('rejected');
      return this.admitPrivateSession(
        address,
        () =>
          this.options
            .createPrivateApi(address)
            .exchangeSsoCode({ code, state, redirectUri, codeVerifier }),
        'rejected',
      );
    }
    const token = params.get('token');
    if (!token) throw new AccountError('rejected');
    return this.admitPrivateSession(
      address,
      async () => ({ accessToken: token, refreshToken: null, serverUniqueId: null }),
      'rejected',
    );
  }

  /**
   * Verifies a private token against the server's user and identity, stores it for that data
   * profile and opens the profile. Password and single sign-on reach the same profile.
   */
  private async admitPrivateSession(
    enterpriseAddress: string,
    obtainTokens: () => Promise<PrivateTokens>,
    refusal: 'credentials' | 'rejected',
  ): Promise<boolean> {
    try {
      const tokens = await obtainTokens();
      const api = this.options.createApi(enterpriseAddress, {
        getProductToken: async () => tokens.accessToken,
      });
      const user = PrivateUserSchema.safeParse(await api.getUser());
      const server = ServerIdentitySchema.safeParse(await api.getConfiguration());
      if (!user.success) throw new AccountError('response', { cause: user.error });
      if (!server.success) throw new AccountError('response', { cause: server.error });
      if (
        (tokens.user && user.data.id !== tokens.user.id) ||
        (tokens.serverUniqueId && tokens.serverUniqueId !== server.data.serverUniqueId)
      )
        throw new AccountError('rejected');
      const profile = this.options.profiles.resolve(
        {
          authentication: 'password',
          deployment: server.data.serverUniqueId,
          subject: user.data.id,
        },
        enterpriseAddress,
      );
      const credentials: PrivateCredentials = {
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        serverUniqueId: server.data.serverUniqueId,
        user: user.data,
      };
      // Reauthentication wins over any rotation started by this profile's previous session.
      if (profile.id === this.options.active.id) {
        this.isPrivateSessionClosed = true;
        this.credentialRevision++;
        this.update({ isSignedIn: false });
      }
      await this.privateRefresh?.catch(() => {});
      await this.options.credentials.write(profile.id, JSON.stringify(credentials));
      this.dismissPrompt();
      if (profile.id === this.options.active.id) {
        // The open deployment signed in again: keep the running profile instead of reloading.
        this.sessionRevision++;
        this.privateCredentials = Promise.resolve(credentials);
        this.isPrivateSessionClosed = false;
        this.update({
          needsSignIn: false,
          isRestoringSession: false,
          isSignedIn: true,
          name: user.data.username ?? undefined,
          privateUsername: user.data.username || undefined,
        });
        return true;
      }
      await this.open(profile);
      return false;
    } catch (error) {
      if (error instanceof AccountError) throw error;
      if (isAuthenticationRejection(error)) throw new AccountError(refusal, { cause: error });
      if (isConnectionFailure(error)) throw new AccountError('connection', { cause: error });
      throw error;
    }
  }

  private readPrivateCredentials(): Promise<PrivateCredentials> {
    if (this.isPrivateSessionClosed) return Promise.reject(new AccountError('rejected'));
    this.privateCredentials ??= this.options.credentials
      .read(this.options.active.id)
      .then((raw) => {
        let value: unknown;
        try {
          value = raw ? JSON.parse(raw) : null;
        } catch {
          throw new AccountError('rejected');
        }
        const parsed = PrivateCredentialsSchema.safeParse(value);
        const identity = this.options.active.identity;
        if (
          !parsed.success ||
          !identity ||
          parsed.data.user.id !== identity.subject ||
          parsed.data.serverUniqueId !== identity.deployment
        )
          throw new AccountError('rejected');
        return parsed.data;
      });
    return this.privateCredentials;
  }

  private async refreshPrivateCredentials(rejectedToken: string): Promise<string> {
    const revision = this.credentialRevision;
    const current = await this.readPrivateCredentials();
    if (current.accessToken !== rejectedToken) return current.accessToken;
    if (!current.refreshToken) throw new AccountError('rejected');
    const refreshed = await this.options
      .createPrivateApi(this.state.privateAddress!)
      .refresh(current.refreshToken);
    if (
      this.isPrivateSessionClosed ||
      revision !== this.credentialRevision ||
      refreshed.user.id !== current.user.id ||
      (refreshed.serverUniqueId && refreshed.serverUniqueId !== current.serverUniqueId)
    )
      throw new AccountError('rejected');
    const credentials: PrivateCredentials = {
      ...refreshed,
      refreshToken: refreshed.refreshToken ?? current.refreshToken,
      serverUniqueId: current.serverUniqueId,
    };
    await this.options.credentials.write(this.options.active.id, JSON.stringify(credentials));
    this.privateCredentials = Promise.resolve(credentials);
    return credentials.accessToken;
  }

  private async open(profile: ActiveProfile): Promise<void> {
    this.options.profiles.setActive(profile);
    await this.options.reload();
  }

  private requirePortal(): Portal {
    if (!this.portal) throw new AccountError('unavailable');
    return this.portal;
  }

  private async busy<T>(work: () => Promise<T>): Promise<T | undefined> {
    if (this.state.isBusy) return undefined;
    this.update({ isBusy: true });
    try {
      return await work();
    } finally {
      this.update({ isBusy: false });
    }
  }

  private update(patch: Partial<AccountState>): void {
    this.state = { ...this.state, ...patch };
    this.changes.fire();
  }
}

/** Only transport failures justify asking the user to check connectivity. */
function isConnectionFailure(error: unknown): boolean {
  if (isHttpError(error))
    return error.kind === 'network' || error.kind === 'timeout' || error.kind === 'http';
  return isPortalError(error) && error.code === 'network_error';
}
