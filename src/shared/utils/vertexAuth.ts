import { z } from 'zod';

import { ENDPOINT_TYPE, type EndpointType } from '@/shared/data/types/model';
import type { AuthType } from '@/shared/data/types/provider';

export function isVertexProjectEndpoint(
  authType: AuthType | undefined,
  endpointType: EndpointType | null | undefined,
): boolean {
  return authType === 'iam-gcp' && endpointType === ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT;
}

export const VertexAuthFieldsSchema = z.object({
  project: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9:.-]*$/),
  location: z
    .string()
    .trim()
    .regex(/^[a-z][a-z0-9-]*$/),
  clientEmail: z.string().trim().email(),
  privateKey: z
    .string()
    .trim()
    .regex(/^-----BEGIN PRIVATE KEY-----\s+[A-Za-z0-9+/=\s]+\s+-----END PRIVATE KEY-----$/),
});
