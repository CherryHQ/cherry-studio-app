import * as z from 'zod';

import {
  configOrigin,
  ConfigServiceHttpsEndpointSchema,
  NetworkRegionSchema,
  requestConfigServiceResolve,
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
  const { data, status } = await requestConfigServiceResolve(service, platform, { signal });
  if (status !== 200) throw new AccountError('response');
  const registration = z
    .object({
      schema_version: z.literal(1),
      requires_region_selection: z.literal(false),
      region: NetworkRegionSchema,
      endpoints: z.object({ cloud_api_origin: ConfigServiceHttpsEndpointSchema }),
    })
    .parse(data);
  const apiOrigin = configOrigin(registration.endpoints.cloud_api_origin);
  if (!apiOrigin) throw new AccountError('unavailable');
  return apiOrigin;
}
