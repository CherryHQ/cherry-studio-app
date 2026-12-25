import type { ZipSource } from '@/backend/utils/zipReader';
import { yieldToRuntime } from '@/shared/utils/yieldToRuntime';

import { FileOperationError } from '../errors';
import { codePointStart, decodeManagedUtf8, takeCodePoints } from '../text';

const BLOCK = 128 * 1024;
const MAX_LINE = 1024 * 1024;

export type TextSource = ZipSource & {
  readAsync?: (offset: number, length: number) => Promise<Uint8Array>;
};

type Position = { line: number; offset: number };
type LineVisitor =
  | ((text: string) => void | boolean)
  | {
      start?: Position;
      visit: (text: string, line: number, offset: number) => void | boolean;
    };

/** Visit complete UTF-8 lines. A block may end in the middle of a character or CRLF. */
export async function visitLines(source: TextSource, signal: AbortSignal, visitor: LineVisitor) {
  const start = typeof visitor === 'function' ? undefined : visitor.start;
  let offset = start?.offset ?? 0;
  let line = start?.line ?? 1;
  let partial = new Uint8Array(0);
  let deadline = Date.now() + 12;
  while (offset < source.size) {
    signal.throwIfAborted();
    const length = Math.min(BLOCK, source.size - offset);
    let chunk: Uint8Array;
    if (Date.now() < deadline) {
      chunk = source.read(offset, length);
    } else {
      // Service pending work with the next file read. A zero-delay timer can wait a whole frame.
      if (source.readAsync) {
        chunk = await source.readAsync(offset, length);
      } else {
        await yieldToRuntime();
        signal.throwIfAborted();
        chunk = source.read(offset, length);
      }
      signal.throwIfAborted();
      deadline = Date.now() + 12;
    }
    if (chunk.length !== length) throw new FileOperationError('File changed during read.');
    const bytes = partial.length ? new Uint8Array(partial.length + length) : chunk;
    if (partial.length) {
      bytes.set(partial);
      bytes.set(chunk, partial.length);
    }
    const base = offset - partial.length;
    offset += length;
    const end = offset === source.size ? bytes.length : bytes.lastIndexOf(10) + 1;
    if (end > 0) {
      // Since a block is smaller than MAX_LINE, only its carried first line can be too long.
      if (end > MAX_LINE) {
        const lf = bytes.indexOf(10);
        if ((lf < 0 ? end : lf + 1) > MAX_LINE) throw new FileOperationError('Line exceeds 1 MiB.');
      }
      const decoded = decodeManagedUtf8(bytes.subarray(0, end), end);
      const text = base && decoded.hasBom ? '\ufeff' + decoded.text : decoded.text;
      let cursor = 0;
      let byte = 0;
      while (cursor < text.length) {
        const lf = text.indexOf('\n', cursor);
        const stop = lf < 0 ? text.length : lf;
        const value = text.slice(cursor, text[stop - 1] === '\r' ? stop - 1 : stop);
        // Only text search needs a second scan for the exact byte offsets.
        if (typeof visitor === 'function') {
          if (visitor(value) === false) return;
        } else {
          if (visitor.visit(value, line++, base + byte) === false) return;
          byte = bytes.indexOf(10, byte) + 1;
        }
        cursor = stop + 1;
      }
    }
    partial = bytes.slice(end);
    if (partial.length > MAX_LINE) throw new FileOperationError('Line exceeds 1 MiB.');
  }
}

type ScanOptions = {
  query?: string;
  start_line?: number;
  tail?: boolean;
  limit?: number;
};

/** Tail reads walk backwards to the preceding newline without decoding the rest of the file. */
async function tailOffset(source: ZipSource, lines: number, signal: AbortSignal) {
  let end = source.size;
  let boundary = end;
  while (end) {
    signal.throwIfAborted();
    const base = Math.max(0, end - BLOCK);
    const bytes = source.read(base, end - base);
    for (let i = bytes.length - 1; i >= 0; i--) {
      if (bytes[i] !== 10 || base + i + 1 === source.size) continue;
      boundary = base + i + 1;
      if (--lines === 0) return boundary;
    }
    if (boundary - base > MAX_LINE) throw new FileOperationError('Line exceeds 1 MiB.');
    if ((source.size - base) % (8 * BLOCK) === 0) await yieldToRuntime();
    end = base;
  }
  return 0;
}

export async function scanLines(
  source: TextSource,
  input: ScanOptions,
  signal: AbortSignal,
  index: Position[] = [],
) {
  const limit = input.limit ?? 20;
  const from = input.start_line ?? 1;
  if (input.tail && from !== 1) throw new FileOperationError('Choose tail or start_line.');
  const start = input.tail
    ? { offset: await tailOffset(source, limit, signal), line: 1 }
    : index.findLast((p) => p.line <= from);
  const rows: { line: number; offset: number; text: string; clipped: boolean }[] = [];
  let matches = 0;
  let nextLine: number | null = null;
  let remaining = 24000;
  await visitLines(source, signal, {
    start,
    visit(text, line, offset) {
      if (!input.tail && line > (index.at(-1)?.line ?? 0) && !(line % 2048) && index.length < 8192)
        index.push({ line, offset });
      if (line < from) return;
      const hit = input.query ? text.indexOf(input.query) : 0;
      if (hit < 0) return;
      if (rows.length >= limit || !remaining) {
        nextLine ??= line;
        if (!input.query) return false;
      } else {
        const begin = codePointStart(text, Math.max(0, hit - 240));
        const part = takeCodePoints(text.slice(begin), Math.min(1200, remaining));
        rows.push({ line, offset, text: part.value, clipped: !!begin || part.didTruncate });
        remaining -= part.characters;
      }
      matches++;
    },
  });
  return {
    rows,
    matches,
    nextLine,
    tailRelative: !!input.tail,
    complete: !!input.query || nextLine === null,
  };
}
