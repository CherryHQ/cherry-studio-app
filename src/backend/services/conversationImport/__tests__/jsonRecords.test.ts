import type { File } from 'expo-file-system';

import { indexJsonRecords, readJsonRecord } from '../jsonRecords';

jest.mock('expo-file-system', () => ({ FileMode: { ReadOnly: 'r' } }));

function memoryFile(value: string) {
  const bytes = new TextEncoder().encode(value);
  const closed = jest.fn();
  let maxRead = 0;
  const file = {
    exists: true,
    size: bytes.length,
    open: () => ({
      offset: 0,
      readBytesSync(length: number) {
        maxRead = Math.max(maxRead, length);
        return bytes.subarray(this.offset, this.offset + length);
      },
      close: closed,
    }),
  } as unknown as File;
  return { file, closed, maxRead: () => maxRead };
}

test('frames UTF-8 objects including a quote escaped across two 64 KiB windows', async () => {
  const prefix = '\uFEFF[{"value":"';
  const pad = 'x'.repeat(65535 - new TextEncoder().encode(prefix).length);
  const suffix = '"}]\\,{"你好吗🍒';
  const second = { value: ['第二条', { nested: ']' }] };
  const { file, closed, maxRead } = memoryFile(
    '\uFEFF' + JSON.stringify([{ value: pad + suffix }, second]),
  );
  const ranges = await indexJsonRecords(file, 2, async () => {});
  expect(ranges.map((range) => readJsonRecord(file, range))).toEqual([
    { value: pad + suffix },
    second,
  ]);
  expect(maxRead()).toBeLessThanOrEqual(65536);
  expect(closed).toHaveBeenCalledTimes(3);
});

test('a large record is skipped without losing the next valid conversation', async () => {
  const { file, maxRead } = memoryFile(
    '[{"text":"' + 'x'.repeat(8 * 1024 * 1024) + '"},{"id":"small"}]',
  );
  const ranges = await indexJsonRecords(file, 2, async () => {});
  expect(ranges[0].oversized).toBe(true);
  expect(() => readJsonRecord(file, ranges[0])).toThrow('too-large');
  expect(readJsonRecord(file, ranges[1])).toEqual({ id: 'small' });
  expect(maxRead()).toBe(65536);
});

test('rejects deeply nested payloads before decoding and isolates non-conversation records', async () => {
  const { file } = memoryFile(
    '[null,"a,b",{"a":' + '['.repeat(130) + '0' + ']'.repeat(130) + '},{bad},{"ok":1}]',
  );
  const ranges = await indexJsonRecords(file, 5, async () => {});
  expect(ranges).toHaveLength(5);
  expect(ranges[2].oversized).toBe(true);
  expect(() => readJsonRecord(file, ranges[3])).toThrow('invalid');
  expect(readJsonRecord(file, ranges[4])).toEqual({ ok: 1 });
});

test.each(['[{"a":1}', '[{},]', '[{}{}]', '{} more', '[{"a":"unterminated}]'])(
  'rejects truncated or ambiguous framing %s',
  async (value) => {
    const { file, closed } = memoryFile(value);
    await expect(indexJsonRecords(file, 10, async () => {})).rejects.toMatchObject({
      code: 'invalid',
    });
    expect(closed).toHaveBeenCalledTimes(1);
  },
);

test('bounds the directory, accepts single conversations and closes handles on cancellation', async () => {
  const { file } = memoryFile(' {"one":1} ');
  const [range] = await indexJsonRecords(file, 1, async () => {});
  expect(readJsonRecord(file, range)).toEqual({ one: 1 });
  const many = memoryFile('[{},{}]');
  await expect(indexJsonRecords(many.file, 1, async () => {})).rejects.toMatchObject({
    code: 'too-large',
  });
  const cancel = memoryFile('[' + ' '.repeat(70000) + '{}]');
  await expect(
    indexJsonRecords(cancel.file, 1, async (bytes) => {
      if (bytes) throw new Error('cancelled');
    }),
  ).rejects.toThrow('cancelled');
  expect(cancel.closed).toHaveBeenCalledTimes(1);
});
