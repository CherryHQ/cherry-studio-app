import type { AuthState, CompleteSignInOptions } from '@cherryinternal/accounts-portal/client';

import { ProfileRegistry } from '@/backend/data/profile/ProfileRegistry';
import { HttpError } from '@/backend/services/http';
import { AccountError, type AccountSessionContext } from '@/shared/contracts/account';
import {
  type ActiveProfile,
  type EnterpriseIdentity,
  LOCAL_PROFILE,
} from '@/shared/data/activeProfile';

import type { EnterpriseSession } from '../../enterpriseApi';
import { AccountRuntime } from '../AccountRuntime';
import type { PrivateSignInMethods, PrivateSsoExchange } from '../privateAccountApi';

jest.mock('@logger', () => ({
  loggerService: { withContext: () => ({ warn: jest.fn(), error: jest.fn() }) },
}));

type PortalState = AuthState & Partial<AccountSessionContext>;

const enterpriseProfile: ActiveProfile = {
  id: '8a1f4e9c-2b7d-4c1a-9e3f-1d2c3b4a5f60',
  identity: {
    deployment: 'server-1',
    issuer: 'https://auth',
    subject: 'user-1',
    productProfileId: 'org-1',
  },
  address: 'https://cse.example.com',
};

const privateProfile: ActiveProfile = {
  id: '9b2e5f0d-3c8e-4d2b-8f4a-2e3d4c5b6a71',
  identity: { authentication: 'password', deployment: 'server-1', subject: 'user-1' },
  address: 'https://private.example.com/api',
};
const privateCredentials = {
  accessToken: 'private-token',
  refreshToken: 'refresh-1',
  serverUniqueId: 'server-1',
  user: { id: 'user-1', username: 'Ada' },
};

function setup(
  session: PortalState,
  active: ActiveProfile = LOCAL_PROFILE,
  ready = Promise.resolve(),
) {
  let candidateSession = session;
  const identityTokens = { accessToken: 'identity-access-token', idToken: 'identity-id-token' };
  const portal = {
    ready,
    getState: jest.fn(() => session),
    subscribe: jest.fn((_listener: (state: PortalState) => void) => () => {}),
    beginSignIn: jest.fn(async () => ({ url: 'https://portal/sign-in', redirectUri: 'cb://' })),
    completeSignIn: jest.fn(async (_url: string, options?: CompleteSignInOptions) => {
      if (candidateSession._tag !== 'signedIn') throw new Error('Missing callback session');
      await options?.validate?.({
        state: candidateSession,
        getIdentityTokens: async () => identityTokens,
        withIdentityTokens: async (operation) => operation(identityTokens),
        getProductToken: portal.getProductToken,
        getAccount: async () =>
          candidateSession._tag === 'signedIn' ? (candidateSession.account ?? {}) : {},
      });
      session = candidateSession;
      portal.subscribe.mock.calls.at(-1)![0](session);
      return session;
    }),
    getAccount: jest.fn(async () => (session._tag === 'signedIn' ? (session.account ?? {}) : {})),
    getProductToken: jest.fn(async () => 'product-token'),
    getIdentityTokens: jest.fn(async () => ({ accessToken: 'idp-access', idToken: 'idp-id' })),
    listProfiles: jest.fn(async () => ({
      profiles: [
        {
          product: 'enterprise' as const,
          id: 'org-1',
          kind: 'organization' as const,
          displayName: 'Acme',
        },
      ],
      unavailable: [],
    })),
    signOut: jest.fn(async () => ({ revoked: true, loggedOut: true })),
  };
  const options = {
    portal,
    resolveSessionContext: jest.fn((state: AuthState): AccountSessionContext | null => {
      const context = state as PortalState;
      return context.issuer
        ? {
            issuer: context.issuer,
            region: context.region,
            enterpriseApiBaseUrl: context.enterpriseApiBaseUrl,
            cloudApiOrigin: context.cloudApiOrigin,
          }
        : null;
    }),
    active,
    profiles: {
      resolve: jest.fn((_identity: EnterpriseIdentity, _address: string) => enterpriseProfile),
      setActive: jest.fn(),
    },
    prompt: { read: () => false, write: jest.fn() },
    browserSession: (() => {
      let stale = false;
      return {
        isStale: jest.fn(() => stale),
        setStale: jest.fn((value: boolean) => (stale = value)),
      };
    })(),
    createApi: jest.fn((_address?: string, _session?: EnterpriseSession) => ({
      getUser: jest.fn(async () => privateCredentials.user),
      getConfiguration: jest.fn(async () => ({ serverUniqueId: 'server-1' })),
      setupAgent: jest.fn(),
      downloadLibraryItem: jest.fn(),
    })),
    createPrivateApi: jest.fn(() => ({
      signIn: jest.fn(async () => privateCredentials),
      refresh: jest.fn(async () => ({
        ...privateCredentials,
        accessToken: 'rotated-token',
        refreshToken: 'refresh-2',
      })),
      readSignInMethods: jest.fn(async (): Promise<PrivateSignInMethods> => ({
        sso: 'token',
        canUsePassword: true,
      })),
      tokenSsoUrl: jest.fn((redirectUri: string) => `https://sso.example.com/?to=${redirectUri}`),
      codeSsoUrl: jest.fn(
        (input: { redirectUri: string; state: string; codeChallenge: string }) =>
          `https://sso.example.com/start?${new URLSearchParams(input)}`,
      ),
      exchangeSsoCode: jest.fn(async (_input: PrivateSsoExchange) => ({
        ...privateCredentials,
        accessToken: 'code-token',
        refreshToken: 'code-refresh',
      })),
    })),
    credentials: {
      read: jest.fn(async (): Promise<string | null> => JSON.stringify(privateCredentials)),
      write: jest.fn(async (_id: string, _value: string) => {}),
      delete: jest.fn(async (_id: string) => {}),
    },
    openBrowser: jest.fn(async (): Promise<string | null> => 'cb://?code=1'),
    privateSsoCallback: 'cb://auth/private-callback' as string | undefined,
    createSsoState: jest.fn(() => 'state-1'),
    createPkceChallenge: jest.fn(async () => ({
      verifier: 'verifier-1',
      challenge: 'challenge-1',
    })),
    reload: jest.fn(async () => {}),
  };
  return {
    runtime: new AccountRuntime(options),
    options,
    select(next: PortalState) {
      candidateSession = next;
    },
    publish(next: PortalState) {
      session = next;
      portal.subscribe.mock.calls.at(-1)![0](next);
    },
  };
}

const signedIn = (product: 'cloud' | 'enterprise'): Extract<PortalState, { _tag: 'signedIn' }> => ({
  _tag: 'signedIn',
  issuer: 'https://auth',
  enterpriseApiBaseUrl: 'https://cse.example.com',
  cloudApiOrigin: 'https://cloud.example.com',
  subject: 'user-1',
  name: 'Ada',
  profile: { product, profileId: product === 'enterprise' ? 'org-1' : 'me' },
});

describe('AccountRuntime', () => {
  it('can leave a legacy organization when its registration is missing', async () => {
    const { options } = setup({ _tag: 'signedOut' }, enterpriseProfile);
    const runtime = new AccountRuntime({ ...options, portal: null });
    await runtime.signOut();
    expect(options.profiles.setActive).toHaveBeenCalledWith(LOCAL_PROFILE);
  });

  it('keeps local data for a community account without reloading', async () => {
    const { runtime, options } = setup(signedIn('cloud'));
    await expect(runtime.signIn()).resolves.toBe(true);
    expect(options.reload).not.toHaveBeenCalled();
    expect(runtime.getState().hasPrompted).toBe(true);
  });

  it.each([undefined, '', '://invalid'])(
    'signs into a community account without an enterprise address (%s)',
    async (address) => {
      const { runtime, options } = setup({ ...signedIn('cloud'), enterpriseApiBaseUrl: address });
      await expect(runtime.signIn()).resolves.toBe(true);
      expect(runtime.getState().isSignedIn).toBe(true);
      expect(options.createApi).not.toHaveBeenCalled();
    },
  );

  it('reports missing cloud configuration only when cloud sign-in is requested', async () => {
    const { options } = setup({ _tag: 'signedOut' });
    const runtime = new AccountRuntime({ ...options, portal: null });
    await expect(runtime.signIn()).rejects.toMatchObject({ code: 'unavailable' });
    expect(options.openBrowser).not.toHaveBeenCalled();
    expect(options.createPrivateApi).not.toHaveBeenCalled();
    expect(runtime.getState().hasPrompted).toBe(false);
    runtime.dismissPrompt();
    expect(runtime.getState().hasPrompted).toBe(true);
  });

  it('opens the chooser without forcing account authentication when switching spaces', async () => {
    const { runtime, options } = setup(signedIn('cloud'));
    await runtime.switchSpace();
    expect(options.portal.beginSignIn).toHaveBeenCalledWith({
      forceLogin: false,
      keepRegion: true,
    });
    await runtime.signIn();
    expect(options.portal.beginSignIn).toHaveBeenLastCalledWith({
      forceLogin: true,
      keepRegion: true,
    });
  });

  it('restores a cold callback without opening a browser and consumes duplicate delivery once', async () => {
    const { runtime, options } = setup(signedIn('enterprise'));
    await Promise.all([
      runtime.receiveRedirect('cb://?code=1'),
      runtime.receiveRedirect('cb://?code=1'),
    ]);
    await runtime.receiveRedirect('cb://?code=1');
    expect(options.openBrowser).not.toHaveBeenCalled();
    expect(options.portal.beginSignIn).not.toHaveBeenCalled();
    expect(options.portal.completeSignIn).toHaveBeenCalledTimes(1);
    expect(options.reload).toHaveBeenCalledTimes(1);
  });

  it('accepts the browser return when a stale routed callback fails its state check', async () => {
    const { runtime, options } = setup(signedIn('cloud'));
    options.portal.completeSignIn.mockRejectedValueOnce(
      Object.assign(new Error('Stale callback'), {
        name: 'AccountsPortalError',
        code: 'state_mismatch',
      }),
    );
    options.openBrowser.mockImplementationOnce(async () => {
      await expect(runtime.receiveRedirect('cb://?state=old')).rejects.toMatchObject({
        code: 'staleCallback',
        cause: { code: 'state_mismatch' },
      });
      return 'cb://?state=current';
    });

    await expect(runtime.signIn()).resolves.toBe(true);
    expect(options.portal.completeSignIn.mock.calls.map(([url]) => url)).toEqual([
      'cb://?state=old',
      'cb://?state=current',
    ]);
  });

  it('keeps the current callback eligible while multiple stale deliveries are pending', async () => {
    const { runtime, options } = setup(signedIn('cloud'));
    const stale = Object.assign(new Error('Stale callback'), {
      name: 'AccountsPortalError',
      code: 'state_mismatch',
    });
    options.portal.completeSignIn.mockRejectedValueOnce(stale).mockRejectedValueOnce(stale);

    const results = await Promise.allSettled([
      runtime.receiveRedirect('cb://?state=old-first'),
      runtime.receiveRedirect('cb://?state=old-second'),
      runtime.receiveRedirect('cb://?state=current'),
    ]);

    expect(results).toMatchObject([
      { status: 'rejected', reason: { code: 'staleCallback', cause: stale } },
      { status: 'rejected', reason: { code: 'staleCallback', cause: stale } },
      { status: 'fulfilled', value: true },
    ]);
  });

  it('lets the callback route own navigation when the live browser also receives the result', async () => {
    const { runtime, options } = setup(signedIn('cloud'));
    options.openBrowser.mockImplementationOnce(async () => {
      await expect(runtime.receiveRedirect('cb://?code=1')).resolves.toBe(true);
      return 'cb://?code=1';
    });
    await expect(runtime.switchSpace()).resolves.toBe(false);
    expect(options.portal.completeSignIn).toHaveBeenCalledTimes(1);
  });

  it('presents a malformed portal token response as an account response error', async () => {
    const { runtime, options } = setup(signedIn('cloud'));
    const cause = Object.assign(new Error('token response incomplete'), {
      name: 'AccountsPortalError',
      code: 'invalid_response',
    });
    options.portal.completeSignIn.mockRejectedValueOnce(cause);
    await expect(runtime.receiveRedirect('cb://?code=1')).rejects.toMatchObject({
      code: 'response',
      cause,
    });
    expect(options.reload).not.toHaveBeenCalled();
  });

  it('rejects callbacks without a selected space instead of treating them as community', async () => {
    const { runtime, options, select } = setup(signedIn('cloud'));
    select({ _tag: 'signedIn', subject: 'user-2', name: undefined, profile: undefined });
    await expect(runtime.receiveRedirect('cb://?code=1')).rejects.toMatchObject({
      code: 'rejected',
    });
    expect(options.portal.getState()).toEqual(signedIn('cloud'));
    expect(options.profiles.setActive).not.toHaveBeenCalled();
  });

  it('keeps the account visible without a display name and never substitutes the raw username', async () => {
    const { runtime } = setup({
      ...signedIn('cloud'),
      name: undefined,
      account: { username: '+8613800008000', maskedIdentifier: '+861****8000' },
    });
    await runtime.verify();
    expect(runtime.getState()).toMatchObject({
      isSignedIn: true,
      name: undefined,
      maskedIdentifier: '+861****8000',
    });
  });

  it('reuses organization data through A → B → A → community without creating community profiles', async () => {
    let stored: string | undefined;
    const ids = ['8a1f4e9c-2b7d-4c1a-9e3f-1d2c3b4a5f60', '9b2e5f0d-3c8e-4d2b-8f4a-2e3d4c5b6a71'];
    const createId = jest.fn(() => ids.shift()!);
    const registry = new ProfileRegistry(
      {
        read: () => stored,
        write: (value) => {
          stored = value;
        },
      },
      createId,
    );
    const visited: string[] = [];
    for (const selected of [
      signedIn('enterprise'),
      {
        ...signedIn('enterprise'),
        profile: { product: 'enterprise' as const, profileId: 'org-2' },
      },
      signedIn('enterprise'),
      signedIn('cloud'),
    ]) {
      const { options } = setup(selected, registry.getActive());
      const runtime = new AccountRuntime({ ...options, profiles: registry });
      await runtime.switchSpace();
      visited.push(registry.getActive().id);
    }
    expect(visited).toEqual([
      '8a1f4e9c-2b7d-4c1a-9e3f-1d2c3b4a5f60',
      '9b2e5f0d-3c8e-4d2b-8f4a-2e3d4c5b6a71',
      '8a1f4e9c-2b7d-4c1a-9e3f-1d2c3b4a5f60',
      'local',
    ]);
    expect(createId).toHaveBeenCalledTimes(2);
  });

  it('shows community data as signed in only for a community session', async () => {
    const community = setup(signedIn('cloud'));
    await community.runtime.verify();
    expect(community.runtime.getState()).toMatchObject({ isSignedIn: true, name: 'Ada' });
    // An organization session whose enterprise sign-in did not finish is not a community login.
    const organization = setup(signedIn('enterprise'));
    await organization.runtime.verify();
    expect(organization.runtime.getState()).toMatchObject({
      isSignedIn: false,
      needsSignIn: false,
      name: undefined,
    });
  });

  it('opens the cloud enterprise profile using the session service address', async () => {
    const { runtime, options } = setup(signedIn('enterprise'));
    await expect(runtime.signIn()).resolves.toBe(false);
    expect(options.profiles.resolve).toHaveBeenCalledWith(
      {
        deployment: 'server-1',
        issuer: 'https://auth',
        subject: 'user-1',
        productProfileId: 'org-1',
      },
      'https://cse.example.com',
      'Acme',
    );
    expect(options.profiles.setActive).toHaveBeenCalledWith(enterpriseProfile);
    expect(options.reload).toHaveBeenCalled();
  });

  it('asks the portal who signs in when the installation already holds a cloud session', async () => {
    const signedOut = setup({ _tag: 'signedOut' });
    signedOut.select(signedIn('cloud'));
    await signedOut.runtime.signIn();
    expect(signedOut.options.portal.beginSignIn).toHaveBeenCalledWith({
      forceLogin: false,
      keepRegion: false,
    });
    // Otherwise the remembered browser session returns at once and switching is impossible.
    const switching = setup(signedIn('cloud'));
    await switching.runtime.signIn();
    expect(switching.options.portal.beginSignIn).toHaveBeenCalledWith({
      forceLogin: true,
      keepRegion: true,
    });
  });

  it('makes the next sign-in ask who signs in when a sign-out could not end the portal session', async () => {
    const { runtime, options, publish } = setup(signedIn('cloud'));
    options.portal.signOut.mockImplementationOnce(async () => {
      publish({ _tag: 'signedOut' });
      return { revoked: false, loggedOut: false };
    });
    options.portal.getState.mockReturnValue({ _tag: 'signedOut' });
    await runtime.signOut();
    await runtime.signIn();
    expect(options.portal.beginSignIn).toHaveBeenLastCalledWith({
      forceLogin: true,
      keepRegion: false,
    });
    // A completed sign-in proves the browser session is current again.
    await runtime.signIn();
    expect(options.portal.beginSignIn).toHaveBeenLastCalledWith({
      forceLogin: false,
      keepRegion: false,
    });
  });

  it('keeps the old session when the target organization cannot be reached', async () => {
    const { runtime, options } = setup(signedIn('enterprise'));
    const api = options.createApi();
    api.getConfiguration.mockRejectedValue(new HttpError('Offline', { kind: 'network' }));
    options.createApi.mockReturnValue(api);
    await expect(runtime.signIn()).rejects.toMatchObject({ code: 'connection' });
    expect(options.portal.signOut).not.toHaveBeenCalled();
    expect(options.reload).not.toHaveBeenCalled();
  });

  it('keeps the open organization usable when signing in again cannot reach its server', async () => {
    const { runtime, options } = setup(signedIn('enterprise'), enterpriseProfile);
    await runtime.verify();
    const api = options.createApi();
    api.getConfiguration.mockRejectedValue(new HttpError('Offline', { kind: 'network' }));
    options.createApi.mockReturnValue(api);
    await expect(runtime.signIn()).rejects.toMatchObject({ code: 'connection' });
    expect(options.portal.signOut).not.toHaveBeenCalled();
    expect(runtime.getState()).toMatchObject({ isSignedIn: true, needsSignIn: false });
  });

  it('keeps the open organization in place when the same identity signs in again', async () => {
    const { runtime, options } = setup(signedIn('enterprise'), enterpriseProfile);
    await runtime.verify();
    await expect(runtime.signIn()).resolves.toBe(true);
    expect(options.reload).not.toHaveBeenCalled();
    expect(runtime.getState()).toMatchObject({ isSignedIn: true, needsSignIn: false });
    await expect(runtime.getProductToken()).resolves.toBe('product-token');
  });

  it.each([401, 403])(
    'ignores a late %s from the previous login but still rejects the current enterprise session',
    async (status) => {
      const { runtime } = setup(signedIn('enterprise'), enterpriseProfile);
      await runtime.verify();
      const previous = runtime.createEnterpriseSession();
      const token = await previous.getProductToken();
      await previous.refuseProductToken(token);
      await expect(runtime.signIn()).resolves.toBe(true);
      const current = runtime.createEnterpriseSession();
      // The login boundary must hold even when the server returns the same token string.
      await expect(current.getProductToken()).resolves.toBe(token);

      if (status === 401) await previous.refuseProductToken(token);
      else previous.reportRejected();

      await expect(previous.getProductToken()).rejects.toMatchObject({ code: 'rejected' });
      expect(runtime.getState()).toMatchObject({ isSignedIn: true, needsSignIn: false });
      await expect(runtime.admit()).resolves.toBeUndefined();

      if (status === 401) await current.refuseProductToken(token);
      else current.reportRejected();
      expect(runtime.getState()).toMatchObject({ isSignedIn: false, needsSignIn: true });
    },
  );

  it.each(['token', 'rejection'] as const)(
    'discards a late product-token %s after the same identity signs in again',
    async (outcome) => {
      const { runtime, options } = setup(signedIn('enterprise'), enterpriseProfile);
      await runtime.verify();
      let finish!: (token: string) => void;
      let fail!: (error: Error) => void;
      let entered!: () => void;
      const started = new Promise<void>((resolve) => {
        entered = resolve;
      });
      options.portal.getProductToken.mockImplementationOnce(() => {
        entered();
        return new Promise((resolve, reject) => {
          finish = resolve;
          fail = reject;
        });
      });
      const pending = runtime.getProductToken();
      const rejection = expect(pending).rejects.toMatchObject({ code: 'rejected' });
      await started;
      await runtime.signIn();
      if (outcome === 'token') finish('old-token');
      else fail(new HttpError('Refused', { kind: 'http', status: 401 }));
      await rejection;
      expect(runtime.getState()).toMatchObject({ isSignedIn: true, needsSignIn: false });
      await expect(runtime.getProductToken()).resolves.toBe('product-token');
    },
  );

  it.each([401, 403])(
    'keeps the same organization blocked after admission returns %s',
    async (status) => {
      const { runtime, options } = setup(signedIn('enterprise'), enterpriseProfile);
      await runtime.verify();
      const api = options.createApi();
      api.getConfiguration.mockRejectedValue(new HttpError('Refused', { kind: 'http', status }));
      options.createApi.mockReturnValue(api);
      await expect(runtime.signIn()).rejects.toMatchObject({ code: 'rejected' });
      expect(runtime.getState()).toMatchObject({ isSignedIn: false, needsSignIn: true });
      await expect(runtime.getProductToken()).rejects.toMatchObject({ code: 'rejected' });
      expect(options.profiles.setActive).not.toHaveBeenCalled();
    },
  );

  it('keeps a refused private user for the password-only sign-in page', async () => {
    const { runtime } = setup({ _tag: 'signedOut' }, privateProfile);
    await runtime.verify();
    runtime.reportRejected();
    expect(runtime.getState()).toMatchObject({
      isSignedIn: false,
      needsSignIn: true,
      name: 'Ada',
      privateUsername: 'Ada',
    });
  });

  it('does not reopen a previously refused organization when reauthentication is offline', async () => {
    const { runtime, options } = setup(signedIn('enterprise'), enterpriseProfile);
    await runtime.verify();
    runtime.reportRejected();
    const api = options.createApi();
    api.getConfiguration.mockRejectedValue(new HttpError('Offline', { kind: 'network' }));
    options.createApi.mockReturnValue(api);
    await expect(runtime.signIn()).rejects.toMatchObject({ code: 'connection' });
    expect(runtime.getState()).toMatchObject({ isSignedIn: false, needsSignIn: true });
  });

  it('does not treat malformed admission as permission to reopen a refused organization', async () => {
    const { runtime, options } = setup(signedIn('enterprise'), enterpriseProfile);
    await runtime.verify();
    runtime.reportRejected();
    const api = options.createApi();
    api.getConfiguration.mockResolvedValue({ serverUniqueId: '' });
    options.createApi.mockReturnValue(api);
    await expect(runtime.signIn()).rejects.toMatchObject({ code: 'response' });
    expect(runtime.getState()).toMatchObject({ isSignedIn: false, needsSignIn: true });
  });

  it('still opens the organization when its display name cannot be read', async () => {
    const { runtime, options } = setup(signedIn('enterprise'));
    options.portal.listProfiles.mockRejectedValueOnce(new Error('offline'));
    await expect(runtime.signIn()).resolves.toBe(false);
    expect(options.profiles.resolve).toHaveBeenCalledWith(
      expect.objectContaining({ productProfileId: 'org-1' }),
      'https://cse.example.com',
    );
    expect(options.reload).toHaveBeenCalled();
  });

  it('returns an enterprise profile to local data when a community account signs in', async () => {
    const { runtime, options } = setup(signedIn('cloud'), enterpriseProfile);
    await runtime.signIn();
    expect(options.profiles.setActive).toHaveBeenCalledWith(LOCAL_PROFILE);
    expect(options.reload).toHaveBeenCalled();
  });

  it('changes nothing when the browser is dismissed', async () => {
    const { runtime, options } = setup(signedIn('cloud'));
    options.openBrowser.mockResolvedValueOnce(null);
    await expect(runtime.signIn()).resolves.toBe(false);
    expect(runtime.getState().hasPrompted).toBe(false);
  });

  it('asks an enterprise profile to sign in again when the restored session is gone', async () => {
    const { runtime } = setup({ _tag: 'signedOut' }, enterpriseProfile);
    await runtime.verify();
    expect(runtime.getState().needsSignIn).toBe(true);
  });

  it('reauthenticates a signed-out enterprise profile in its own region', async () => {
    const { runtime, options, select } = setup({ _tag: 'signedOut' }, enterpriseProfile);
    await runtime.verify();
    select(signedIn('enterprise'));
    await runtime.signIn();
    expect(options.portal.beginSignIn).toHaveBeenCalledWith({ forceLogin: true, keepRegion: true });
  });

  it('waits for cloud hydration before matching the profile or asking the SDK for a token', async () => {
    let restore!: () => void;
    const ready = new Promise<void>((resolve) => {
      restore = resolve;
    });
    const { runtime, options, publish } = setup({ _tag: 'signedOut' }, enterpriseProfile, ready);
    const token = runtime.getProductToken();
    publish({ _tag: 'signedOut' });
    expect(runtime.getState()).toMatchObject({ isRestoringSession: true, needsSignIn: false });
    expect(options.portal.getProductToken).not.toHaveBeenCalled();

    publish(signedIn('enterprise'));
    restore();
    await expect(token).resolves.toBe('product-token');
    expect(runtime.getState()).toMatchObject({
      isRestoringSession: false,
      isSignedIn: true,
      needsSignIn: false,
    });
  });

  it.each(['signed-in', 'signed-out', 'read-error'] as const)(
    'tracks community session restoration until stored credentials settle: %s',
    async (outcome) => {
      let resolve!: () => void;
      let reject!: (error: Error) => void;
      const ready = new Promise<void>((accept, fail) => {
        resolve = accept;
        reject = fail;
      });
      const { runtime, publish } = setup({ _tag: 'signedOut' }, LOCAL_PROFILE, ready);
      expect(runtime.getState()).toMatchObject({
        isRestoringCommunitySession: true,
        isRestoringSession: false,
        isSignedIn: false,
        hasPrompted: false,
      });
      if (outcome === 'signed-in') publish(signedIn('cloud'));
      if (outcome === 'read-error') reject(new Error('Credentials unavailable'));
      else resolve();
      await ready.catch(() => {});
      expect(runtime.getState()).toMatchObject({
        isRestoringCommunitySession: false,
        isSignedIn: outcome === 'signed-in',
        hasPrompted: false,
      });
    },
  );

  it('finishes hydration and blocks enterprise data when restoring the portal fails', async () => {
    const failure = new Error('Secure storage unavailable');
    const { runtime, options } = setup(
      { _tag: 'signedOut' },
      enterpriseProfile,
      Promise.reject(failure),
    );
    await runtime.verify();
    expect(runtime.getState()).toMatchObject({ isRestoringSession: false, needsSignIn: true });
    await expect(runtime.getProductToken()).rejects.toBe(failure);
    expect(options.portal.getProductToken).not.toHaveBeenCalled();
  });

  it.each([
    ['subject', { ...signedIn('enterprise'), subject: 'user-2' }],
    ['issuer', { ...signedIn('enterprise'), issuer: 'https://another.identity.example.com' }],
    [
      'enterprise API',
      { ...signedIn('enterprise'), enterpriseApiBaseUrl: 'https://another.enterprise.example.com' },
    ],
    [
      'organization',
      {
        ...signedIn('enterprise'),
        profile: { product: 'enterprise' as const, profileId: 'org-2' },
      },
    ],
    ['product', { ...signedIn('cloud'), profile: { product: 'cloud', profileId: 'org-1' } }],
    ['signed-out session', { _tag: 'signedOut' }],
  ] as const)(
    'blocks a changed %s in subscriptions, verification and token reads',
    async (_, session) => {
      const { runtime, options, publish } = setup(signedIn('enterprise'), enterpriseProfile);
      await runtime.verify();
      options.portal.getProductToken.mockClear();

      publish(session);
      expect(runtime.getState()).toMatchObject({
        isSignedIn: false,
        needsSignIn: true,
        name: undefined,
      });
      await runtime.verify();
      await expect(runtime.getProductToken()).rejects.toMatchObject({ code: 'rejected' });
      expect(options.portal.getProductToken).not.toHaveBeenCalled();
    },
  );

  it('does not admit a cloud identity restored from another issuer', async () => {
    const { runtime, options } = setup(
      { ...signedIn('enterprise'), issuer: 'https://another-auth' },
      enterpriseProfile,
    );
    await runtime.verify();
    expect(runtime.getState().needsSignIn).toBe(true);
    await expect(runtime.getProductToken()).rejects.toMatchObject({ code: 'rejected' });
    expect(options.portal.getProductToken).not.toHaveBeenCalled();
  });

  it('keeps a matching cloud session usable when its enterprise server is offline', async () => {
    const { runtime, options } = setup(signedIn('enterprise'), enterpriseProfile);
    options.portal.getProductToken.mockRejectedValueOnce(
      new HttpError('Offline', { kind: 'network' }),
    );
    await runtime.verify();
    expect(runtime.getState()).toMatchObject({
      isRestoringSession: false,
      isSignedIn: true,
      needsSignIn: false,
    });
    await expect(runtime.getProductToken()).resolves.toBe('product-token');
  });

  it('keeps the old cloud session usable when another account fails admission', async () => {
    const { runtime, options, select } = setup(signedIn('enterprise'), enterpriseProfile);
    await runtime.verify();
    select({ ...signedIn('enterprise'), subject: 'user-2', name: 'Other' });
    const api = options.createApi();
    api.getConfiguration.mockRejectedValue(new HttpError('Refused', { kind: 'http', status: 403 }));
    options.createApi.mockReturnValue(api);
    await expect(runtime.signIn()).rejects.toMatchObject({ code: 'rejected' });
    expect(runtime.getState()).toMatchObject({
      isBusy: false,
      isSignedIn: true,
      needsSignIn: false,
      name: 'Ada',
    });
    await expect(runtime.getProductToken()).resolves.toBe('product-token');
    expect(options.portal.getState()).toEqual(signedIn('enterprise'));
    expect(options.portal.signOut).not.toHaveBeenCalled();
    expect(options.profiles.setActive).not.toHaveBeenCalled();
  });

  it('keeps the old session when the SDK cannot persist its candidate', async () => {
    const { runtime, options } = setup(signedIn('enterprise'), enterpriseProfile);
    await runtime.verify();
    const failure = new Error('Failed saving the new session');
    options.portal.completeSignIn.mockRejectedValue(failure);
    await expect(runtime.signIn()).rejects.toBe(failure);
    await runtime.verify();
    expect(runtime.getState().needsSignIn).toBe(false);
    await expect(runtime.getProductToken()).resolves.toBe('product-token');
  });

  it('keeps the active enterprise session usable when the browser is dismissed', async () => {
    const { runtime, options } = setup(signedIn('enterprise'), enterpriseProfile);
    await runtime.verify();
    options.openBrowser.mockResolvedValueOnce(null);
    await expect(runtime.signIn()).resolves.toBe(false);
    expect(runtime.getState().needsSignIn).toBe(false);
    await expect(runtime.getProductToken()).resolves.toBe('product-token');
  });

  it.each([
    { subject: 'user-2' },
    { enterpriseApiBaseUrl: 'https://another.enterprise.example.com' },
  ])('drops a product token after the session identity or service changed (%j)', async (change) => {
    const { runtime, options, publish } = setup(signedIn('enterprise'), enterpriseProfile);
    await runtime.verify();
    let finish!: (token: string) => void;
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    options.portal.getProductToken.mockImplementationOnce(() => {
      entered();
      return new Promise((resolve) => {
        finish = resolve;
      });
    });
    const token = runtime.getProductToken();
    const rejection = expect(token).rejects.toMatchObject({ code: 'rejected' });
    await started;
    publish({ ...signedIn('enterprise'), ...change });
    finish('late-token');
    await rejection;
  });

  it('signs into a private deployment without a portal and persists tokens before switching', async () => {
    const { options } = setup({ _tag: 'signedOut' });
    options.profiles.resolve.mockReturnValue(privateProfile);
    const api = options.createPrivateApi();
    options.createPrivateApi.mockReturnValue(api);
    const runtime = new AccountRuntime({ ...options, portal: null });
    expect(runtime.getState()).toMatchObject({
      isRestoringSession: false,
    });
    await runtime.signIn({
      method: 'password',
      address: 'private.example.com/api/',
      username: ' Ada ',
      password: ' secret ',
    });
    expect(api.signIn).toHaveBeenCalledWith('Ada', ' secret ');
    expect(options.createPrivateApi).toHaveBeenLastCalledWith('https://private.example.com/api');
    expect(options.profiles.resolve).toHaveBeenCalledWith(
      privateProfile.identity,
      privateProfile.address,
    );
    expect(options.credentials.write).toHaveBeenCalledWith(
      privateProfile.id,
      JSON.stringify(privateCredentials),
    );
    expect(options.credentials.write.mock.invocationCallOrder[0]).toBeLessThan(
      options.profiles.setActive.mock.invocationCallOrder[0]!,
    );
    expect(options.profiles.setActive).toHaveBeenCalledWith(privateProfile);
    expect(options.openBrowser).not.toHaveBeenCalled();
  });

  it('keeps the active profile and credentials when a private password is rejected', async () => {
    const { runtime, options } = setup({ _tag: 'signedOut' });
    const api = options.createPrivateApi();
    api.signIn.mockRejectedValue(new HttpError('Unauthorized', { kind: 'http', status: 401 }));
    options.createPrivateApi.mockReturnValue(api);
    await expect(
      runtime.signIn({
        method: 'password',
        address: privateProfile.address!,
        username: 'Ada',
        password: 'bad',
      }),
    ).rejects.toMatchObject({ code: 'credentials' });
    expect(options.credentials.write).not.toHaveBeenCalled();
    expect(options.profiles.setActive).not.toHaveBeenCalled();
    expect(options.openBrowser).not.toHaveBeenCalled();
  });

  describe('private single sign-on', () => {
    const callbackUrl = 'cb://auth/private-callback/state-1?token=sso-token';

    it('reads whether a reachable deployment offers single sign-on', async () => {
      const { runtime, options } = setup({ _tag: 'signedOut' });
      await expect(runtime.inspectPrivateServer('private.example.com/api/')).resolves.toEqual({
        address: 'https://private.example.com/api',
        sso: true,
        canUsePassword: true,
      });
      expect(options.createPrivateApi).toHaveBeenLastCalledWith('https://private.example.com/api');

      const api = options.createPrivateApi();
      api.readSignInMethods.mockResolvedValueOnce({ sso: null, canUsePassword: true });
      api.readSignInMethods.mockRejectedValueOnce(new HttpError('Offline', { kind: 'network' }));
      options.createPrivateApi.mockReturnValue(api);
      await expect(runtime.inspectPrivateServer('private.example.com')).resolves.toEqual({
        address: 'https://private.example.com',
        sso: false,
        canUsePassword: true,
      });
      await expect(runtime.inspectPrivateServer('private.example.com')).rejects.toMatchObject({
        code: 'connection',
      });
    });

    it('does not open a browser for a deployment that no longer offers single sign-on', async () => {
      const { runtime, options } = setup({ _tag: 'signedOut' });
      const api = options.createPrivateApi();
      api.readSignInMethods.mockResolvedValueOnce({ sso: null, canUsePassword: true });
      api.readSignInMethods.mockRejectedValueOnce(new HttpError('Offline', { kind: 'network' }));
      options.createPrivateApi.mockReturnValue(api);
      // The server withdrew single sign-on; this is not the app's missing cloud sign-in.
      await expect(
        runtime.signIn({ method: 'sso', address: privateProfile.address! }),
      ).rejects.toMatchObject({ code: 'ssoUnavailable' });
      await expect(
        runtime.signIn({ method: 'sso', address: privateProfile.address! }),
      ).rejects.toMatchObject({ code: 'connection' });
      expect(options.openBrowser).not.toHaveBeenCalled();
    });

    it('offers only single sign-on when the server requires it and the build can open it', async () => {
      const { options } = setup({ _tag: 'signedOut' });
      const api = options.createPrivateApi();
      api.readSignInMethods.mockResolvedValue({ sso: 'code', canUsePassword: false });
      options.createPrivateApi.mockReturnValue(api);
      await expect(
        new AccountRuntime(options).inspectPrivateServer('private.example.com'),
      ).resolves.toEqual({
        address: 'https://private.example.com',
        sso: true,
        canUsePassword: false,
      });
      await expect(
        new AccountRuntime({ ...options, privateSsoCallback: undefined }).inspectPrivateServer(
          'private.example.com',
        ),
      ).resolves.toEqual({
        address: 'https://private.example.com',
        sso: false,
        canUsePassword: true,
      });
    });

    it('offers no single sign-on where the build has no callback', async () => {
      const { options } = setup({ _tag: 'signedOut' });
      const runtime = new AccountRuntime({ ...options, privateSsoCallback: undefined });
      await expect(runtime.inspectPrivateServer('private.example.com')).resolves.toEqual({
        address: 'https://private.example.com',
        sso: false,
        canUsePassword: true,
      });
      await expect(
        runtime.signIn({ method: 'sso', address: 'private.example.com' }),
      ).rejects.toMatchObject({ code: 'unavailable' });
    });

    it('verifies the returned token and opens the same profile as password sign-in', async () => {
      const { options } = setup({ _tag: 'signedOut' });
      options.profiles.resolve.mockReturnValue(privateProfile);
      options.openBrowser.mockResolvedValue(callbackUrl);
      const runtime = new AccountRuntime({ ...options, portal: null });

      await expect(
        runtime.signIn({ method: 'sso', address: 'private.example.com/api' }),
      ).resolves.toBe(false);

      const redirectUri = 'cb://auth/private-callback/state-1';
      expect(options.openBrowser).toHaveBeenCalledWith(
        `https://sso.example.com/?to=${redirectUri}`,
        redirectUri,
      );
      const session = options.createApi.mock.calls.at(-1)![1]!;
      await expect(session.getProductToken()).resolves.toBe('sso-token');
      expect(options.profiles.resolve).toHaveBeenCalledWith(
        privateProfile.identity,
        privateProfile.address,
      );
      expect(options.credentials.write).toHaveBeenCalledWith(
        privateProfile.id,
        JSON.stringify({ ...privateCredentials, accessToken: 'sso-token', refreshToken: null }),
      );
      expect(options.profiles.setActive).toHaveBeenCalledWith(privateProfile);
    });

    it('reads the returned token without a fragment left by the sign-in page', async () => {
      const { options } = setup({ _tag: 'signedOut' });
      options.profiles.resolve.mockReturnValue(privateProfile);
      options.openBrowser.mockResolvedValue(`${callbackUrl}#_=_`);
      const runtime = new AccountRuntime({ ...options, portal: null });

      await expect(
        runtime.signIn({ method: 'sso', address: privateProfile.address! }),
      ).resolves.toBe(false);
      const session = options.createApi.mock.calls.at(-1)![1]!;
      await expect(session.getProductToken()).resolves.toBe('sso-token');
    });

    it('keeps the open private profile when its user signs in again', async () => {
      const { runtime, options } = setup({ _tag: 'signedOut' }, privateProfile);
      options.profiles.resolve.mockReturnValue(privateProfile);
      options.openBrowser.mockResolvedValue(callbackUrl);
      runtime.reportRejected();

      await expect(
        runtime.signIn({ method: 'sso', address: privateProfile.address! }),
      ).resolves.toBe(true);
      expect(options.profiles.setActive).not.toHaveBeenCalled();
      expect(runtime.getState()).toMatchObject({
        needsSignIn: false,
        isSignedIn: true,
        privateUsername: 'Ada',
      });
      await expect(runtime.getProductToken()).resolves.toBe('sso-token');
    });

    it('completes a callback delivered by both the browser and the route once', async () => {
      const { options } = setup({ _tag: 'signedOut' });
      options.profiles.resolve.mockReturnValue(privateProfile);
      let deliver!: (url: string) => void;
      options.openBrowser.mockImplementation(
        () => new Promise<string | null>((resolve) => (deliver = resolve)),
      );
      const runtime = new AccountRuntime({ ...options, portal: null });

      const signIn = runtime.signIn({ method: 'sso', address: privateProfile.address! });
      await new Promise((resolve) => setTimeout(resolve, 0));
      const routed = runtime.receiveRedirect(callbackUrl);
      deliver(callbackUrl);

      await expect(routed).resolves.toBe(false);
      await expect(signIn).resolves.toBe(false);
      expect(options.credentials.write).toHaveBeenCalledTimes(1);
      expect(options.profiles.setActive).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['a forged', 'cb://auth/private-callback/forged?token=attacker-token'],
      ['an earlier attempt’s', 'cb://auth/private-callback/state-0?token=old-token'],
    ])('rejects %s callback without failing the open attempt', async (_case, stray) => {
      const { options } = setup({ _tag: 'signedOut' });
      options.profiles.resolve.mockReturnValue(privateProfile);
      let deliver!: (url: string) => void;
      options.openBrowser.mockImplementation(
        () => new Promise<string | null>((resolve) => (deliver = resolve)),
      );
      const runtime = new AccountRuntime({ ...options, portal: null });

      const signIn = runtime.signIn({ method: 'sso', address: privateProfile.address! });
      await new Promise((resolve) => setTimeout(resolve, 0));
      await expect(runtime.receiveRedirect(stray)).rejects.toMatchObject({ code: 'rejected' });
      deliver(callbackUrl);

      await expect(signIn).resolves.toBe(false);
      const session = options.createApi.mock.calls.at(-1)![1]!;
      await expect(session.getProductToken()).resolves.toBe('sso-token');
      expect(options.credentials.write).toHaveBeenCalledTimes(1);
      expect(options.profiles.setActive).toHaveBeenCalledWith(privateProfile);
    });

    it.each([
      ['another attempt', 'cb://auth/private-callback/state-2?token=sso-token'],
      ['no token', 'cb://auth/private-callback/state-1'],
      [
        'an error beside a token',
        'cb://auth/private-callback/state-1?token=sso-token&error=denied',
      ],
    ])('rejects a callback with %s and keeps the current data', async (_case, url) => {
      const { runtime, options } = setup({ _tag: 'signedOut' });
      options.openBrowser.mockResolvedValue(url);
      await expect(
        runtime.signIn({ method: 'sso', address: privateProfile.address! }),
      ).rejects.toMatchObject({ code: 'rejected' });
      expect(options.credentials.write).not.toHaveBeenCalled();
      expect(options.profiles.setActive).not.toHaveBeenCalled();
    });

    it('rejects a callback without a pending attempt, such as after the app restarted', async () => {
      const { runtime, options } = setup({ _tag: 'signedOut' });
      await expect(runtime.receiveRedirect(callbackUrl)).rejects.toMatchObject({
        code: 'rejected',
      });
      expect(options.credentials.write).not.toHaveBeenCalled();
    });

    it('treats a token the server refuses as a rejected session, not wrong credentials', async () => {
      const { runtime, options } = setup({ _tag: 'signedOut' });
      const api = options.createApi();
      api.getUser.mockRejectedValue(new HttpError('Unauthorized', { kind: 'http', status: 401 }));
      options.createApi.mockReturnValue(api);
      options.openBrowser.mockResolvedValue(callbackUrl);
      await expect(
        runtime.signIn({ method: 'sso', address: privateProfile.address! }),
      ).rejects.toMatchObject({ code: 'rejected' });
      expect(options.credentials.write).not.toHaveBeenCalled();
    });

    it('keeps the current data when the browser is dismissed', async () => {
      const { runtime, options } = setup({ _tag: 'signedOut' });
      options.openBrowser.mockResolvedValue(null);
      await expect(
        runtime.signIn({ method: 'sso', address: privateProfile.address! }),
      ).resolves.toBe(false);
      expect(options.credentials.write).not.toHaveBeenCalled();
      expect(runtime.getState().isBusy).toBe(false);
    });

    describe('with an authorization code', () => {
      const redirectUri = 'cb://auth/private-callback/state-1';
      const codeCallback = `${redirectUri}?code=code-1&state=state-1`;
      const codeSetup = () => {
        const context = setup({ _tag: 'signedOut' });
        const api = context.options.createPrivateApi();
        api.readSignInMethods.mockResolvedValue({ sso: 'code', canUsePassword: true });
        context.options.createPrivateApi.mockReturnValue(api);
        context.options.profiles.resolve.mockReturnValue(privateProfile);
        return {
          ...context,
          api,
          runtime: new AccountRuntime({ ...context.options, portal: null }),
        };
      };

      it('sends the S256 challenge and redeems the code with its verifier', async () => {
        const { runtime, options, api } = codeSetup();
        options.openBrowser.mockResolvedValue(codeCallback);

        await expect(
          runtime.signIn({ method: 'sso', address: 'private.example.com/api' }),
        ).resolves.toBe(false);

        expect(api.codeSsoUrl).toHaveBeenCalledWith({
          redirectUri,
          state: 'state-1',
          codeChallenge: 'challenge-1',
        });
        expect(api.tokenSsoUrl).not.toHaveBeenCalled();
        expect(options.openBrowser).toHaveBeenCalledWith(
          expect.stringContaining('https://sso.example.com/start?'),
          redirectUri,
        );
        expect(String(options.openBrowser.mock.calls[0]).includes('verifier-1')).toBe(false);
        expect(api.exchangeSsoCode).toHaveBeenCalledWith({
          code: 'code-1',
          state: 'state-1',
          redirectUri,
          codeVerifier: 'verifier-1',
        });
        const session = options.createApi.mock.calls.at(-1)![1]!;
        await expect(session.getProductToken()).resolves.toBe('code-token');
        expect(options.credentials.write).toHaveBeenCalledWith(
          privateProfile.id,
          JSON.stringify({
            ...privateCredentials,
            accessToken: 'code-token',
            refreshToken: 'code-refresh',
          }),
        );
        expect(options.profiles.setActive).toHaveBeenCalledWith(privateProfile);
      });

      it('redeems a code delivered by both the browser and the route once', async () => {
        const { runtime, options, api } = codeSetup();
        let deliver!: (url: string) => void;
        options.openBrowser.mockImplementation(
          () => new Promise<string | null>((resolve) => (deliver = resolve)),
        );

        const signIn = runtime.signIn({ method: 'sso', address: privateProfile.address! });
        await new Promise((resolve) => setTimeout(resolve, 0));
        const routed = runtime.receiveRedirect(codeCallback);
        deliver(codeCallback);

        await expect(routed).resolves.toBe(false);
        await expect(signIn).resolves.toBe(false);
        expect(api.exchangeSsoCode).toHaveBeenCalledTimes(1);
        expect(options.credentials.write).toHaveBeenCalledTimes(1);
      });

      it.each([
        ['a fragment left by the sign-in page', `${codeCallback}#_=_`, 'code-1'],
        [
          'a question mark inside its query',
          `${redirectUri}?code=code-1?2&state=state-1`,
          'code-1?2',
        ],
      ])('redeems a callback with %s', async (_case, url, code) => {
        const { runtime, options, api } = codeSetup();
        options.openBrowser.mockResolvedValue(url);
        await expect(
          runtime.signIn({ method: 'sso', address: privateProfile.address! }),
        ).resolves.toBe(false);
        expect(api.exchangeSsoCode).toHaveBeenCalledWith({
          code,
          state: 'state-1',
          redirectUri,
          codeVerifier: 'verifier-1',
        });
        expect(options.profiles.setActive).toHaveBeenCalledWith(privateProfile);
      });

      it.each([
        ['a token instead of a code', `${redirectUri}?token=attacker-token&state=state-1`],
        ['a different state in its query', `${redirectUri}?code=code-1&state=state-2`],
        ['no state in its query', `${redirectUri}?code=code-1`],
        ['an error instead of a code', `${redirectUri}?error=ssoAccessDenied&state=state-1`],
        [
          'an error beside a code',
          `${redirectUri}?code=code-1&error=ssoAccessDenied&state=state-1`,
        ],
      ])('rejects a callback with %s', async (_case, url) => {
        const { runtime, options, api } = codeSetup();
        options.openBrowser.mockResolvedValue(url);
        await expect(
          runtime.signIn({ method: 'sso', address: privateProfile.address! }),
        ).rejects.toMatchObject({ code: 'rejected' });
        expect(api.exchangeSsoCode).not.toHaveBeenCalled();
        expect(options.credentials.write).not.toHaveBeenCalled();
        expect(options.profiles.setActive).not.toHaveBeenCalled();
        // Nothing else observes the verifier, so read the attempt the runtime still holds.
        expect(
          (runtime as unknown as { redirects: { privateSso?: unknown } }).redirects.privateSso,
        ).toBeUndefined();
      });

      it('treats a refused exchange as a rejected sign-in and keeps the current data', async () => {
        const { runtime, options, api } = codeSetup();
        api.exchangeSsoCode.mockRejectedValue(
          new HttpError('Unauthorized', { kind: 'http', status: 401 }),
        );
        options.openBrowser.mockResolvedValue(codeCallback);
        await expect(
          runtime.signIn({ method: 'sso', address: privateProfile.address! }),
        ).rejects.toMatchObject({ code: 'rejected' });
        expect(options.credentials.write).not.toHaveBeenCalled();
        expect(options.profiles.setActive).not.toHaveBeenCalled();
      });

      it('refuses a session whose user differs from the one the exchange named', async () => {
        const { runtime, options, api } = codeSetup();
        api.exchangeSsoCode.mockResolvedValue({
          ...privateCredentials,
          accessToken: 'code-token',
          user: { id: 'user-2', username: 'Eve' },
        });
        options.openBrowser.mockResolvedValue(codeCallback);
        await expect(
          runtime.signIn({ method: 'sso', address: privateProfile.address! }),
        ).rejects.toMatchObject({ code: 'rejected' });
        expect(options.credentials.write).not.toHaveBeenCalled();
      });
    });
  });

  it('restores a private session independently of a signed-out portal, including offline starts', async () => {
    const { runtime, options } = setup({ _tag: 'signedOut' }, privateProfile);
    const api = options.createApi();
    api.getUser.mockRejectedValue(new HttpError('Offline', { kind: 'network' }));
    options.createApi.mockReturnValue(api);
    await runtime.verify();
    options.portal.subscribe.mock.calls[0]![0]({ _tag: 'signedOut' });
    expect(runtime.getState()).toMatchObject({
      isSignedIn: true,
      needsSignIn: false,
      name: 'Ada',
      privateAddress: privateProfile.address,
    });
    expect(await runtime.getProductToken()).toBe('private-token');
    expect(options.portal.getProductToken).not.toHaveBeenCalled();
  });

  it('does not infer a private login name from the user ID', async () => {
    const { runtime, options } = setup({ _tag: 'signedOut' }, privateProfile);
    options.credentials.read.mockResolvedValue(
      JSON.stringify({
        ...privateCredentials,
        user: { id: 'user-1' },
      }),
    );
    const api = options.createApi();
    api.getUser.mockRejectedValue(new HttpError('Offline', { kind: 'network' }));
    options.createApi.mockReturnValue(api);
    await runtime.verify();
    runtime.reportRejected();
    expect(runtime.getState()).toMatchObject({
      privateAddress: privateProfile.address,
      privateUsername: undefined,
      name: undefined,
      needsSignIn: true,
    });
  });

  it.each(['storage', 'reload'] as const)(
    'preserves a private sign-in %s failure instead of calling it a connection error',
    async (step) => {
      const { runtime, options } = setup({ _tag: 'signedOut' });
      options.profiles.resolve.mockReturnValue(privateProfile);
      const failure = new Error(`Failed ${step}`);
      if (step === 'storage') options.credentials.write.mockRejectedValue(failure);
      else options.reload.mockRejectedValue(failure);
      await expect(
        runtime.signIn({
          method: 'password',
          address: privateProfile.address!,
          username: 'Ada',
          password: 'secret',
        }),
      ).rejects.toBe(failure);
    },
  );

  it('keeps private data gated until local credentials match, without waiting for the network', async () => {
    const { runtime, options } = setup({ _tag: 'signedOut' }, privateProfile);
    let restore!: (value: string) => void;
    options.credentials.read.mockReturnValue(
      new Promise((resolve) => {
        restore = resolve;
      }),
    );
    let finishNetwork!: () => void;
    const api = options.createApi();
    api.getUser.mockImplementation(
      () =>
        new Promise((resolve) => {
          finishNetwork = () => resolve(privateCredentials.user);
        }),
    );
    options.createApi.mockReturnValue(api);
    const verification = runtime.verify();
    await options.portal.ready;
    expect(runtime.getState()).toMatchObject({ isRestoringSession: true, isSignedIn: false });
    restore(JSON.stringify(privateCredentials));
    // The local credential read and its verification settle before the blocked network request.
    await runtime.getProductToken();
    expect(runtime.getState()).toMatchObject({ isRestoringSession: false, isSignedIn: true });
    finishNetwork();
    await verification;
  });

  it.each(['missing', 'mismatched', 'storage-error'] as const)(
    'closes private restoration when local credentials are %s',
    async (failure) => {
      const { runtime, options } = setup({ _tag: 'signedOut' }, privateProfile);
      if (failure === 'storage-error')
        options.credentials.read.mockRejectedValue(new Error('Keychain unavailable'));
      else
        options.credentials.read.mockResolvedValue(
          failure === 'missing'
            ? null
            : JSON.stringify({
                ...privateCredentials,
                user: { id: 'other-user' },
              }),
        );
      expect(runtime.getState().isRestoringSession).toBe(true);
      await runtime.verify();
      expect(runtime.getState()).toMatchObject({
        isRestoringSession: false,
        isSignedIn: false,
        needsSignIn: true,
      });
      expect(options.createApi).not.toHaveBeenCalled();
    },
  );

  it('does not let an old credential read close a successfully reauthenticated private session', async () => {
    const { runtime, options } = setup({ _tag: 'signedOut' }, privateProfile);
    let failRead!: (error: Error) => void;
    options.credentials.read.mockReturnValue(
      new Promise((_, reject) => {
        failRead = reject;
      }),
    );
    options.profiles.resolve.mockReturnValue(privateProfile);
    const restoring = runtime.verify();
    await runtime.signIn({
      method: 'password',
      address: privateProfile.address!,
      username: 'Ada',
      password: 'new',
    });
    failRead(new Error('Old storage read failed'));
    await restoring;
    expect(runtime.getState()).toMatchObject({
      isRestoringSession: false,
      isSignedIn: true,
      needsSignIn: false,
    });
    await expect(runtime.getProductToken()).resolves.toBe('private-token');
  });

  it('does not let pending private verification reject a successfully reauthenticated session', async () => {
    const { runtime, options } = setup({ _tag: 'signedOut' }, privateProfile);
    const api = options.createApi(privateProfile.address!, runtime.createEnterpriseSession());
    let fail!: (error: Error) => void;
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    api.getUser.mockImplementationOnce(() => {
      entered();
      return new Promise((_, reject) => {
        fail = reject;
      });
    });
    options.createApi.mockReturnValueOnce(api);
    options.profiles.resolve.mockReturnValue(privateProfile);
    const verifying = runtime.verify();
    await started;
    await runtime.signIn({
      method: 'password',
      address: privateProfile.address!,
      username: 'Ada',
      password: 'new',
    });
    fail(new AccountError('rejected'));
    await verifying;
    expect(runtime.getState()).toMatchObject({ isSignedIn: true, needsSignIn: false });
    await expect(runtime.getProductToken()).resolves.toBe('private-token');
  });

  it('preserves the independent private session after a failed cloud sign-in', async () => {
    const { runtime, options, publish } = setup(signedIn('cloud'), privateProfile);
    await runtime.verify();
    const failure = new Error('Cloud sign-in failed');
    options.portal.completeSignIn.mockImplementation(async () => {
      publish({ ...signedIn('enterprise'), subject: 'user-2' });
      throw failure;
    });
    await expect(runtime.signIn()).rejects.toBe(failure);
    expect(runtime.getState()).toMatchObject({ isSignedIn: true, needsSignIn: false, name: 'Ada' });
    await expect(runtime.getProductToken()).resolves.toBe('private-token');
  });

  it('shares concurrent refreshes and does not rotate again for a late 401 from the old token', async () => {
    const { runtime, options } = setup({ _tag: 'signedOut' }, privateProfile);
    const api = options.createPrivateApi();
    options.createPrivateApi.mockReturnValue(api);
    await Promise.all([
      runtime.refuseProductToken('private-token'),
      runtime.refuseProductToken('private-token'),
    ]);
    await runtime.refuseProductToken('private-token');
    expect(await runtime.getProductToken()).toBe('rotated-token');
    expect(runtime.getState().needsSignIn).toBe(false);
    expect(api.refresh).toHaveBeenCalledTimes(1);
    expect(JSON.parse(options.credentials.write.mock.calls[0]![1])).toMatchObject({
      refreshToken: 'refresh-2',
    });
  });

  it('rejects a rotated identity before it can overwrite stored credentials', async () => {
    const { runtime, options } = setup({ _tag: 'signedOut' }, privateProfile);
    const api = options.createPrivateApi();
    api.refresh.mockResolvedValue({
      ...privateCredentials,
      user: { id: 'someone-else', username: 'Other' },
    });
    options.createPrivateApi.mockReturnValue(api);
    await expect(runtime.refuseProductToken('private-token')).rejects.toMatchObject({
      code: 'rejected',
    });
    expect(options.credentials.write).not.toHaveBeenCalled();
    expect(runtime.getState().needsSignIn).toBe(true);
  });

  it('does not let an in-flight refresh recreate credentials after sign-out', async () => {
    const { runtime, options } = setup({ _tag: 'signedOut' }, privateProfile);
    const api = options.createPrivateApi();
    let finish!: (value: typeof privateCredentials) => void;
    let started!: () => void;
    const pending = new Promise<void>((resolve) => {
      started = resolve;
    });
    api.refresh.mockImplementation(() => {
      started();
      return new Promise((resolve) => {
        finish = resolve;
      });
    });
    options.createPrivateApi.mockReturnValue(api);
    const refresh = runtime.refuseProductToken('private-token');
    const rejection = expect(refresh).rejects.toMatchObject({ code: 'rejected' });
    await pending;
    const signOut = runtime.signOut();
    finish(privateCredentials);
    await Promise.all([rejection, signOut]);
    expect(options.credentials.write).not.toHaveBeenCalled();
    expect(options.credentials.delete).toHaveBeenCalledWith(privateProfile.id);
    expect(options.portal.signOut).not.toHaveBeenCalled();
    expect(options.profiles.setActive).toHaveBeenCalledWith(LOCAL_PROFILE);
  });

  it('asks a cloud session to sign in again when the enterprise server refuses its product token', async () => {
    const { runtime } = setup(signedIn('enterprise'), enterpriseProfile);
    await runtime.verify();
    await runtime.refuseProductToken('product-token');
    expect(runtime.getState().needsSignIn).toBe(true);
    await expect(runtime.getProductToken()).rejects.toMatchObject({ code: 'rejected' });
  });

  it('admits credential use only after restoration, and never for a refused session', async () => {
    const { runtime, options } = setup({ _tag: 'signedOut' }, privateProfile);
    options.credentials.read.mockResolvedValue(null);
    // A missing credential is discovered by restoration; work queued before it must not pass.
    const admission = runtime.admit();
    await runtime.verify();
    await expect(admission).rejects.toMatchObject({ code: 'rejected' });

    const { runtime: restored, options: restoredOptions } = setup(
      { _tag: 'signedOut' },
      privateProfile,
    );
    restoredOptions.profiles.resolve.mockReturnValue(privateProfile);
    await restored.verify();
    await expect(restored.admit()).resolves.toBeUndefined();
    restored.reportRejected();
    await expect(restored.admit()).rejects.toMatchObject({ code: 'rejected' });
    await restored.signIn({
      method: 'password',
      address: privateProfile.address!,
      username: 'Ada',
      password: 'new',
    });
    await expect(restored.admit()).resolves.toBeUndefined();
  });

  it('asks a private account to sign in again when its stored credentials are missing', async () => {
    const { runtime, options } = setup({ _tag: 'signedOut' }, privateProfile);
    options.credentials.read.mockResolvedValue(null);
    await runtime.verify();
    expect(runtime.getState().needsSignIn).toBe(true);
  });

  it('refuses a late 401 once sign-out has started deleting credentials', async () => {
    const { runtime, options } = setup({ _tag: 'signedOut' }, privateProfile);
    await runtime.getProductToken();
    let finishDelete!: () => void;
    let started!: () => void;
    const deleting = new Promise<void>((resolve) => {
      started = resolve;
    });
    options.credentials.delete.mockImplementation(() => {
      started();
      return new Promise<void>((resolve) => {
        finishDelete = resolve;
      });
    });
    const signOut = runtime.signOut();
    await deleting;
    await expect(runtime.refuseProductToken('private-token')).rejects.toMatchObject({
      code: 'rejected',
    });
    finishDelete();
    await signOut;
    expect(options.createPrivateApi).not.toHaveBeenCalled();
    expect(options.credentials.write).not.toHaveBeenCalled();
  });
});

describe('community Cloud identity admission', () => {
  it('publishes the region and Cloud origin from the same selected sign-in', async () => {
    const global = { ...signedIn('cloud'), region: 'GLOBAL' as const };
    const { runtime, options, select } = setup(global);
    await options.portal.ready;
    expect(runtime.getState().region).toBe('GLOBAL');
    expect(runtime.getCommunityIdentity()).toMatchObject({
      region: 'GLOBAL',
      apiOrigin: global.cloudApiOrigin,
    });

    const published: [AccountSessionContext['region'], string | undefined][] = [];
    runtime.subscribe(() => {
      published.push([runtime.getState().region, runtime.getCommunityIdentity()?.apiOrigin]);
    });
    select({
      ...global,
      region: 'CN',
      cloudApiOrigin: 'https://cn.example.com',
      subject: 'cn-user',
    });
    await runtime.signIn();
    expect(published).toContainEqual(['CN', 'https://cn.example.com']);
    for (const [region, apiOrigin] of published) {
      expect(apiOrigin).toBe(region === 'CN' ? 'https://cn.example.com' : global.cloudApiOrigin);
    }

    await runtime.signOut();
    expect(runtime.getState().region).toBeUndefined();
    expect(runtime.getCommunityIdentity()).toBeNull();
  });

  it.each([
    { cloudApiOrigin: 'https://another-cloud.example.com' },
    { cloudApiOrigin: undefined },
    { issuer: 'https://another.identity.example.com' },
  ])(
    'discards credentials when the current session service context changes (%j)',
    async (change) => {
      const { runtime, options, publish } = setup(signedIn('cloud'));
      await options.portal.ready;
      const identity = runtime.getCommunityIdentity()!;
      expect(identity).toMatchObject({
        apiOrigin: 'https://cloud.example.com',
      });
      let finish!: (value: { accessToken: string; idToken: string }) => void;
      options.portal.getIdentityTokens.mockImplementation(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
      const pending = runtime.getCommunityTokens(identity.key);
      const next = { ...signedIn('cloud'), ...change };
      publish(next);
      finish({ accessToken: 'old-access', idToken: 'old-id' });
      await expect(pending).rejects.toMatchObject({ code: 'rejected' });
      expect(runtime.getCommunityIdentity()).toMatchObject({
        apiOrigin: next.cloudApiOrigin,
      });
      expect(runtime.getCommunityIdentity()?.key).not.toBe(identity.key);
    },
  );

  it('discards a token pair returned after the community account changed', async () => {
    const { runtime, options, publish } = setup(signedIn('cloud'));
    await options.portal.ready;
    const identity = runtime.getCommunityIdentity()!;
    let finish!: (value: { accessToken: string; idToken: string }) => void;
    options.portal.getIdentityTokens.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const pending = runtime.getCommunityTokens(identity.key);
    publish({
      ...signedIn('cloud'),
      subject: 'user-2',
      profile: { product: 'cloud', profileId: 'other' },
    });
    finish({ accessToken: 'old-access', idToken: 'old-id' });
    await expect(pending).rejects.toMatchObject({ code: 'rejected' });
    expect(runtime.getCommunityIdentity()?.key).not.toBe(identity.key);
  });

  it('withdraws community identity while sign-out is still contacting the server', async () => {
    const { runtime, options } = setup(signedIn('cloud'));
    await options.portal.ready;
    let finish!: (value: { revoked: boolean; loggedOut: boolean }) => void;
    options.portal.signOut.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const signingOut = runtime.signOut();
    expect(runtime.getCommunityIdentity()).toBeNull();
    finish({ revoked: true, loggedOut: true });
    await signingOut;
    expect(runtime.getCommunityIdentity()).toBeNull();
  });
});

describe('normalized account service admission', () => {
  it('uses normalized service context without prescribing fields on the SDK state', async () => {
    const session = signedIn('enterprise');
    delete session.issuer;
    delete session.enterpriseApiBaseUrl;
    delete session.cloudApiOrigin;
    const { options } = setup(session);
    options.resolveSessionContext.mockReturnValue({
      issuer: 'https://identity.example.com',
      enterpriseApiBaseUrl: 'https://enterprise.example.com/api',
      cloudApiOrigin: undefined,
    });
    const runtime = new AccountRuntime(options);

    await runtime.signIn();

    expect(options.createApi).toHaveBeenCalledWith(
      'https://enterprise.example.com/api',
      expect.anything(),
    );
    expect(options.profiles.resolve).toHaveBeenCalledWith(
      expect.objectContaining({ issuer: 'https://identity.example.com' }),
      'https://enterprise.example.com/api',
    );
  });

  it.each(['https://enterprise.example.com', 'https://another.example.com/api'])(
    'enters the exact enterprise API supplied by the candidate session (%s)',
    async (address) => {
      const { runtime, options, select } = setup(signedIn('enterprise'));
      const issuer = 'https://candidate.identity.example.com';
      select({ ...signedIn('enterprise'), issuer, enterpriseApiBaseUrl: address });
      options.profiles.resolve.mockImplementation((identity, address) => ({
        ...enterpriseProfile,
        identity,
        address,
      }));
      await runtime.signIn();
      expect(options.portal.getProductToken).not.toHaveBeenCalled();
      expect(options.createApi).toHaveBeenCalledWith(address, expect.any(Object));
      expect(options.profiles.setActive).toHaveBeenCalledWith(
        expect.objectContaining({
          identity: expect.objectContaining({ issuer }),
          address,
        }),
      );
      const session = options.createApi.mock.calls[0]![1]!;
      await session.getProductToken();
      expect(options.portal.getProductToken).toHaveBeenCalledWith(address);
    },
  );

  it('rejects a candidate whose service context cannot be resolved', async () => {
    const { runtime, options, select } = setup({ _tag: 'signedOut' });
    select(signedIn('enterprise'));
    options.resolveSessionContext.mockReturnValue(null);
    await expect(runtime.signIn()).rejects.toMatchObject({ code: 'unavailable' });
    expect(options.createApi).not.toHaveBeenCalled();
    expect(options.profiles.setActive).not.toHaveBeenCalled();
  });

  it.each([undefined, ''])(
    'rejects a candidate without an enterprise API (%s)',
    async (address) => {
      const { runtime, options, select } = setup(signedIn('enterprise'));
      select({ ...signedIn('enterprise'), enterpriseApiBaseUrl: address });
      await expect(runtime.signIn()).rejects.toMatchObject({ code: 'unavailable' });
      expect(options.createApi).not.toHaveBeenCalled();
      expect(options.portal.getState()).toEqual(signedIn('enterprise'));
    },
  );

  it('rejects an invalid enterprise API before sending credentials', async () => {
    const { runtime, options } = setup({
      ...signedIn('enterprise'),
      enterpriseApiBaseUrl: 'https://user:password@enterprise.example.com',
    });
    await expect(runtime.signIn()).rejects.toMatchObject({ code: 'address' });
    expect(options.createApi).not.toHaveBeenCalled();
    expect(options.portal.getProductToken).not.toHaveBeenCalled();
  });

  it('refuses a restored session whose enterprise API differs from the open profile', async () => {
    const { runtime, options } = setup(
      { ...signedIn('enterprise'), enterpriseApiBaseUrl: 'https://another.example.com' },
      enterpriseProfile,
    );
    await runtime.verify();
    expect(runtime.getState().needsSignIn).toBe(true);
    await expect(runtime.getProductToken()).rejects.toMatchObject({ code: 'rejected' });
    expect(options.portal.getProductToken).not.toHaveBeenCalled();
  });

  it('never exposes a community identity without a normalized issuer', async () => {
    const { runtime, options } = setup({ ...signedIn('cloud'), issuer: undefined });
    await options.portal.ready;
    expect(runtime.getState().isSignedIn).toBe(false);
    expect(runtime.getCommunityIdentity()).toBeNull();
    await expect(runtime.signIn()).rejects.toMatchObject({ code: 'unavailable' });
  });

  it('marks community identity as justSignedIn only after an interactive sign-in completes without premature emissions', async () => {
    const restored = setup(signedIn('cloud'));
    await restored.options.portal.ready;
    expect(restored.runtime.getCommunityIdentity()?.justSignedIn).toBe(false);

    const interactive = setup({ _tag: 'signedOut' });
    await interactive.options.portal.ready;
    expect(interactive.runtime.getCommunityIdentity()).toBeNull();
    const observedIdentities: ReturnType<typeof interactive.runtime.getCommunityIdentity>[] = [];
    const unsubscribe = interactive.runtime.subscribe(() => {
      observedIdentities.push(interactive.runtime.getCommunityIdentity());
    });
    try {
      interactive.select(signedIn('cloud'));
      await expect(interactive.runtime.signIn()).resolves.toBe(true);
      const signedInIdentities = observedIdentities.filter(
        (entry): entry is NonNullable<typeof entry> => entry !== null,
      );
      expect(signedInIdentities.length).toBeGreaterThanOrEqual(1);
      expect(signedInIdentities.every((entry) => entry.justSignedIn)).toBe(true);
      expect(new Set(signedInIdentities.map((entry) => entry.key)).size).toBe(1);
      expect(interactive.runtime.getCommunityIdentity()?.justSignedIn).toBe(true);
    } finally {
      unsubscribe();
    }
  });

  it('marks community identity as justSignedIn after a cold-start receiveRedirect without premature emissions', async () => {
    const interactive = setup({ _tag: 'signedOut' });
    const observedIdentities: ReturnType<typeof interactive.runtime.getCommunityIdentity>[] = [];
    const unsubscribe = interactive.runtime.subscribe(() => {
      observedIdentities.push(interactive.runtime.getCommunityIdentity());
    });
    try {
      interactive.select(signedIn('cloud'));
      await expect(interactive.runtime.receiveRedirect('cb://?code=1')).resolves.toBe(true);
      const signedInIdentities = observedIdentities.filter(
        (entry): entry is NonNullable<typeof entry> => entry !== null,
      );
      expect(signedInIdentities.length).toBeGreaterThanOrEqual(1);
      expect(signedInIdentities.every((entry) => entry.justSignedIn)).toBe(true);
      expect(new Set(signedInIdentities.map((entry) => entry.key)).size).toBe(1);
      expect(interactive.runtime.getCommunityIdentity()?.justSignedIn).toBe(true);
    } finally {
      unsubscribe();
    }
  });

  it('preserves justSignedIn once when switching from an enterprise profile back to community Cloud', async () => {
    let pending = false;
    const pendingCommunitySignIn = {
      mark: jest.fn(() => {
        pending = true;
      }),
      clear: jest.fn(() => {
        pending = false;
      }),
      consume: jest.fn(() => {
        const current = pending;
        pending = false;
        return current;
      }),
    };

    const failingSwitch = setup(signedIn('cloud'), enterpriseProfile);
    failingSwitch.options.reload.mockRejectedValueOnce(new Error('reload failed'));
    const failingRuntime = new AccountRuntime({
      ...failingSwitch.options,
      pendingCommunitySignIn,
    });
    await expect(failingRuntime.switchSpace()).rejects.toThrow('reload failed');
    expect(pendingCommunitySignIn.mark).toHaveBeenCalledTimes(1);
    expect(pendingCommunitySignIn.clear).toHaveBeenCalledTimes(1);
    expect(pending).toBe(false);

    // Leaving enterprise via signOut does not arm justSignedIn for LOCAL_PROFILE.
    await failingRuntime.signOut();
    expect(pending).toBe(false);

    const switching = setup(signedIn('cloud'), enterpriseProfile);
    const switchingRuntime = new AccountRuntime({
      ...switching.options,
      pendingCommunitySignIn,
    });
    await expect(switchingRuntime.switchSpace()).resolves.toBe(false);
    expect(pendingCommunitySignIn.mark).toHaveBeenCalledTimes(2);
    expect(switching.options.reload).toHaveBeenCalledTimes(1);
    expect(pending).toBe(true);

    // Constructing LOCAL_PROFILE after reload consumes the flag once for that community launch.
    let resolveReady!: () => void;
    const ready = new Promise<void>((resolve) => {
      resolveReady = resolve;
    });
    const localAfterReload = setup(signedIn('cloud'), LOCAL_PROFILE, ready);
    const reloadedRuntime = new AccountRuntime({
      ...localAfterReload.options,
      pendingCommunitySignIn,
    });
    expect(pending).toBe(false);
    resolveReady();
    await ready;
    expect(reloadedRuntime.getCommunityIdentity()?.justSignedIn).toBe(true);

    const coldRestart = setup(signedIn('cloud'), LOCAL_PROFILE);
    const coldRuntime = new AccountRuntime({
      ...coldRestart.options,
      pendingCommunitySignIn,
    });
    await coldRestart.options.portal.ready;
    expect(coldRuntime.getCommunityIdentity()?.justSignedIn).toBe(false);
  });

  it('ignores verify updates while completeCloudSignIn is in progress', async () => {
    const interactive = setup({ _tag: 'signedOut' });
    await interactive.options.portal.ready;
    const { portal } = interactive.options;

    let releaseComplete!: () => void;
    let markEntered!: () => void;
    const completeEntered = new Promise<void>((resolve) => {
      markEntered = resolve;
    });
    const completeHold = new Promise<void>((resolve) => {
      releaseComplete = resolve;
    });

    const cloudSession = signedIn('cloud');
    portal.completeSignIn.mockImplementation(
      async (_url: string, options?: CompleteSignInOptions) => {
        await options?.validate?.({
          state: cloudSession,
          getIdentityTokens: async () => ({ accessToken: 'a', idToken: 'i' }),
          withIdentityTokens: async (operation) => operation({ accessToken: 'a', idToken: 'i' }),
          getProductToken: portal.getProductToken,
          getAccount: async () => ({}),
        });
        interactive.publish(cloudSession);
        markEntered();
        await completeHold;
        return cloudSession;
      },
    );

    const observedIdentities: ReturnType<typeof interactive.runtime.getCommunityIdentity>[] = [];
    const unsubscribe = interactive.runtime.subscribe(() => {
      observedIdentities.push(interactive.runtime.getCommunityIdentity());
    });
    try {
      const signInPromise = interactive.runtime.signIn();
      await completeEntered;

      // Calling verify mid-completeCloudSignIn must not publish portal.getState() with justSignedIn: false.
      await interactive.runtime.verify();
      expect(interactive.runtime.getCommunityIdentity()).toBeNull();
      expect(observedIdentities.filter((entry) => entry !== null)).toEqual([]);

      releaseComplete();
      await expect(signInPromise).resolves.toBe(true);
      const signedInIdentities = observedIdentities.filter(
        (entry): entry is NonNullable<typeof entry> => entry !== null,
      );
      expect(signedInIdentities.length).toBeGreaterThanOrEqual(1);
      expect(signedInIdentities.every((entry) => entry.justSignedIn)).toBe(true);
    } finally {
      releaseComplete();
      unsubscribe();
    }

    // An in-flight verify resuming from portal.getAccount() after a replacement sign-in starts
    // must also be discarded rather than flipping the outgoing profile prematurely.
    let resolveAccount!: (value: Record<string, unknown>) => void;
    let markAccountCalled!: () => void;
    const accountCalled = new Promise<void>((resolve) => {
      markAccountCalled = resolve;
    });
    const switching = setup(signedIn('enterprise'), enterpriseProfile);
    await switching.options.portal.ready;
    switching.options.portal.getAccount.mockImplementationOnce(() => {
      markAccountCalled();
      return new Promise((resolve) => {
        resolveAccount = resolve;
      });
    });

    let holdNextComplete!: () => void;
    let markNextEntered!: () => void;
    const nextEntered = new Promise<void>((resolve) => {
      markNextEntered = resolve;
    });
    const nextHold = new Promise<void>((resolve) => {
      holdNextComplete = resolve;
    });
    switching.options.portal.completeSignIn.mockImplementationOnce(async () => {
      markNextEntered();
      await nextHold;
      return signedIn('cloud');
    });

    const verifying = switching.runtime.verify();
    await accountCalled;

    const redirectPromise = switching.runtime.receiveRedirect('cb://?code=2');
    await nextEntered;

    switching.publish({ _tag: 'signedOut' });
    resolveAccount({});
    await verifying;
    expect(switching.runtime.getState().needsSignIn).toBe(false);

    holdNextComplete();
    await redirectPromise.catch(() => {});
  });

  it('preserves a restored session when portal.ready resolves during a failing completeCloudSignIn', async () => {
    let resolveReady!: () => void;
    const ready = new Promise<void>((resolve) => {
      resolveReady = resolve;
    });
    const restoring = setup(signedIn('cloud'), LOCAL_PROFILE, ready);

    let rejectComplete!: (error: Error) => void;
    let markEntered!: () => void;
    const enteredComplete = new Promise<void>((resolve) => {
      markEntered = resolve;
    });
    restoring.options.portal.completeSignIn.mockImplementationOnce(async () => {
      markEntered();
      return new Promise((_, reject) => {
        rejectComplete = reject;
      });
    });

    const redirectPromise = restoring.runtime.receiveRedirect('cb://?code=1');
    await enteredComplete;

    resolveReady();
    await ready;
    await Promise.resolve();

    rejectComplete(new Error('network down'));
    await expect(redirectPromise).rejects.toThrow('network down');

    expect(restoring.runtime.getState()).toMatchObject({
      isSignedIn: true,
      isRestoringSession: false,
      isRestoringCommunitySession: false,
    });
    expect(restoring.runtime.getCommunityIdentity()?.justSignedIn).toBe(false);
  });
});
