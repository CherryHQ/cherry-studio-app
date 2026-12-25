import { utils, write } from '@e965/xlsx';

import { readTable, tableQuery } from '../tables/query';
import { workbookRows } from '../tables/workbook';

const signal = new AbortController().signal;
function text(value: string) {
  const bytes = new TextEncoder().encode(value);
  return {
    size: bytes.length,
    read: (offset: number, length: number) => bytes.subarray(offset, offset + length),
  };
}

test('rates count the denominator before ranking and respect quoted multiline CSV', async () => {
  const query = tableQuery({
    aggregate: 'rate',
    column: 'refund',
    equals: 'yes',
    group_by: 'sku',
    order_by: 'value',
    descending: true,
    limit: 1,
  });
  await readTable(text('sku,refund\r\n"a,\n""b""",yes\r\nx,no\r\nx,yes\r\n'), 'csv', signal, query);
  expect(query.finish()).toMatchObject({
    scanned: 3,
    matched: 3,
    total: 2,
    rows: [{ group: 'a,\n"b"', count: 1, value: 1 }],
  });
});

test.each([
  ['json', '[{"id":1},{"id":2}]'],
  ['jsonl', '{"id":1}\n{"id":2}'],
  ['tsv', 'id\tname\n1\ta\n2\tb'],
] as const)('filters %s and sums numeric cells', async (format, value) => {
  const query = tableQuery({
    where: { column: 'id', op: 'gte', value: '2' },
    aggregate: 'sum',
    column: 'id',
  });
  await readTable(text(value), format, signal, query);
  expect(query.finish()).toMatchObject({ scanned: 2, matched: 1, rows: [{ value: 2 }] });
});

test.each(['a,a\n1,2', 'name\n"foo', 'x,y\n1', 'id\n"a"x', 'id\n23"x"'])(
  'rejects ambiguous CSV %s',
  async (value) => {
    await expect(readTable(text(value), 'csv', signal, tableQuery({}))).rejects.toThrow();
  },
);

test('reads the selected sheet and refuses invalid numeric values', () => {
  const book = utils.book_new();
  utils.book_append_sheet(
    book,
    utils.aoa_to_sheet([
      ['id', 'amount'],
      ['x', 10],
      ['y', 2],
    ]),
    'orders',
  );
  const bytes = write(book, { type: 'array', bookType: 'xlsx' });
  const query = tableQuery({ order_by: 'amount', limit: 1 });
  workbookRows(new Uint8Array(bytes), 'orders', query.add);
  expect(query.finish().rows).toEqual([{ id: 'y', amount: 2 }]);
  expect(() => tableQuery({ aggregate: 'sum', column: 'x' }).add({ x: 'N/A' })).toThrow('numeric');
});

test('filters and groups across blocks without losing the full header or quoted records', async () => {
  const query = tableQuery({
    where: { column: 'region', op: 'eq', value: '上海' },
    group_by: 'sku',
    aggregate: 'sum',
    column: 'amount',
    order_by: 'group',
  });
  await readTable(
    text(
      '\ufeffsku,amount,region,notes\r\n' +
        'b,5,上海,"' +
        '字'.repeat(50000) +
        '\r\nalso ""quoted"""\r\n' +
        'a,3,北京,ignored\r\n\r\nb,2,上海,"x,y"\r\na,1,上海,last',
    ),
    'csv',
    signal,
    query,
  );
  expect(query.finish()).toEqual({
    columns: ['sku', 'amount', 'region', 'notes'],
    scanned: 4,
    matched: 3,
    total: 2,
    rows: [
      { group: 'a', count: 1, value: 1 },
      { group: 'b', count: 2, value: 7 },
    ],
  });
});

test('raw rankings keep independent row values even after later rows are processed', async () => {
  const query = tableQuery({ order_by: 'amount', limit: 2 });
  await readTable(text('sku,amount\nb,3\na,1\nc,4\nd,2'), 'csv', signal, query);
  expect(query.finish().rows).toEqual([
    { sku: 'a', amount: '1' },
    { sku: 'd', amount: '2' },
  ]);
});

test('count without selected columns still checks the header and every field', async () => {
  const query = tableQuery({ aggregate: 'count' });
  await readTable(text('id,notes\n1,x\n2,y'), 'csv', signal, query);
  expect(query.finish()).toMatchObject({
    columns: ['id', 'notes'],
    rows: [{ count: 2, value: 2 }],
  });
  for (const bad of [
    'id,notes\n1,x\n2',
    'id,notes\n1,x\n2,y,z',
    'id,notes\n1,x\n2,"bad',
    'id,id\n1,x',
  ]) {
    await expect(
      readTable(text(bad), 'csv', signal, tableQuery({ aggregate: 'count' })),
    ).rejects.toThrow();
  }
});
