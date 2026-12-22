import type { Provider } from '@/shared/data/types/provider';

export type ProviderAccountIdentity = Pick<Provider, 'id' | 'presetProviderId'>;

/** Mobile capabilities supplied by the registered adapter, independent of the upstream catalog. */
export type ProviderAccountCapabilities = {
  signIn: boolean;
  apiKeys: boolean;
  balance: boolean;
  flow?: 'interactive';
  enterpriseDomain?: boolean;
};

/** Credential-free interaction data; vendor protocol types stay inside the backend. */
export type ProviderSignInEvent =
  | { type: 'device-code'; code: string; url: string }
  | { type: 'browser'; url: string }
  | { type: 'progress' };
export type ProviderSignInPrompt = {
  type: 'enterprise-domain' | 'authorization-code';
  signal?: AbortSignal;
};
export type ProviderSignInInteraction = {
  signal: AbortSignal;
  notify(event: ProviderSignInEvent): void;
  prompt(prompt: ProviderSignInPrompt): Promise<string>;
};

export type ProviderAccountErrorReason =
  | 'unsupported'
  | 'cancelled'
  | 'configuration'
  | 'authorization'
  | 'callback'
  | 'network'
  | 'request'
  | 'storage'
  | 'no-keys';

export const PROVIDER_ACCOUNT_ERROR_CODES = {
  unsupported: 'provider_account_unsupported',
  cancelled: 'provider_account_cancelled',
  configuration: 'provider_account_configuration',
  authorization: 'provider_account_authorization',
  callback: 'provider_account_callback',
  network: 'provider_account_network',
  request: 'provider_account_request',
  storage: 'provider_account_storage',
  'no-keys': 'provider_account_no_keys',
} as const satisfies Record<ProviderAccountErrorReason, string>;

export type ProviderAccountErrorCode =
  (typeof PROVIDER_ACCOUNT_ERROR_CODES)[ProviderAccountErrorReason];

export class ProviderAccountError extends Error {
  constructor(readonly reason: ProviderAccountErrorReason) {
    super(`Provider account operation failed: ${reason}`);
    this.name = 'ProviderAccountError';
  }
}

export function isProviderAccountErrorReason(value: unknown): value is ProviderAccountErrorReason {
  return typeof value === 'string' && Object.hasOwn(PROVIDER_ACCOUNT_ERROR_CODES, value);
}

/** Reads the structured reason from a live or normalized/serialized ProviderAccountError. */
export function readProviderAccountErrorReason(
  error: unknown,
): ProviderAccountErrorReason | undefined {
  if (error instanceof ProviderAccountError) return error.reason;
  if (!error || typeof error !== 'object') return undefined;
  const record = error as { name?: unknown; reason?: unknown };
  return record.name === 'ProviderAccountError' && isProviderAccountErrorReason(record.reason)
    ? record.reason
    : undefined;
}

export function getProviderAccountErrorCode(error: unknown): ProviderAccountErrorCode | undefined {
  const reason = readProviderAccountErrorReason(error);
  return reason ? PROVIDER_ACCOUNT_ERROR_CODES[reason] : undefined;
}

export type ProviderAccountBalance = { amount: number; currency: string };
export type ProviderAccountStatus = {
  signedIn: boolean;
  balance: ProviderAccountBalance | null;
  displayName: string | null;
  email: string | null;
  updatedAt: number | null;
};

export type ProviderAuthorizationRequest = {
  attemptId: string;
  authorizationUrl: string;
  redirectUrl: string;
};

export interface ProviderAccountsModule {
  getCapabilities(provider: ProviderAccountIdentity): ProviderAccountCapabilities;
  getStatus(providerId: string): Promise<ProviderAccountStatus>;
  begin(providerId: string): Promise<ProviderAuthorizationRequest>;
  signIn(providerId: string, interaction: ProviderSignInInteraction): Promise<void>;
  cancel(attemptId: string): Promise<void>;
  receiveRedirect(url: string): Promise<string | null>;
  refresh(providerId: string): Promise<ProviderAccountStatus>;
  logout(providerId: string): Promise<void>;
}
