import { ConversationReadError } from '../conversationState';

export const MAX_VERSION_EXPIRED_RETRIES = 3;

export function isVersionExpiredError(error: unknown): boolean {
  return error instanceof ConversationReadError && error.failure.code === 'version-expired';
}

export function waitWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return Promise.reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export async function retryOnVersionExpired<T>(
  signal: AbortSignal,
  work: (attempt: number) => Promise<T>,
  maxRetries = MAX_VERSION_EXPIRED_RETRIES,
): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await work(attempt);
    } catch (error) {
      if (attempt >= maxRetries || signal.aborted || !isVersionExpiredError(error)) {
        throw error;
      }
      await waitWithAbort(Math.min(500, 100 * (attempt + 1)), signal);
    }
  }
}
