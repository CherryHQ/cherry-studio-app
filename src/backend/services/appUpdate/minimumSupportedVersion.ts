import { createMMKV } from 'react-native-mmkv';
import { z } from 'zod';

import { createHttpClient } from '@/backend/services/http';

import { compareReleaseVersions, parseReleaseVersion } from './releaseVersion';

const KEY = 'mobile.minSupportedVersion';
let cachedHttp: ReturnType<typeof createHttpClient> | undefined;
let cachedConfigResponse: z.ZodType<{ configs: Record<string, string | undefined> }> | undefined;

function getHttpClient() {
  cachedHttp ??= createHttpClient({
    baseUrl: 'https://api.cherry-ai.com',
    serviceName: 'AppUpdate',
    operation: 'mobile.configs',
    timeoutMs: 10_000,
  });
  return cachedHttp;
}

function getConfigResponseSchema() {
  cachedConfigResponse ??= z.object({ configs: z.object({ [KEY]: z.string().optional() }) });
  return cachedConfigResponse;
}

export function createMinimumVersionPolicy(installed: string | null, lifetime: AbortSignal) {
  // The native installation and its minimum version are shared across account profiles.
  let store: ReturnType<typeof createMMKV> | undefined;
  const getStore = () => {
    store ??= createMMKV({ id: 'cherry-installation-config' });
    return store;
  };

  async function checkRequiredVersion(): Promise<string | null> {
    if (!installed) return null;
    let minimum: string | undefined;
    try {
      const { data } = await getHttpClient().request<unknown>({
        method: 'GET',
        path: '/api/configs',
        query: { product: 'mobile' },
        credentials: 'omit',
        redirect: 'error',
        maxResponseBytes: 1024 * 1024,
        signal: lifetime,
      });
      lifetime.throwIfAborted();
      minimum = getConfigResponseSchema().parse(data).configs[KEY];
      if (minimum === undefined) {
        getStore().remove(KEY);
      } else {
        parseReleaseVersion(minimum);
        getStore().set(KEY, minimum);
      }
    } catch {
      lifetime.throwIfAborted();
      minimum = getStore().getString(KEY);
    }
    return minimum && compareReleaseVersions(installed, minimum) < 0 ? minimum : null;
  }
  return { checkRequiredVersion };
}
