import type {
  AgentMethod,
  AgentParams,
  AgentResult,
  ContentRef,
} from '@cherrystudio/remote-protocol/agent';
import { sha256 } from '@noble/hashes/sha2.js';
import { toByteArray } from 'base64-js';

import { RemoteAgentError } from './RemoteAgentError';

export type AgentRequest = <M extends AgentMethod>(
  method: M,
  params: AgentParams<M>,
  signal?: AbortSignal,
) => Promise<AgentResult<M>>;
export const integrity = {
  sha256: (bytes: Uint8Array) =>
    Array.from(sha256(bytes), (byte) => byte.toString(16).padStart(2, '0')).join(''),
};

/** Reads a pinned revision and validates every offset plus the complete digest, including split UTF-8. */
export async function readContent(
  request: AgentRequest,
  sessionId: string,
  ref: ContentRef,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const size = Number(ref.byteLength);
  if (!Number.isSafeInteger(size) || size > 33_554_432)
    throw new RemoteAgentError('RESOURCE_UNAVAILABLE');
  const bytes = new Uint8Array(size);
  let offset = 0;
  do {
    signal?.throwIfAborted();
    const page = await request(
      'agent.content.read',
      {
        sessionId,
        contentId: ref.contentId,
        revision: ref.revision,
        offset: String(offset),
        maxBytes: 24_576,
      },
      signal,
    );
    const chunk = toByteArray(page.dataBase64);
    if (
      page.contentId !== ref.contentId ||
      page.revision !== ref.revision ||
      page.offset !== String(offset) ||
      page.sha256 !== ref.sha256 ||
      page.nextOffset !== String(offset + chunk.length) ||
      offset + chunk.length > size ||
      page.eof !== (offset + chunk.length === size) ||
      (!page.eof && chunk.length === 0)
    )
      throw new RemoteAgentError('PROTOCOL_ERROR');
    bytes.set(chunk, offset);
    offset += chunk.length;
    if (page.eof) break;
  } while (offset < size);
  if (offset !== size || integrity.sha256(bytes) !== ref.sha256)
    throw new RemoteAgentError('PROTOCOL_ERROR');
  return bytes;
}
export const decodeContent = (bytes: Uint8Array) =>
  new TextDecoder('utf-8', { fatal: true }).decode(bytes);

const CONTENT_READ_RETRY_DELAYS_MS = [50, 150];
const MAX_RETRY_AFTER_MS = 5000;

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** Retries transient content-read errors while honoring desktop `retryAfterMs` on rate limits. */
export async function readContentWithRetry(
  read: () => Promise<Uint8Array>,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  let attempt = 0;
  for (;;) {
    try {
      return await read();
    } catch (error) {
      signal?.throwIfAborted();
      const baseDelay = CONTENT_READ_RETRY_DELAYS_MS[attempt];
      if (
        baseDelay === undefined ||
        !(error instanceof RemoteAgentError) ||
        !error.retryable ||
        error.code === 'CONNECTION_LOST'
      )
        throw error;
      const retryAfter =
        error.code === 'RATE_LIMITED' &&
        typeof error.retryAfterMs === 'number' &&
        Number.isFinite(error.retryAfterMs) &&
        error.retryAfterMs > 0
          ? Math.min(error.retryAfterMs, MAX_RETRY_AFTER_MS)
          : 0;
      attempt++;
      await sleepAbortable(Math.max(baseDelay, retryAfter), signal);
    }
  }
}
