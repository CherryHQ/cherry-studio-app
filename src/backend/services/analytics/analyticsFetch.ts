import { createFetchBridge, isHttpError } from '@/backend/services/http';

export const ANALYTICS_ORIGIN = 'https://analytics.cherry-ai.com';

export function createAnalyticsFetch(): typeof globalThis.fetch {
  const bridge = createFetchBridge({
    assertUrl(value) {
      const url = new URL(value);
      if (
        url.href !== `${ANALYTICS_ORIGIN}/api/events` &&
        url.href !== `${ANALYTICS_ORIGIN}/api/track`
      )
        throw new Error('Unexpected analytics endpoint');
      return url;
    },
    unsupportedMethodError: () => new Error('Unsupported analytics request method'),
    credentials: 'omit',
    maxResponseBytes: 32 * 1024,
  });
  return async (input, init) => {
    try {
      return await bridge(input, init);
    } catch (error) {
      // The SDK retries fetch TypeErrors, but Expo throws an ordinary Error. Keep its
      // backoff, Retry-After and cancellation instead of enabling retryAllErrors.
      if (isHttpError(error) && (error.kind === 'network' || error.kind === 'timeout'))
        throw new TypeError('Analytics fetch failed', { cause: error });
      throw error;
    }
  };
}
