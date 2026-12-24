import { downloadFile, FileDownloadError } from '@/backend/services/download';
import type { ConversationImportOptions } from '@/shared/contracts/conversationImport';
import { parseDeepseekExportUrl } from '@/shared/utils/deepseekExportUrl';

import { IMPORT_LIMITS } from './importArchive';

const MAX_DOWNLOAD_RATE_LIMIT_RETRIES = 2;
const INITIAL_DOWNLOAD_RETRY_DELAY_MS = 1_500;
const MAX_LOCAL_RETRY_DELAY_MS = 30_000;
const MAX_SERVER_RETRY_AFTER_MS = 60_000;

export function defaultDownloadRetryDelayMs(attempt: number, retryAfterMs?: number): number | null {
  if (retryAfterMs !== undefined) {
    return retryAfterMs <= MAX_SERVER_RETRY_AFTER_MS ? retryAfterMs : null;
  }
  return Math.min(MAX_LOCAL_RETRY_DELAY_MS, INITIAL_DOWNLOAD_RETRY_DELAY_MS * 2 ** attempt);
}

function sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export async function downloadArchive(
  url: string,
  destination: string,
  signal: AbortSignal,
  progress: ConversationImportOptions['onProgress'],
  retryDelayMs: typeof defaultDownloadRetryDelayMs,
) {
  for (let attempt = 0; ; attempt++) {
    try {
      await downloadFile({
        url,
        destination,
        validation: 'caller',
        maxBytes: IMPORT_LIMITS.archiveBytes,
        timeoutMs: 10 * 60 * 1000,
        signal,
        onProgress: (value) => {
          if (value.status === 'downloading')
            progress({
              phase: 'downloading',
              completed: value.receivedBytes,
              total: value.totalBytes,
            });
        },
      });
      return;
    } catch (error) {
      signal.throwIfAborted();
      if (
        !(error instanceof FileDownloadError) ||
        error.statusCode !== 429 ||
        attempt >= MAX_DOWNLOAD_RATE_LIMIT_RETRIES
      ) {
        throw error;
      }
      const delayMs = retryDelayMs(attempt, error.retryAfterMs);
      if (delayMs === null) {
        throw error;
      }
      // Fail fast with expired-link if the signed URL will expire before the retry runs.
      parseDeepseekExportUrl(url, Date.now() + delayMs);
      progress({ phase: 'downloading', completed: 0, total: null });
      await sleepAbortable(delayMs, signal);
      parseDeepseekExportUrl(url);
    }
  }
}
