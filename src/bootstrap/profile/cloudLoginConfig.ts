import type { AccountsPortalError } from '@cherryinternal/accounts-portal/client';

import {
  configOrigin,
  resolveConfigServiceRegion,
} from '@/backend/services/region/configServiceResolve';
import { AccountError } from '@/shared/contracts/account';

/**
 * The account error for an Accounts Portal SDK failure while it asks Config Service for the
 * region: no region or an unavailable service, no answer, or an unusable answer. Other errors pass
 * through unchanged.
 */
export function configServiceFailure(error: unknown): unknown {
  if (!(error instanceof Error) || error.name !== 'AccountsPortalError') return error;
  const { code, status } = error as AccountsPortalError;
  return new AccountError(
    code === 'region_unavailable' || status === 503
      ? 'unavailable'
      : code === 'network_error'
        ? 'connection'
        : 'response',
    { cause: error },
  );
}

/** Resolves the regional Cloud catalog origin without creating a login session. */
export async function resolvePublicCatalogOrigin(
  origin: unknown,
  platform: string,
  signal: AbortSignal,
) {
  const service = configOrigin(origin);
  if (!service || (platform !== 'ios' && platform !== 'android'))
    throw new AccountError('unavailable');
  const resolved = await resolveConfigServiceRegion(service, platform, {
    signal,
    timeoutMs: 15_000,
  }).catch((error: unknown) => {
    throw configServiceFailure(error);
  });
  const apiOrigin = configOrigin(resolved.endpoints.cloudApiOrigin);
  if (!apiOrigin) throw new AccountError('unavailable');
  return apiOrigin;
}
