import type {
  ProviderAccountBalance,
  ProviderAccountCapabilities,
} from '@/shared/contracts/providerAccounts';
import type { ProviderSettings } from '@/shared/data/types/provider';

import type { StoredProviderAccount } from './providerAccountStorage';
import type { ProviderOauthApplication, ProviderOauthClient } from './providerOauth';

export type ProviderAccountConnection = {
  oauth: ProviderOauthClient;
  application: ProviderOauthApplication;
  issuer?: string;
};
/** Stored provider facts that select a user-configured identity provider. */
export type ProviderAccountSettings = Pick<ProviderSettings, 'oidc'>;

/** Vendor behavior only. The runtime owns attempts, stored grants, refresh and logout ordering. */
export type ProviderAccountDefinition = {
  /** Registry preset identity; installed copies resolve through presetProviderId. */
  id: string;
  /** The access token authenticates model requests, so callers can ask the runtime for it. */
  session?: boolean;
  getApiKeys?(token: string, signal: AbortSignal): Promise<string[]>;
  getBalance?(token: string, signal: AbortSignal): Promise<ProviderAccountBalance>;
  getProfile?(
    token: string,
    signal: AbortSignal,
  ): Promise<{ displayName: string | null; email: string | null }>;
} & (
  | {
      oauth: ProviderOauthClient;
      /** The desktop app's registered client and callback; development builds cannot complete sign-in. */
      application: ProviderOauthApplication;
    }
  | {
      readonly redirectUrl: string | undefined;
      connect(
        settings: ProviderAccountSettings,
        signal: AbortSignal,
      ): Promise<ProviderAccountConnection>;
      /** A grant never outlives the settings it was issued for. */
      isCurrent(
        account: Pick<StoredProviderAccount, 'application' | 'issuer'>,
        settings: ProviderAccountSettings,
      ): boolean;
    }
);

export function getAccountCapabilities(
  definition: ProviderAccountDefinition | undefined,
): ProviderAccountCapabilities {
  return {
    signIn: !!definition,
    apiKeys: !!definition?.getApiKeys,
    balance: !!definition?.getBalance,
    ...(definition?.session ? { session: true } : {}),
    ...(definition && 'connect' in definition ? { redirectUrl: definition.redirectUrl } : {}),
  };
}
