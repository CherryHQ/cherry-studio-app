import { AccountsPortalError } from '@cherryinternal/accounts-portal/client';

import {
  configOrigin,
  resolveConfigServiceRegion,
} from '@/backend/services/region/configServiceResolve';
import { AccountError } from '@/shared/contracts/account';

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
    const code = error instanceof AccountsPortalError ? error.code : undefined;
    throw new AccountError(
      code === 'region_unavailable'
        ? 'unavailable'
        : code === 'network_error'
          ? 'connection'
          : 'response',
      { cause: error },
    );
  });
  const apiOrigin = configOrigin(resolved.endpoints.cloudApiOrigin);
  if (!apiOrigin) throw new AccountError('unavailable');
  return apiOrigin;
}
