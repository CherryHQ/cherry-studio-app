import {
  type CloudRegion,
  resolveRegion,
  type ResolvedRegion,
} from '@cherryinternal/accounts-portal/client';
import Constants from 'expo-constants';
import * as z from 'zod';

import { createFetchBridge } from '@/backend/services/http';
import { linkAbortSignals } from '@/backend/utils/linkAbortSignals';

export type NetworkRegion = CloudRegion;

export const ConfigServiceHttpsEndpointSchema = z
  .url({ protocol: /^https$/ })
  .refine((value) => {
    try {
      const url = new URL(value);
      return !url.username && !url.password && !url.search && !url.hash;
    } catch {
      return false;
    }
  })
  .transform((value) => value.replace(/\/+$/, ''));

/** Validates and normalizes a bare HTTPS origin with no credentials, path, query, or hash. */
export function configOrigin(value: unknown): string | undefined {
  const parsed = ConfigServiceHttpsEndpointSchema.safeParse(value);
  if (!parsed.success) return undefined;
  const url = new URL(parsed.data);
  return url.pathname === '/' ? url.origin : undefined;
}

/**
 * Resolves this installation's region through the Accounts Portal SDK, which sends Config Service
 * `POST /v1/resolve` the app version and the device's locale signals. The request carries no
 * cookies, rejects redirects and reads at most 32 KiB. Rejects with the SDK's error.
 */
export async function resolveConfigServiceRegion(
  origin: string,
  platform: 'ios' | 'android',
  options: { signal: AbortSignal; timeoutMs: number },
): Promise<ResolvedRegion> {
  const resolveUrl = `${origin}/v1/resolve`;
  const bridge = createFetchBridge({
    assertUrl(value) {
      const url = new URL(value);
      if (url.toString() !== resolveUrl) throw new Error('Config Service URL is not allowed');
      return url;
    },
    unsupportedMethodError: () => new Error('Config Service method is not supported'),
    maxResponseBytes: 32 * 1024,
    timeoutMs: options.timeoutMs,
    credentials: 'omit',
  });
  const appVersion = Constants.expoConfig?.version;
  return resolveRegion({
    client: 'mobile',
    platform,
    configOrigin: origin,
    ...(appVersion ? { appVersion } : {}),
    timeoutMs: options.timeoutMs,
    // The SDK bounds the lookup with its own signal; the caller's signal cancels it too.
    async fetch(input, init) {
      const linked = linkAbortSignals(
        init?.signal ? [init.signal, options.signal] : [options.signal],
      );
      try {
        return await bridge(input, { ...init, signal: linked.signal });
      } finally {
        linked.dispose();
      }
    },
  });
}
