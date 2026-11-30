import { raceAbort } from '@/backend/utils/raceAbort';

/** Keep at most the requested bytes, then cancel the unread response. */
export async function readHttpBytes(
  stream: ReadableStream<Uint8Array> | null,
  maxBytes: number,
  signal: AbortSignal,
): Promise<{ bytes: Uint8Array<ArrayBuffer>; truncated: boolean }> {
  signal.throwIfAborted();
  if (!stream) return { bytes: new Uint8Array(0), truncated: false };
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let truncated = false;
  try {
    while (true) {
      const { done, value } = await raceAbort(reader.read(), signal);
      if (done) break;
      const count = Math.min(value.byteLength, maxBytes - size);
      if (count > 0) chunks.push(count === value.byteLength ? value : value.slice(0, count));
      size += count;
      if (count < value.byteLength) {
        truncated = true;
        break;
      }
    }
    signal.throwIfAborted();
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { bytes, truncated };
  } finally {
    // Cancellation must not keep the caller waiting for an unresponsive source.
    void reader
      .cancel()
      .then(() => reader.releaseLock())
      .catch(() => undefined);
  }
}

export async function readHttpText(
  stream: ReadableStream<Uint8Array> | null,
  maxBytes: number,
  signal: AbortSignal,
): Promise<{ text: string; truncated: boolean }> {
  const { bytes, truncated } = await readHttpBytes(stream, maxBytes, signal);
  // A truncated prefix may end inside a UTF-8 character. Do not flush that partial character.
  return { text: new TextDecoder().decode(bytes, { stream: truncated }), truncated };
}
