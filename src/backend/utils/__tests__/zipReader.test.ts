import { strFromU8, strToU8, Zip, ZipDeflate, ZipPassThrough, zipSync } from 'fflate';

import {
  extractZipEntries,
  readZipDirectory,
  type ZipDirectoryOptions,
  type ZipRecord,
} from '../zipReader';

const memory = (bytes: Uint8Array) => ({
  size: bytes.length,
  read: (offset: number, length: number) => bytes.subarray(offset, offset + length),
});

const format = {
  invalid: (reason: 'malformed' | 'missing-directory') => new Error(reason),
  decodeName: (bytes: Uint8Array) => strFromU8(bytes),
};

function options(overrides: Partial<ZipDirectoryOptions> = {}): ZipDirectoryOptions {
  return {
    ...format,
    tooLarge: () => new Error('too-large'),
    maxRecords: 10,
    maxExpandedBytes: 1024,
    checkRecord: () => {},
    ...overrides,
  };
}

/** Streams entries the way the backup writer does, with data descriptors after each payload. */
function streamedZip(files: Record<string, Uint8Array>) {
  const chunks: Uint8Array[] = [];
  const zip = new Zip((error, chunk) => {
    if (error) throw error;
    chunks.push(chunk);
  });
  for (const [name, bytes] of Object.entries(files)) {
    const entry = name.endsWith('.db') ? new ZipDeflate(name) : new ZipPassThrough(name);
    zip.add(entry);
    entry.push(bytes, true);
  }
  zip.end();
  const archive = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    archive.set(chunk, offset);
    offset += chunk.length;
  }
  return archive;
}

async function extract(
  archive: Uint8Array,
  extractOptions: {
    contiguous?: boolean;
    verifyCrc?: boolean;
    onInvalidEntry?(name: string): void;
  } = {},
) {
  const source = memory(archive);
  const files: Record<string, string> = {};
  const positions: number[] = [];
  await extractZipEntries(source, readZipDirectory(source, options()), {
    ...format,
    ...extractOptions,
    onRead: (position) => positions.push(position),
    open: (entry) => {
      files[entry.name] = '';
      return { write: (chunk) => (files[entry.name] += strFromU8(chunk)) };
    },
  });
  return { files, positions };
}

const directoryStart = (zip: Uint8Array) =>
  new DataView(zip.buffer, zip.byteOffset).getUint32(zip.length - 6, true);

describe('central directory', () => {
  const archive = () =>
    zipSync({ 'manifest.json': strToU8('{}'), 'database/cherry.db': strToU8('fixture') });

  test('lists file entries in archive order and passes every record to the domain policy', () => {
    const records: ZipRecord[] = [];
    const zip = zipSync({
      'b.txt': strToU8('b'),
      'docs/': new Uint8Array(),
      'a.txt': strToU8('aa'),
    });
    const directory = readZipDirectory(
      memory(zip),
      options({ allowDirectories: true, checkRecord: (record) => records.push(record) }),
    );
    expect(directory.entries.map((entry) => [entry.name, entry.size])).toEqual([
      ['b.txt', 1],
      ['a.txt', 2],
    ]);
    expect(directory.start).toBe(directoryStart(zip));
    expect(records).toEqual([
      { name: 'b.txt', path: 'b.txt', directory: false, size: 1 },
      { name: 'docs/', path: 'docs', directory: true, size: 0 },
      { name: 'a.txt', path: 'a.txt', directory: false, size: 2 },
    ]);
    // Without directory support a trailing slash reaches the path policy unchanged.
    const names: string[] = [];
    readZipDirectory(memory(zip), options({ checkRecord: ({ name }) => names.push(name) }));
    expect(names).toContain('docs/');
  });

  test('rejects a truncated ZIP even when all individual file payloads are present', () => {
    const zip = archive();
    for (const length of [directoryStart(zip), zip.length - 1, zip.length - 10]) {
      expect(() => readZipDirectory(memory(zip.subarray(0, length)), options())).toThrow(
        'missing-directory',
      );
    }
  });

  test('rejects appended payloads, multidisk archives and central directory offset corruption', () => {
    const zip = archive();
    const appended = new Uint8Array(zip.length + 1);
    appended.set(zip);
    expect(() => readZipDirectory(memory(appended), options())).toThrow();
    for (const relativeOffset of [4, 16]) {
      const changed = zip.slice();
      changed[changed.length - 22 + relativeOffset] = 1;
      expect(() => readZipDirectory(memory(changed), options())).toThrow('malformed');
    }
  });

  test('reads a single-disk archive that includes a ZIP64 EOCD record and locator', () => {
    const base = archive();
    const cdStart = directoryStart(base);
    const eocdOffset = base.length - 22;
    const baseView = new DataView(base.buffer, base.byteOffset, base.byteLength);
    const cdSize = baseView.getUint32(eocdOffset + 12, true);
    const entryCount = baseView.getUint16(eocdOffset + 10, true);

    const eocd64 = new Uint8Array(56);
    const eocd64View = new DataView(eocd64.buffer);
    eocd64View.setUint32(0, 0x06064b50, true);
    eocd64View.setUint32(4, 44, true);
    eocd64View.setUint32(24, entryCount, true);
    eocd64View.setUint32(32, entryCount, true);
    eocd64View.setUint32(40, cdSize, true);
    eocd64View.setUint32(48, cdStart, true);

    const locator = new Uint8Array(20);
    const locatorView = new DataView(locator.buffer);
    locatorView.setUint32(0, 0x07064b50, true);
    locatorView.setUint32(8, eocdOffset, true);
    locatorView.setUint32(16, 1, true);

    const eocd = base.slice(eocdOffset);
    const zip64 = new Uint8Array(eocdOffset + eocd64.length + locator.length + eocd.length);
    zip64.set(base.subarray(0, eocdOffset), 0);
    zip64.set(eocd64, eocdOffset);
    zip64.set(locator, eocdOffset + eocd64.length);
    zip64.set(eocd, eocdOffset + eocd64.length + locator.length);

    const directory = readZipDirectory(memory(zip64), options());
    expect(directory.entries.map((entry) => entry.name)).toEqual([
      'manifest.json',
      'database/cherry.db',
    ]);
    expect(directory.start).toBe(cdStart);
  });

  test.each([
    ['encrypted', (view: DataView, at: number) => view.setUint16(at + 8, 1, true)],
    ['unsupported compression', (view: DataView, at: number) => view.setUint16(at + 10, 12, true)],
    ['symlink', (view: DataView, at: number) => view.setUint32(at + 38, 0xa1ff0000, true)],
    ['ZIP64 size', (view: DataView, at: number) => view.setUint32(at + 24, 0xffffffff, true)],
    ['another disk', (view: DataView, at: number) => view.setUint16(at + 34, 1, true)],
    ['data after the directory', (view: DataView, at: number) => view.setUint32(at + 42, at, true)],
  ])('rejects %s entries before they can be extracted', (_, corrupt) => {
    const zip = archive();
    corrupt(new DataView(zip.buffer), directoryStart(zip));
    expect(() => readZipDirectory(memory(zip), options())).toThrow('malformed');
    const onInvalidEntry = jest.fn();
    const directory = readZipDirectory(memory(zip), options({ onInvalidEntry }));
    expect(onInvalidEntry.mock.calls).toEqual([['manifest.json']]);
    expect(directory.entries.map(({ name }) => name)).toEqual(['database/cherry.db']);
  });

  test('applies record, name, duplicate and expansion limits', () => {
    const zip = archive();
    expect(() => readZipDirectory(memory(zip), options({ maxRecords: 1 }))).toThrow('malformed');
    expect(() => readZipDirectory(memory(zip), options({ maxNameBytes: 13 }))).toThrow('malformed');
    expect(() => readZipDirectory(memory(zip), options({ maxExpandedBytes: 8 }))).toThrow(
      'too-large',
    );
    expect(() => readZipDirectory(memory(zip), options({ decodeName: () => null }))).toThrow(
      'malformed',
    );
    const duplicate = zipSync({ 'a.txt': strToU8('a'), 'b.txt': strToU8('b') });
    const view = new DataView(duplicate.buffer);
    const second = directoryStart(duplicate) + 46 + 'a.txt'.length;
    expect(view.getUint32(second, true)).toBe(0x02014b50);
    duplicate.set(strToU8('a.txt'), second + 46);
    expect(() => readZipDirectory(memory(duplicate), options())).toThrow('malformed');
  });
});

describe('extraction', () => {
  test('streams deflated and stored entries with progress positions', async () => {
    const zip = zipSync({
      'notes.txt': [strToU8('stored'), { level: 0 }],
      'data.db': strToU8('deflated'.repeat(10)),
    });
    const { files, positions } = await extract(zip, { verifyCrc: true });
    expect(files).toEqual({ 'notes.txt': 'stored', 'data.db': 'deflated'.repeat(10) });
    expect(positions.at(-1)).toBeLessThanOrEqual(directoryStart(zip));
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });

  test('requires back-to-back entries and checks data descriptors in contiguous mode', async () => {
    const zip = streamedZip({ 'manifest.json': strToU8('{}'), 'cherry.db': strToU8('fixture') });
    await expect(extract(zip, { contiguous: true })).resolves.toMatchObject({
      files: { 'manifest.json': '{}', 'cherry.db': 'fixture' },
    });
    // The first descriptor follows the 2-byte stored payload of `manifest.json`.
    const descriptor = 30 + 'manifest.json'.length + 2;
    const corrupt = zip.slice();
    corrupt[descriptor + 4] ^= 1;
    await expect(extract(corrupt, { contiguous: true })).rejects.toThrow('malformed');
    // Without layout checks descriptors are trailing bytes between entries.
    await expect(extract(corrupt)).resolves.toBeDefined();
  });

  test('rejects mismatched local headers and corrupt bytes when CRC verification is on', async () => {
    const zip = zipSync({ 'SKILL.md': strToU8('Skill') }, { level: 0 });
    const renamed = zip.slice();
    renamed[30] = 'X'.charCodeAt(0);
    await expect(extract(renamed)).rejects.toThrow('malformed');
    const corrupt = zip.slice();
    const view = new DataView(corrupt.buffer);
    corrupt[30 + view.getUint16(26, true) + view.getUint16(28, true)] ^= 1;
    await expect(extract(corrupt)).resolves.toBeDefined();
    await expect(extract(corrupt, { verifyCrc: true })).rejects.toThrow('malformed');
  });

  test('continues after a malformed deflate stream when recovery is enabled', async () => {
    const zip = zipSync({
      'broken.txt': strToU8('broken'.repeat(20)),
      'good.txt': strToU8('good'),
    });
    const view = new DataView(zip.buffer);
    expect(view.getUint16(8, true)).toBe(8);
    // Reserved DEFLATE block type.
    zip[30 + view.getUint16(26, true) + view.getUint16(28, true)] = 0b110;
    const onInvalidEntry = jest.fn();
    await expect(extract(zip, { verifyCrc: true, onInvalidEntry })).resolves.toMatchObject({
      files: { 'good.txt': 'good' },
    });
    expect(onInvalidEntry.mock.calls).toEqual([['broken.txt']]);
  });

  test('propagates a sink failure during a recoverable extraction', async () => {
    const source = memory(zipSync({ 'image.png': strToU8('image'.repeat(20)) }));
    const onInvalidEntry = jest.fn();
    const diskError = Object.assign(new Error('disk full'), { code: 1 });
    await expect(
      extractZipEntries(source, readZipDirectory(source, options()), {
        ...format,
        onInvalidEntry,
        open: () => ({
          write() {
            throw diskError;
          },
        }),
      }),
    ).rejects.toBe(diskError);
    expect(onInvalidEntry).not.toHaveBeenCalled();
  });

  test('rejects a stored entry whose sizes disagree before writing it', async () => {
    const zip = zipSync({ 'a.txt': strToU8('abc') }, { level: 0 });
    const view = new DataView(zip.buffer);
    view.setUint32(directoryStart(zip) + 24, 2, true);
    view.setUint32(22, 2, true);
    const open = jest.fn();
    const source = memory(zip);
    await expect(
      extractZipEntries(source, readZipDirectory(source, options()), { ...format, open }),
    ).rejects.toThrow('malformed');
    expect(open).not.toHaveBeenCalled();
  });

  test('closes the sink and honors cancellation before the next entry', async () => {
    const zip = zipSync({ 'a.txt': strToU8('abc'), 'b.txt': strToU8('def') });
    const source = memory(zip);
    const controller = new AbortController();
    const close = jest.fn();
    await expect(
      extractZipEntries(source, readZipDirectory(source, options()), {
        ...format,
        signal: controller.signal,
        open: () => ({
          write: () => controller.abort(new Error('cancelled')),
          close,
        }),
      }),
    ).rejects.toThrow('cancelled');
    expect(close).toHaveBeenCalledTimes(1);
  });
});
