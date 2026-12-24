import { type File, FileMode } from 'expo-file-system';

import { ConversationImportError } from '@/shared/contracts/conversationImport';

const CHUNK = 64 * 1024;
// These bounds apply to one decoded object, never the entire history array. Dense JSON can
// expand into many times its byte size on the JS heap even when the original file is small.
const MAX_RECORD_BYTES = 8 * 1024 * 1024;
const MAX_STRUCTURAL_TOKENS = 200_000;
const MAX_DEPTH = 128;

export type JsonRange = { offset: number; length: number; oversized: boolean };

const invalid = () => new ConversationImportError('invalid', { reasonCode: 'invalid-json' });

function readFailure(cause?: unknown) {
  return new ConversationImportError('invalid', { reasonCode: 'read-failed', cause });
}

/** Frame top-level array elements by byte offset. UTF-8 continuation bytes cannot be JSON
 * delimiters. Parse each element separately so a bad record never pins the entire export. */
export async function indexJsonRecords(
  file: File,
  remaining: number,
  checkpoint: (bytes: number) => Promise<void>,
  singleDocumentLimit?: number,
): Promise<JsonRange[]> {
  const size = file.size;
  const ranges: JsonRange[] = [];
  let handle: ReturnType<File['open']>;
  try {
    handle = file.open(FileMode.ReadOnly);
  } catch (cause) {
    throw readFailure(cause);
  }
  let state: 'start' | 'first' | 'next' | 'record' | 'separator' | 'scalar' | 'end' = 'start';
  let array = false;
  let depth = 0;
  let start = 0;
  let tokens = 0;
  let quoted = false;
  let escaped = false;
  let oversized = false;
  const addRange = (end: number) => {
    if (ranges.length >= remaining) throw new ConversationImportError('too-large');
    const length = end - start;
    ranges.push({
      offset: start,
      length,
      oversized:
        oversized ||
        length > (singleDocumentLimit ?? MAX_RECORD_BYTES) ||
        tokens > MAX_STRUCTURAL_TOKENS,
    });
  };
  try {
    for (let base = 0; base < size; base += CHUNK) {
      await checkpoint(base);
      const length = Math.min(CHUNK, size - base);
      let bytes: Uint8Array;
      try {
        handle.offset = base;
        bytes = handle.readBytesSync(length);
      } catch (cause) {
        throw readFailure(cause);
      }
      if (bytes.length !== length) throw readFailure();
      const bom = base === 0 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
      for (let i = bom ? 3 : 0; i < length; i++) {
        const byte = bytes[i];
        if (quoted) {
          if (escaped) escaped = false;
          else if (byte === 92) escaped = true;
          else if (byte === 34) quoted = false;
          continue;
        }
        if (byte === 32 || byte === 9 || byte === 10 || byte === 13) continue;
        if (state === 'end') throw invalid();
        if (state === 'start' && byte === 91 && !singleDocumentLimit) {
          array = true;
          state = 'first';
          continue;
        }
        if (state === 'separator' || (state === 'first' && byte === 93)) {
          if (byte === 93) state = 'end';
          else if (byte === 44) state = 'next';
          else throw invalid();
          continue;
        }
        if (state === 'scalar') {
          if (byte === 44 || byte === 93) {
            addRange(base + i);
            state = byte === 44 ? 'next' : 'end';
          } else if (byte === 34 || byte === 91 || byte === 123 || byte === 125) throw invalid();
          continue;
        }
        if (state !== 'record') {
          if (!array && byte !== 123 && byte !== 91) throw invalid();
          if (byte === 44 || byte === 93 || byte === 125) throw invalid();
          // Nulls and other non-conversation values in an array are isolated skips.
          state = byte === 123 || byte === 91 ? 'record' : 'scalar';
          start = base + i;
          tokens = 0;
          oversized = false;
        }
        if (byte === 34) quoted = true;
        else if (byte === 123 || byte === 91) {
          depth++;
          tokens++;
          if (depth > MAX_DEPTH) oversized = true;
        } else if (byte === 44 || byte === 58) tokens++;
        else if (byte === 125 || byte === 93) {
          if (--depth !== 0) continue;
          addRange(base + i + 1);
          state = array ? 'separator' : 'end';
        }
      }
    }
    if (state !== 'end') throw invalid();
    await checkpoint(size);
    return ranges;
  } finally {
    handle.close();
  }
}

function readRecordBytes(file: File, range: JsonRange): Uint8Array {
  if (range.oversized || range.length > MAX_RECORD_BYTES) {
    throw new ConversationImportError('too-large', { reasonCode: 'too-large' });
  }
  if (!file.exists) throw new ConversationImportError('invalid', { reasonCode: 'missing-file' });
  try {
    const handle = file.open(FileMode.ReadOnly);
    try {
      const bytes = new Uint8Array(range.length);
      for (let i = 0; i < range.length; i += CHUNK) {
        handle.offset = range.offset + i;
        const length = Math.min(CHUNK, range.length - i);
        const chunk = handle.readBytesSync(length);
        if (chunk.length !== length) throw readFailure();
        bytes.set(chunk, i);
      }
      return bytes;
    } finally {
      handle.close();
    }
  } catch (cause) {
    throw readFailure(cause);
  }
}

export function readJsonRecord(file: File, range: JsonRange): unknown {
  const bytes = readRecordBytes(file, range);
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw invalid();
  }
}
