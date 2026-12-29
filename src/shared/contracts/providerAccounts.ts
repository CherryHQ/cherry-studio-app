import type { Provider } from '@/shared/data/types/provider';

export type ProviderAccountIdentity = Pick<Provider, 'id' | 'presetProviderId'>;

/** Mobile capabilities supplied by the registered adapter, independent of the upstream catalog. */
export type ProviderAccountCapabilities = {
  signIn: boolean;
  apiKeys: boolean;
  balance: boolean;
  flow?: 'interactive';
  enterpriseDomain?: boolean;
  /** The signed-in session itself authenticates model requests. */
  session?: boolean;
  /** Shown where the user registers this app with their own identity provider. */
  redirectUrl?: string;
};

export function accountAuthenticatesModels(capabilities?: ProviderAccountCapabilities): boolean {
  return capabilities?.flow === 'interactive' || capabilities?.session === true;
}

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

export const PROVIDER_ACCOUNT_ERROR_REASONS = [
  'unsupported',
  'cancelled',
  'configuration',
  'authorization',
  'callback',
  'discovery',
  'network',
  'request',
  'storage',
  'no-keys',
] as const;

export type ProviderAccountErrorReason = (typeof PROVIDER_ACCOUNT_ERROR_REASONS)[number];

export const PROVIDER_ACCOUNT_ERROR_DETAILS = [
  'aborted',
  'auth_storage',
  'http_cancelled',
  'http_error',
  'http_internal',
  'http_network',
  'http_timeout',
  'invalid_auth_url',
  'invalid_credential_type',
  'invalid_token_response',
  'missing_refresh_token',
  'model_not_in_account',
  'model_not_in_catalog',
  'not_signed_in',
  'oauth_invalid_client',
  'oauth_invalid_grant',
  'oauth_unauthorized_client',
  'provider_mismatch',
  'provider_not_found',
  'sign_in_rejected',
  'stopped',
  'type_error',
  'untrusted_endpoint',
] as const;

export type ProviderAccountErrorDetail = (typeof PROVIDER_ACCOUNT_ERROR_DETAILS)[number];

export type ProviderAccountErrorDiagnostic = {
  detail?: ProviderAccountErrorDetail;
  statusCode?: number;
};

// Keep diagnostic metadata off own properties so equality checks and serialization stay unchanged.
const accountErrorDiagnostics = new WeakMap<ProviderAccountError, ProviderAccountErrorDiagnostic>();

export function readProviderAccountErrorDiagnostic(
  error: unknown,
): ProviderAccountErrorDiagnostic | undefined {
  return error instanceof ProviderAccountError ? accountErrorDiagnostics.get(error) : undefined;
}

export class ProviderAccountError extends Error {
  constructor(
    readonly reason: ProviderAccountErrorReason,
    diagnostic?: ProviderAccountErrorDiagnostic,
  ) {
    super(`Provider account operation failed: ${reason}`);
    this.name = 'ProviderAccountError';
    if (diagnostic) accountErrorDiagnostics.set(this, diagnostic);
  }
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
