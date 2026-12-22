import { type FlateError, FlateErrorCode, Inflate } from 'fflate';

import { yieldToRuntime } from '@/shared/utils/yieldToRuntime';

/**
 * Restricted reader for untrusted single-disk ZIP32 archives: the central directory is validated
 * before any byte is inflated, and extraction streams bounded chunks while yielding to the app.
 * Encrypted, ZIP64, linked and unsupported compression entries are never extracted.
 */

/** Random-access archive bytes; a read returns fewer bytes only past the end of the archive. */
export type ZipSource = {
  readonly size: number;
  read(offset: number, length: number): Uint8Array;
};

export type ZipEntry = {
  name: string;
  size: number;
  compressedSize: number;
  compression: number;
  flags: number;
  crc32: number;
  offset: number;
};

export type ZipDirectory = {
  /** File entries in archive order. */
  entries: readonly ZipEntry[];
  /** Offset of the central directory, which ends the entry data. */
  start: number;
};

/** A central-directory record; `path` drops a directory's trailing slash. */
export type ZipRecord = { name: string; path: string; directory: boolean; size: number };

type ZipFormatOptions = {
  /** Rejection for a malformed archive; `missing-directory` means no end record was found. */
  invalid(reason: 'malformed' | 'missing-directory'): Error;
  decodeName(bytes: Uint8Array): string | null;
  /** Upper bound for an entry name's encoded length. */
  maxNameBytes?: number;
};

export type ZipDirectoryOptions = ZipFormatOptions & {
  tooLarge(): Error;
  maxRecords: number;
  /** Bound on the sum of declared file sizes. */
  maxExpandedBytes: number;
  /** Accept entries ending in `/` as directories; otherwise the name reaches `checkRecord` as is. */
  allowDirectories?: boolean;
  /** Validate the physical ranges of every record before allowing selective extraction. */
  checkLocalRanges?: boolean;
  /** Path, collision and per-entry rules in directory order. Throw to reject the archive. */
  checkRecord(record: ZipRecord): void;
  /** Skip a malformed record with readable boundaries, even if its name cannot be decoded. */
  onInvalidEntry?(name?: string): void;
};

export type ZipExtractOptions = ZipFormatOptions & {
  /** Require entries back to back from offset 0 and validate every data descriptor. */
  contiguous?: boolean;
  verifyCrc?: boolean;
  signal?: AbortSignal;
  /** Receives the archive position after each compressed chunk is read. */
  onRead?(position: number): void;
  /** Receives one entry's expanded bytes; `close` runs whether or not the entry is valid. */
  open(entry: ZipEntry): { write(chunk: Uint8Array): void; close?(): void };
  /** Skip a malformed entry after closing its sink. Contiguous extraction stays strict. */
  onInvalidEntry?(name: string): void;
};

const END_RECORD_MAX_BYTES = 22 + 0xffff;
const CHUNK_BYTES = 64 * 1024;
// A DEFLATE match emits at most 258 bytes for at least two bits. Small pushes bound
// decoder output before the size check, including a pending match or stored block.
const DEFLATE_PUSH_BYTES = 512;
const UNIX_TYPE_MASK = 0o170000;
const UNIX_DIRECTORY = 0o040000;
const UNIX_FILE = 0o100000;
const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

const viewOf = (bytes: Uint8Array) =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

function readExact(source: ZipSource, offset: number, length: number, invalid: () => Error) {
  const bytes = source.read(offset, length);
  if (bytes.byteLength !== length) throw invalid();
  return bytes;
}

function readUint64Safe(view: DataView, offset: number, invalid: () => Error): number {
  const low = view.getUint32(offset, true);
  const high = view.getUint32(offset + 4, true);
  const value = high * 0x100000000 + low;
  if (!Number.isSafeInteger(value)) throw invalid();
  return value;
}

export function readZipDirectory(source: ZipSource, options: ZipDirectoryOptions): ZipDirectory {
  const invalid = () => options.invalid('malformed');
  const skipInvalid = (name?: string) => {
    if (!options.onInvalidEntry) throw invalid();
    options.onInvalidEntry(name);
  };
  const tail = source.read(
    Math.max(0, source.size - END_RECORD_MAX_BYTES),
    Math.min(source.size, END_RECORD_MAX_BYTES),
  );
  const view = viewOf(tail);
  let end = -1;
  for (let offset = tail.length - 22; offset >= 0; offset--) {
    if (
      view.getUint32(offset, true) === 0x06054b50 &&
      offset + 22 + view.getUint16(offset + 20, true) === tail.length
    ) {
      end = offset;
      break;
    }
  }
  if (end < 0) throw options.invalid('missing-directory');
  let count = view.getUint16(end + 10, true);
  let size = view.getUint32(end + 12, true);
  let start = view.getUint32(end + 16, true);
  // The end record closes the archive and the directory ends where that record (or ZIP64 records) starts.
  const eocdOffset = source.size - tail.length + end;
  let directoryEnd = eocdOffset;
  if (
    view.getUint16(end + 4, true) !== 0 ||
    view.getUint16(end + 6, true) !== 0 ||
    view.getUint16(end + 8, true) !== count
  )
    throw invalid();
  if (start + size !== directoryEnd && eocdOffset >= 20) {
    const locator = viewOf(readExact(source, eocdOffset - 20, 20, invalid));
    if (locator.getUint32(0, true) === 0x07064b50) {
      if (locator.getUint32(4, true) !== 0 || locator.getUint32(16, true) !== 1) throw invalid();
      const eocd64Offset = readUint64Safe(locator, 8, invalid);
      if (eocd64Offset + 56 > eocdOffset - 20) throw invalid();
      const eocd64 = viewOf(readExact(source, eocd64Offset, 56, invalid));
      if (
        eocd64.getUint32(0, true) !== 0x06064b50 ||
        eocd64.getUint32(16, true) !== 0 ||
        eocd64.getUint32(20, true) !== 0
      )
        throw invalid();
      const totalEntries = readUint64Safe(eocd64, 32, invalid);
      const diskEntries = readUint64Safe(eocd64, 24, invalid);
      if (diskEntries !== totalEntries) throw invalid();
      count = totalEntries;
      size = readUint64Safe(eocd64, 40, invalid);
      start = readUint64Safe(eocd64, 48, invalid);
      directoryEnd = eocd64Offset;
    }
  }
  if (
    count === 0 ||
    count > options.maxRecords ||
    start + size !== directoryEnd ||
    size < count * 46
  )
    throw invalid();

  const entries = new Map<string, ZipEntry>();
  const localEntries = options.checkLocalRanges ? ([] as ZipEntry[]) : undefined;
  let expanded = 0;
  let position = start;
  for (let index = 0; index < count; index++) {
    if (position + 46 > directoryEnd) throw invalid();
    const header = viewOf(readExact(source, position, 46, invalid));
    const nameLength = header.getUint16(28, true);
    const nameOffset = position + 46;
    position = nameOffset + nameLength + header.getUint16(30, true) + header.getUint16(32, true);
    if (header.getUint32(0, true) !== 0x02014b50 || position > directoryEnd) throw invalid();
    if (options.maxNameBytes !== undefined && nameLength > options.maxNameBytes) {
      skipInvalid();
      continue;
    }
    const name = options.decodeName(readExact(source, nameOffset, nameLength, invalid));
    if (name === null) {
      skipInvalid();
      continue;
    }
    const directory = options.allowDirectories === true && name.endsWith('/');
    const flags = header.getUint16(8, true);
    const compression = header.getUint16(10, true);
    const compressedSize = header.getUint32(20, true);
    const entrySize = header.getUint32(24, true);
    const offset = header.getUint32(42, true);
    const unixType = (header.getUint32(38, true) >>> 16) & UNIX_TYPE_MASK;
    if (
      flags & 1 ||
      (compression !== 0 && compression !== 8) ||
      header.getUint16(34, true) !== 0 ||
      entrySize === 0xffffffff ||
      compressedSize === 0xffffffff ||
      (unixType !== 0 && unixType !== (directory ? UNIX_DIRECTORY : UNIX_FILE)) ||
      ((!directory || localEntries) && offset + 30 > start)
    ) {
      skipInvalid(name);
      continue;
    }
    options.checkRecord({
      name,
      path: directory ? name.slice(0, -1) : name,
      directory,
      size: entrySize,
    });
    const entry = {
      name,
      size: entrySize,
      compressedSize,
      compression,
      flags,
      crc32: header.getUint32(16, true),
      offset,
    };
    localEntries?.push(entry);
    if (directory) continue;
    if (entries.has(name)) {
      skipInvalid(name);
      continue;
    }
    entries.set(name, entry);
    expanded += entrySize;
    if (expanded > options.maxExpandedBytes) throw options.tooLarge();
  }
  if (position !== directoryEnd) throw invalid();
  const ordered = (localEntries ?? [...entries.values()]).sort((a, b) => a.offset - b.offset);
  if (localEntries) {
    for (const [index, entry] of ordered.entries()) {
      const header = viewOf(readExact(source, entry.offset, 30, invalid));
      let end = localDataStart(entry, header) + entry.compressedSize;
      const nextOffset = ordered[index + 1]?.offset ?? start;
      if (entry.flags & 8) {
        // Descriptors occupy 12 bytes, with an optional four-byte signature. When the
        // CRC equals that signature, the two size fields identify the unsigned form.
        if (end + 12 > nextOffset) throw invalid();
        const descriptor = viewOf(readExact(source, end, 12, invalid));
        const signed =
          descriptor.getUint32(0, true) === 0x08074b50 &&
          (entry.crc32 !== 0x08074b50 ||
            descriptor.getUint32(4, true) !== entry.compressedSize ||
            descriptor.getUint32(8, true) !== entry.size);
        end += signed ? 16 : 12;
      }
      if (end > nextOffset) throw invalid();
    }
  }
  return {
    entries: localEntries ? ordered.filter((entry) => entries.has(entry.name)) : ordered,
    start,
  };
}

/** Cross-checks each local header against the directory, then streams its expanded bytes. */
export async function extractZipEntries(
  source: ZipSource,
  { entries, start }: ZipDirectory,
  options: ZipExtractOptions,
): Promise<void> {
  const invalid = () => options.invalid('malformed');
  const onInvalidEntry = options.contiguous ? undefined : options.onInvalidEntry;
  const invalidEntry = onInvalidEntry ? new Error('Malformed ZIP entry') : undefined;
  const rejectEntry = () => invalidEntry ?? invalid();
  let cursor = 0;
  for (const [index, entry] of entries.entries()) {
    options.signal?.throwIfAborted();
    try {
      if (options.contiguous ? entry.offset !== cursor : entry.offset < cursor) throw rejectEntry();
      const range = readZipEntryRange(source, entry, start, options, rejectEntry);
      // Reserve the range even if its payload is corrupt, so later entries cannot reread it.
      cursor = range.end;
      await extractZipEntry(source, entry, range, options, rejectEntry);
    } catch (error) {
      options.signal?.throwIfAborted();
      if (!onInvalidEntry || error !== invalidEntry) throw error;
      onInvalidEntry(entry.name);
      continue;
    }
    if (!options.contiguous) continue;
    const nextOffset = entries[index + 1]?.offset ?? start;
    if (entry.flags & 8) {
      const length = nextOffset - cursor;
      if (length !== 12 && length !== 16) throw invalid();
      const descriptor = viewOf(readExact(source, cursor, length, invalid));
      const prefix = length === 16 ? 4 : 0;
      if (
        (prefix && descriptor.getUint32(0, true) !== 0x08074b50) ||
        descriptor.getUint32(prefix, true) !== entry.crc32 ||
        descriptor.getUint32(prefix + 4, true) !== entry.compressedSize ||
        descriptor.getUint32(prefix + 8, true) !== entry.size
      )
        throw invalid();
      cursor = nextOffset;
    }
    if (cursor !== nextOffset) throw invalid();
  }
  if (options.contiguous && cursor !== start) throw invalid();
}

function localDataStart(entry: ZipEntry, header: DataView) {
  return entry.offset + 30 + header.getUint16(26, true) + header.getUint16(28, true);
}

function readZipEntryRange(
  source: ZipSource,
  entry: ZipEntry,
  directoryStart: number,
  options: ZipFormatOptions,
  invalid: () => Error,
) {
  const header = viewOf(readExact(source, entry.offset, 30, invalid));
  const nameLength = header.getUint16(26, true);
  if (
    header.getUint32(0, true) !== 0x04034b50 ||
    header.getUint16(6, true) !== entry.flags ||
    header.getUint16(8, true) !== entry.compression ||
    (options.maxNameBytes !== undefined && nameLength > options.maxNameBytes) ||
    options.decodeName(readExact(source, entry.offset + 30, nameLength, invalid)) !== entry.name
  )
    throw invalid();
  const dataStart = localDataStart(entry, header);
  const dataEnd = dataStart + entry.compressedSize;
  if (
    dataEnd > directoryStart ||
    (!(entry.flags & 8) &&
      (header.getUint32(14, true) !== entry.crc32 ||
        header.getUint32(18, true) !== entry.compressedSize ||
        header.getUint32(22, true) !== entry.size)) ||
    (entry.compression === 0 && entry.compressedSize !== entry.size)
  )
    throw invalid();
  return { start: dataStart, end: dataEnd };
}

async function extractZipEntry(
  source: ZipSource,
  entry: ZipEntry,
  range: { start: number; end: number },
  options: ZipExtractOptions,
  invalid: () => Error,
): Promise<void> {
  const sink = options.open(entry);
  let written = 0;
  let crc = 0xffffffff;
  let complete = entry.compression === 0;
  try {
    const write = (chunk: Uint8Array) => {
      options.signal?.throwIfAborted();
      written += chunk.byteLength;
      if (written > entry.size) throw invalid();
      if (options.verifyCrc)
        for (const byte of chunk) crc = CRC_TABLE[(crc ^ byte) & 255]! ^ (crc >>> 8);
      sink.write(chunk);
    };
    // Keep sink errors outside the decoder catch. In particular, disk errors must abort.
    let output: Uint8Array | undefined;
    const inflate =
      entry.compression === 8
        ? new Inflate((chunk, final) => {
            output = chunk;
            complete = final;
          })
        : undefined;
    const push = (chunk: Uint8Array, final: boolean) => {
      if (!inflate) {
        write(chunk);
        return;
      }
      try {
        inflate.push(chunk, final);
      } catch (error) {
        const code = (error as Partial<FlateError> | null)?.code;
        if (
          options.onInvalidEntry &&
          !options.contiguous &&
          (code === FlateErrorCode.UnexpectedEOF ||
            code === FlateErrorCode.InvalidBlockType ||
            code === FlateErrorCode.InvalidLengthLiteral ||
            code === FlateErrorCode.InvalidDistance)
        )
          throw invalid();
        throw error;
      }
      if (output) write(output);
      output = undefined;
    };
    for (let position = range.start; position < range.end;) {
      options.signal?.throwIfAborted();
      const chunk = readExact(
        source,
        position,
        Math.min(range.end - position, CHUNK_BYTES),
        invalid,
      );
      position += chunk.byteLength;
      if (inflate) {
        let lastYield = written;
        for (let offset = 0; offset < chunk.length; offset += DEFLATE_PUSH_BYTES) {
          const end = offset + DEFLATE_PUSH_BYTES;
          push(chunk.subarray(offset, end), position === range.end && end >= chunk.length);
          if (written - lastYield >= CHUNK_BYTES) {
            lastYield = written;
            await yieldToRuntime();
          }
        }
      } else {
        push(chunk, position === range.end);
      }
      options.onRead?.(position);
      await yieldToRuntime();
    }
    if (inflate && entry.compressedSize === 0) push(new Uint8Array(), true);
  } finally {
    sink.close?.();
  }
  if (
    !complete ||
    written !== entry.size ||
    (options.verifyCrc && (crc ^ 0xffffffff) >>> 0 !== entry.crc32)
  )
    throw invalid();
}
