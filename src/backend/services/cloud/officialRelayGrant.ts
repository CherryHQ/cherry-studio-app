import * as z from 'zod';

import { isHttpError } from '@/backend/services/http';
import { RelayAdmissionError } from '@/shared/contracts/relayAdmission';

const cloudOrigins = new Map([
  ['https://cherry-studio-relay.cherryai.com.cn', 'https://cloud.cherryai.com.cn'],
  ['https://cherry-studio-relay.cherryai.com', 'https://cloud.cherryai.com'],
]);

export function officialRelayCloudOrigin(relayOrigin: string): string | undefined {
  return cloudOrigins.get(relayOrigin);
}

export type OfficialRelayGrant = { value: string; signal: AbortSignal };
export type RelayGrantProvider = (
  audience: string,
  rejectedGrant?: string,
) => Promise<OfficialRelayGrant>;

const GrantSchema = z.object({
  grant_type: z.literal('cherry-relay-grant/v1'),
  grant: z
    .string()
    .min(1)
    .max(1024)
    .regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/),
  audience: z.string(),
  expires_at: z.iso.datetime({ offset: true }),
});

export function readOfficialRelayGrant(response: unknown, audience: string) {
  const grant = GrantSchema.safeParse(response);
  if (!grant.success || grant.data.audience !== audience)
    throw new RelayAdmissionError('relay-unavailable');
  const expiresAt = Date.parse(grant.data.expires_at);
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now())
    throw new RelayAdmissionError('relay-unavailable');
  return { value: grant.data.grant, expiresAt };
}

export function relayGrantFailure(error: unknown): RelayAdmissionError {
  if (error instanceof RelayAdmissionError) return error;
  if (isHttpError(error)) {
    if (error.status === 401) return new RelayAdmissionError('relay-sign-in-required');
    if (error.status === 403 && error.code === 'ENTITLEMENT_INACTIVE')
      return new RelayAdmissionError('relay-entitlement-required');
    if (error.status)
      return new RelayAdmissionError(
        'relay-unavailable',
        error.status === 429 || error.status >= 500,
      );
  }
  return new RelayAdmissionError('relay-unavailable', true);
}
