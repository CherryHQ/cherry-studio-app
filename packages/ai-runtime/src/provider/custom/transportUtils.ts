import type { ImageModelV3File } from '@ai-sdk/provider';

export function isDataUrl(value: string): boolean {
  return value.startsWith('data:') && value.includes(',');
}

/**
 * Shared building blocks for transports / image-model adapters.
 *
 *   - `createAbortError` synthesizes the standard `AbortError` shape callers
 *     downstream key off (`error.name === 'AbortError'`).
 *   - `waitWithSignal` is the abort-aware sleep every async-polling transport
 *     needs between attempts.
 *   - `uint8ToBase64` and `fileToDataUrl` are the AI SDK `ImageModelV3File`
 *     → wire-format (data URL) bridge — vendors that take base64 / data
 *     URLs as their `image` body field call this on `options.files[0]`.
 *
 * These all started as per-file copies inside modelscope / ppio / silicon
 * / aihubmixFlux transports; consolidating here avoids three more
 * `function uint8ToBase64()` declarations when the next async vendor lands.
 */

export function createAbortError(message: string): Error {
  const error = new Error(message);
  error.name = 'AbortError';
  return error;
}

/**
 * Whether an HTTP error status should end a poll loop immediately. A 4xx
 * client error (bad request, auth, not-found) won't fix itself on retry, so
 * it's terminal. 5xx server errors and 429 rate-limits are transient — a poll
 * GET that hits one should retry rather than kill an otherwise-healthy task.
 */
export function isTerminalHttpStatus(status: number): boolean {
  return status >= 400 && status < 500 && status !== 429;
}

export function waitWithSignal(delayMs: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(createAbortError('Task polling aborted'));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, delayMs);
    const onAbort = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      reject(createAbortError('Task polling aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** Polls vendor tasks with separate budgets for pending responses and transient failures. */
export async function pollImageTask<TResult>(
  {
    interval,
    maxAttempts = 120,
    signal,
  }: {
    interval?: number;
    maxAttempts?: number;
    signal?: AbortSignal;
  },
  readStatus: (signal: AbortSignal | undefined) => Promise<TResult>,
  isComplete: (result: TResult) => boolean,
  isTerminalError: (error: unknown) => boolean,
): Promise<TResult> {
  let attempts = 0;
  let transientRetries = 0;
  const startTime = Date.now();
  const wait = () =>
    waitWithSignal(interval ?? (Date.now() - startTime < 60_000 ? 3_000 : 10_000), signal);

  while (attempts < maxAttempts) {
    if (signal?.aborted) throw createAbortError('Task polling aborted');
    try {
      const result = await readStatus(signal);
      transientRetries = 0;
      if (isComplete(result)) return result;
    } catch (error) {
      if (signal?.aborted || (error instanceof Error && error.name === 'AbortError')) {
        throw createAbortError('Task polling aborted');
      }
      if (isTerminalError(error)) throw error;
      transientRetries++;
      if (transientRetries >= 10) {
        throw error instanceof Error ? error : new Error(String(error));
      }
      await wait();
      continue;
    }
    await wait();
    attempts++;
  }

  throw new Error('Task polling timeout');
}

/** Reads the response within the vendor request's deadline. */
export function createImageRequestDeadline(
  externalSignal: AbortSignal | undefined,
  timeout: number,
  provider: string,
) {
  const controller = new AbortController();
  let externallyAborted = false;
  const timer = setTimeout(() => controller.abort(), timeout);
  const onExternalAbort = () => {
    externallyAborted = true;
    controller.abort();
  };
  if (externalSignal?.aborted) onExternalAbort();
  else externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

  return {
    signal: controller.signal,
    async readJson<TResult>(
      request: () => Promise<Response>,
      HttpError: new (message: string, statusCode: number) => Error,
      readError?: (response: Response) => Promise<string>,
    ): Promise<TResult> {
      try {
        const response = await request();
        if (!response.ok) {
          const message = readError
            ? await readError(response)
            : (await response.text().catch(() => '')).slice(0, 500);
          throw new HttpError(
            `${provider} API error: ${response.status} - ${message}`,
            response.status,
          );
        }
        return (await response.json()) as TResult;
      } catch (error) {
        if (!(error instanceof Error) || error.name !== 'AbortError') throw error;
        if (externallyAborted) throw createAbortError(`${provider} API request aborted`);
        throw new Error(`${provider} API request timeout after ${timeout / 1000}s`, {
          cause: error,
        });
      } finally {
        clearTimeout(timer);
        externalSignal?.removeEventListener('abort', onExternalAbort);
      }
    },
  };
}

export function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/**
 * Normalize an AI SDK `ImageModelV3File` into a `data:` / `https?:` URL
 * vendors accept on body fields like `image` / `image_url` / `input_image`.
 *
 * - `type: 'url'` → pass the URL through unchanged.
 * - `data: string` that's already a data URL → unchanged.
 * - `data: string` (assumed raw base64) → wrap with the supplied mediaType.
 * - `data: Uint8Array` → encode to base64 and wrap.
 */
export function fileToDataUrl(file: ImageModelV3File): string {
  if (file.type === 'url') return file.url;
  if (typeof file.data === 'string') {
    return isDataUrl(file.data)
      ? file.data
      : `data:${file.mediaType || 'image/png'};base64,${file.data}`;
  }
  return `data:${file.mediaType || 'image/png'};base64,${uint8ToBase64(file.data)}`;
}

export function createTimeoutSignal(
  parent: AbortSignal | undefined,
  timeoutMs: number,
  message: string,
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const abortFromParent = () => controller.abort(parent?.reason);
  if (parent?.aborted) abortFromParent();
  else parent?.addEventListener('abort', abortFromParent, { once: true });
  const timer = setTimeout(() => controller.abort(new Error(message)), timeoutMs);

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      parent?.removeEventListener('abort', abortFromParent);
    },
  };
}
