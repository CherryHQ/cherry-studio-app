import { strToU8, zipSync } from 'fflate';

import { archiveDirectory, extractMember, readArchive } from '../archive';
import { scanLines } from '../ranges';

function input(bytes: Uint8Array) {
  return {
    size: bytes.length,
    read: jest.fn((offset: number, length: number) => bytes.subarray(offset, offset + length)),
  };
}
const signal = new AbortController().signal;

test('reads only the tail and keeps UTF-8, CRLF and exact offsets across block boundaries', async () => {
  const bytes = strToU8('a'.repeat(128 * 1024 - 1) + '汉字\r\nok\nend\n');
  const source = input(bytes);
  expect(await scanLines(source, { query: '汉字' }, signal)).toMatchObject({
    matches: 1,
    rows: [{ line: 1, text: expect.stringContaining('汉字'), clipped: true }],
  });
  source.read.mockClear();
  expect(await scanLines(source, { tail: true, limit: 2 }, signal)).toMatchObject({
    tailRelative: true,
    rows: [{ text: 'ok', offset: bytes.length - 7 }, { text: 'end' }],
  });
  expect(source.read.mock.calls[0]![0]).toBeGreaterThan(0);
});

test('uses sparse offsets to seek, counts past the display budget, and rejects binary and cancellation', async () => {
  const source = input(strToU8('row\n'.repeat(4200)));
  const index: { line: number; offset: number }[] = [];
  expect(await scanLines(source, { query: 'row', limit: 1 }, signal, index)).toMatchObject({
    matches: 4200,
    nextLine: 2,
  });
  source.read.mockClear();
  expect(await scanLines(source, { start_line: 4199 }, signal, index)).toMatchObject({
    rows: [{ line: 4199 }, { line: 4200 }],
  });
  expect(source.read.mock.calls[0]![0]).toBe(4095 * 4);
  await expect(scanLines(input(new Uint8Array([0])), {}, signal)).rejects.toThrow('nul-byte');
  const controller = new AbortController();
  controller.abort();
  await expect(scanLines(source, {}, controller.signal)).rejects.toThrow();
});

test('lists, previews and counts only readable members and streams a single selected member', async () => {
  const source = input(
    zipSync({
      'foo/log.txt': strToU8('error\nok\nerror'),
      binary: new Uint8Array([0]),
      other: strToU8('other'),
    }),
  );
  expect(await readArchive(source, { prefix: 'foo/' }, signal)).toMatchObject({
    total: 1,
    files: [{ name: 'foo/log.txt' }],
  });
  expect(
    await readArchive(source, { path: 'foo/log.txt', start_line: 2, limit: 1 }, signal),
  ).toMatchObject({ rows: [{ line: 2, text: 'ok' }], nextLine: 3 });
  expect(await readArchive(source, { query: 'error', limit: 1 }, signal)).toMatchObject({
    matches: 2,
    skipped: ['binary'],
    complete: false,
  });
  const dir = archiveDirectory(source);
  const out: number[] = [];
  await extractMember(source, dir, dir.entries[2]!, signal, (chunk) => out.push(...chunk));
  expect(out).toEqual([...strToU8('other')]);
});

test('refuses traversal and verifies the payload before returning a result', async () => {
  expect(() => archiveDirectory(input(zipSync({ '../x': strToU8('bad') })))).toThrow();
  const zip = zipSync({ x: strToU8('ok') }, { level: 0 });
  zip[31] = 0;
  await expect(readArchive(input(zip), { path: 'x' }, signal)).rejects.toThrow('ZIP');
});
