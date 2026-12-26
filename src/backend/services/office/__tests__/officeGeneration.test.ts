import { createHash } from 'node:crypto';

import { strFromU8, unzipSync } from 'fflate';

import { createOfficeCode } from '../createOfficeCode';
import { OfficeGenerationError, officeInputSchemas, type OfficeRequest } from '../officeSpec';
import docx from '../vendor/docx.json';
import pptxgenjs from '../vendor/pptxgenjs.json';
import xlsx from '../vendor/xlsx.json';
import { resolveWorkbookFormulas } from '../workbookFormulas';
import { runOfficeJob } from './_officeJob';

const IMAGE_ID = '00000000-0000-7000-8000-000000000001';
const IMAGE = new Uint8Array(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aBE8AAAAASUVORK5CYII=',
    'base64',
  ),
);

async function render(request: OfficeRequest, images: readonly string[] = []) {
  const code = createOfficeCode(
    request,
    Object.fromEntries(images.map((id, index) => [id, { index, mediaType: 'image/png' as const }])),
  );
  const { value, output } = await runOfficeJob(
    code,
    images.map(() => IMAGE),
  );
  expect(value).toBe(output?.length);
  return unzipSync(output!);
}

describe('Office generation contracts', () => {
  test.each([docx, pptxgenjs, xlsx])('pins the unmodified $name browser asset', (asset) => {
    expect(createHash('sha256').update(asset.code).digest('hex')).toBe(asset.sha256);
    expect(Object.values(asset.licenses).every((license) => license.length > 100)).toBe(true);
  });

  test('generates DOCX structure, escaped Unicode, lists, tables and embedded image relationships', async () => {
    const text = '中文 😀 & <tag>\nsecond line';
    const files = await render(
      {
        format: 'docx',
        filename: 'report.docx',
        spec: {
          version: 1,
          blocks: [
            { type: 'paragraph', text, style: 'heading1' },
            { type: 'list', ordered: true, items: ['First', 'Second'] },
            {
              type: 'table',
              header: true,
              rows: [
                ['Name', 'Value'],
                ['A', '1'],
              ],
            },
            { type: 'image', file_entry_id: IMAGE_ID, width_px: 100, height_px: 100 },
          ],
        },
      },
      [IMAGE_ID],
    );
    const xml = strFromU8(files['word/document.xml']);
    expect(xml).toContain('中文 😀 &amp; &lt;tag&gt;');
    expect(xml).toContain('second line');
    expect(xml).toContain('w:br');
    expect(xml).toContain('w:numPr');
    expect(xml).toContain('w:tbl');
    expect(xml).toContain('a:blip');
    expect(files['word/numbering.xml']).toBeDefined();
    expect(Object.keys(files).filter((path) => /^word\/media\/.+\.png$/.test(path))).toHaveLength(
      1,
    );
    expect(strFromU8(files['word/_rels/document.xml.rels'])).toContain('/image');
    expect(strFromU8(files['docProps/core.xml'])).toContain(
      '<dc:creator>Cherry Studio</dc:creator>',
    );
  });

  test('keeps spreadsheet formula-like strings literal and preserves scalar types', async () => {
    const files = await render({
      format: 'xlsx',
      filename: 'data.xlsx',
      spec: {
        version: 1,
        sheets: [
          {
            name: '数据',
            rows: [['=1+1', 12.5, true, null]],
            column_widths: [20, 12],
            column_formats: ['general', 'decimal'],
          },
        ],
      },
    });
    const sheet = strFromU8(files['xl/worksheets/sheet1.xml']);
    expect(sheet).toContain('=1+1');
    expect(sheet).not.toMatch(/<f[ >]/);
    expect(sheet).toContain('<v>12.5</v>');
    expect(sheet).toMatch(/r="C1"[^>]*t="b"/);
    expect(sheet).toContain('<cols>');
    expect(strFromU8(files['xl/workbook.xml'])).toContain('数据');
    expect(strFromU8(files['docProps/core.xml'])).toContain(
      '<dc:creator>Cherry Studio</dc:creator>',
    );
  });

  test('writes explicit structured SUM formula cells with exact cached values while keeping "=..." strings literal', async () => {
    const files = await render({
      format: 'xlsx',
      filename: 'budget.xlsx',
      spec: {
        version: 1,
        sheets: [
          {
            name: 'Budget',
            rows: [
              ['Item', 'Q1', 'Q2', 'Note'],
              ['Alpha', 1200, 0.1, '=SUM(B2:B5)'],
              ['Beta', 2450, 0.2, null],
              ['Gamma', null, -0, 'ok'],
              ['Delta', 1480, 0, 'ok'],
              [
                'Total',
                { op: 'sum', range: 'B2:B5' },
                { op: 'sum', range: 'C2:C5' },
                { op: 'sum', range: 'B2:C3' },
              ],
            ],
            column_formats: ['general', 'integer', 'decimal', 'decimal'],
          },
        ],
      },
    });
    const sheet = strFromU8(files['xl/worksheets/sheet1.xml']);
    expect(sheet).toMatch(/r="B6"[^>]*s="[^"]+"[^>]*><f>SUM\(B2:B5\)<\/f><v>5130<\/v>/);
    expect(sheet).toMatch(/r="C6"[^>]*s="[^"]+"[^>]*><f>SUM\(C2:C5\)<\/f><v>0\.3<\/v>/);
    expect(sheet).toMatch(/r="D6"[^>]*s="[^"]+"[^>]*><f>SUM\(B2:C3\)<\/f><v>3650\.3<\/v>/);
    // Plain "=SUM(B2:B5)" string in D2 stays literal text without a formula tag.
    expect(sheet).toMatch(/<c r="D2"[^>]*t="str"><v>=SUM\(B2:B5\)<\/v><\/c>/);
    expect(sheet).not.toMatch(/r="D2"[^>]*><f>/);
  });

  test('rejects invalid structured SUM formula schemas and unsafe range references', () => {
    for (const badCell of [
      { op: 'avg', range: 'B2:B5' },
      { op: 'sum', range: 'Sheet2!B2:B5' },
      { op: 'sum', range: 'B2' },
      { op: 'sum', range: 'B2:B5', extra: true },
    ]) {
      expect(
        officeInputSchemas.xlsx.safeParse({
          filename: 'book.xlsx',
          spec: { version: 1, sheets: [{ name: 'Data', rows: [[1], [badCell]] }] },
        }).success,
      ).toBe(false);
    }

    const expectRejected = (
      rows: (string | number | boolean | null | { op: 'sum'; range: string })[][],
      pattern: RegExp,
    ) => {
      const parsed = officeInputSchemas.xlsx.parse({
        filename: 'book.xlsx',
        spec: { version: 1, sheets: [{ name: 'Data', rows }] },
      });
      expect(() => resolveWorkbookFormulas(parsed.spec)).toThrow(OfficeGenerationError);
      expect(() => resolveWorkbookFormulas(parsed.spec)).toThrow(pattern);
    };

    // Self-reference
    expectRejected([[10], [{ op: 'sum', range: 'A1:A2' }]], /cannot reference itself/);
    // Out of bounds
    expectRejected([[10], [{ op: 'sum', range: 'A1:A9' }]], /outside the sheet bounds/);
    expectRejected([[10], [{ op: 'sum', range: 'A1:B1' }]], /outside the sheet bounds/);
    // Reversed range
    expectRejected([[10], [20], [{ op: 'sum', range: 'A2:A1' }]], /reversed/);
    // Nested formula cell
    expectRejected(
      [[10], [{ op: 'sum', range: 'A1:A1' }], [{ op: 'sum', range: 'A1:A2' }]],
      /another formula cell/,
    );
    // Header text off-by-one
    expectRejected([['Amount'], [10], [{ op: 'sum', range: 'A1:A2' }]], /non-numeric/);
    // Boolean inside SUM range
    expectRejected([[true], [10], [{ op: 'sum', range: 'A1:A2' }]], /non-numeric/);
    // Safe integer overflow (sum and unsafe integer inputs, including cancelling unsafe integers)
    expectRejected(
      [[Number.MAX_SAFE_INTEGER], [1], [{ op: 'sum', range: 'A1:A2' }]],
      /safe integer precision/,
    );
    expectRejected(
      [[1_000_000_000_000_000_128], [-1_000_000_000_000_000_000], [{ op: 'sum', range: 'A1:A2' }]],
      /safe integer precision/,
    );
    // Mixed-precision non-representable sum (1e15 + 0.05 cannot be represented in float64)
    expectRejected(
      [[1_000_000_000_000_000], [0.05], [{ op: 'sum', range: 'A1:A2' }]],
      /exact numeric precision/,
    );
    // Extreme decimal exponent span (within safe integer inputs, span 15 - (-20) = 35 > 30)
    expectRejected(
      [[1_000_000_000_000_000], [1e-20], [{ op: 'sum', range: 'A1:A2' }]],
      /exact decimal precision/,
    );

    // Mixed-scale cancellation preserves exact 0.05 instead of losing it in naive float order
    const cancellationSpec = officeInputSchemas.xlsx.parse({
      filename: 'cancel.xlsx',
      spec: {
        version: 1,
        sheets: [
          {
            name: 'Data',
            rows: [
              [1_000_000_000_000_000],
              [0.05],
              [-1_000_000_000_000_000],
              [{ op: 'sum', range: 'A1:A3' }],
            ],
          },
          {
            name: 'Tiny',
            rows: [[1e-7], [2e-7], [{ op: 'sum', range: 'A1:A2' }]],
          },
        ],
      },
    }).spec;
    const exactResolved = resolveWorkbookFormulas(cancellationSpec);
    expect(exactResolved.formulas).toEqual([
      { sheet: 'Data', cell: 'A4', formula: 'SUM(A1:A3)', expectedValue: 0.05 },
      { sheet: 'Tiny', cell: 'A3', formula: 'SUM(A1:A2)', expectedValue: 3e-7 },
    ]);
    expect(exactResolved.sheets).toEqual([
      { name: 'Data', nonNullCells: 4 },
      { name: 'Tiny', nonNullCells: 3 },
    ]);

    // Empty / -0 range resolves cleanly to +0
    const zeroSpec = officeInputSchemas.xlsx.parse({
      filename: 'zero.xlsx',
      spec: {
        version: 1,
        sheets: [{ name: 'Data', rows: [[null], [-0], [{ op: 'sum', range: 'A1:A2' }]] }],
      },
    }).spec;
    const resolved = resolveWorkbookFormulas(zeroSpec);
    expect(resolved.formulas).toHaveLength(1);
    expect(Object.is(resolved.formulas[0]?.expectedValue, 0)).toBe(true);

    // Repeated identical ranges are memoized without hitting the complexity budget
    const memoRows = Array.from({ length: 1000 }, () => [
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      { op: 'sum' as const, range: 'A1:H1000' },
      { op: 'sum' as const, range: 'A1:H1000' },
    ]);
    const memoSpec = officeInputSchemas.xlsx.parse({
      filename: 'memo.xlsx',
      spec: { version: 1, sheets: [{ name: 'Big', rows: memoRows }] },
    }).spec;
    const memoResolved = resolveWorkbookFormulas(memoSpec);
    expect(memoResolved.formulas).toHaveLength(2000);
    expect(memoResolved.formulas[0]?.expectedValue).toBe(8000);
    expect(memoResolved.formulas[1999]?.expectedValue).toBe(8000);

    // Distinct overlapping ranges exceeding the cell-visit budget fail fast
    const denseRows = Array.from({ length: 800 }, (_, rowIndex) => [
      1,
      1,
      1,
      1,
      1,
      1,
      { op: 'sum' as const, range: `A1:F${Math.max(1, rowIndex)}` },
    ]);
    // Row 0 would self-reference A1:F1 if left as formula; make row 0 scalar.
    denseRows[0] = [1, 1, 1, 1, 1, 1, 0];
    const denseSpec = officeInputSchemas.xlsx.parse({
      filename: 'dense.xlsx',
      spec: { version: 1, sheets: [{ name: 'Dense', rows: denseRows }] },
    }).spec;
    expect(() => resolveWorkbookFormulas(denseSpec)).toThrow(/complexity limits/);
  });

  test('embeds editable workbook images at the requested cell with package relationships', async () => {
    const request: OfficeRequest = {
      format: 'xlsx',
      filename: 'images.xlsx',
      spec: {
        version: 1,
        sheets: [
          {
            name: 'Photos',
            rows: [['Photo']],
            images: [
              {
                file_entry_id: IMAGE_ID,
                cell: 'C4',
                width_px: 100,
                height_px: 60,
                alt: '中文 😀 & photo',
              },
            ],
          },
        ],
      },
    };
    const files = await render(request, [IMAGE_ID]);
    expect(strFromU8(files['xl/worksheets/sheet1.xml'])).toContain('rIdCherryDrawing');
    expect(strFromU8(files['xl/worksheets/_rels/sheet1.xml.rels'])).toContain(
      '../drawings/drawing1.xml',
    );
    const drawing = strFromU8(files['xl/drawings/drawing1.xml']);
    expect(drawing).toContain('<xdr:col>2</xdr:col>');
    expect(drawing).toContain('<xdr:row>3</xdr:row>');
    expect(drawing).toContain('中文 😀 &amp; photo');
    expect(files['xl/media/image1.png']).toEqual(IMAGE);
    expect(strFromU8(files['[Content_Types].xml'])).toContain('image/png');
  });

  test('creates editable PPTX text/table elements and embeds image bytes', async () => {
    const files = await render(
      {
        format: 'pptx',
        filename: 'deck.pptx',
        spec: {
          version: 1,
          slides: [
            { type: 'title', title: '中文 😀 <title>', subtitle: 'Summary' },
            { type: 'bullets', title: 'Agenda', items: ['One', 'Two'] },
            {
              type: 'table',
              title: 'Data',
              rows: [
                ['Name', 'Count'],
                ['A', '2'],
              ],
            },
            {
              type: 'image',
              title: 'Image',
              file_entry_id: IMAGE_ID,
              width_px: 100,
              height_px: 100,
            },
          ],
        },
      },
      [IMAGE_ID],
    );
    expect(strFromU8(files['ppt/slides/slide1.xml'])).toContain('中文 😀 &lt;title&gt;');
    expect(strFromU8(files['ppt/slides/slide2.xml'])).toContain('<a:t>One</a:t>');
    expect(strFromU8(files['ppt/slides/slide3.xml'])).toContain('<a:tbl>');
    expect(strFromU8(files['ppt/slides/slide4.xml'])).toContain('<p:pic>');
    expect(files['ppt/media/image-4-1.png']).toEqual(IMAGE);
    expect(strFromU8(files['docProps/core.xml'])).toContain(
      '<dc:creator>Cherry Studio</dc:creator>',
    );
  });

  test('embeds a repeated document image once without hashing its bytes', async () => {
    const image = { type: 'image' as const, file_entry_id: IMAGE_ID, width_px: 10, height_px: 10 };
    const files = await render(
      { format: 'docx', filename: 'twice.docx', spec: { version: 1, blocks: [image, image] } },
      [IMAGE_ID],
    );
    const media = Object.keys(files).filter((path) => /^word\/media\/.+\.png$/.test(path));
    expect(media).toHaveLength(1);
    expect(files[media[0]]).toEqual(IMAGE);
    expect(strFromU8(files['word/document.xml']).match(/<pic:pic /g)).toHaveLength(2);
  });

  test.each([
    '',
    'x'.repeat(32),
    ...['[', ']', ':', '*', '?', '/', '\\'].map((character) => `Data${character}1`),
    "'Data",
    "Data'",
    'History',
    'hIsToRy',
    'Data\0',
    'Data\ufffe',
    'Data\ud800',
    'Q1\tSales',
    'Q1\nSales',
    'Q1\rSales',
  ])('rejects invalid workbook sheet name %j', (name) => {
    expect(
      officeInputSchemas.xlsx.safeParse({
        filename: 'book.xlsx',
        spec: { version: 1, sheets: [{ name, rows: [[1]] }] },
      }).success,
    ).toBe(false);
  });

  test.each(['Data', '销售 😀', "Team's data", 'x'.repeat(31)])(
    'accepts valid workbook sheet name %j',
    (name) => {
      expect(
        officeInputSchemas.xlsx.safeParse({
          filename: 'book.xlsx',
          spec: { version: 1, sheets: [{ name, rows: [[1]] }] },
        }).success,
      ).toBe(true);
    },
  );

  test('rejects unknown fields, invalid XML, duplicate sheets and ragged tables', () => {
    const document = {
      filename: 'doc.docx',
      spec: { version: 1, blocks: [{ type: 'paragraph', text: 'ok 😀' }] },
    };
    expect(officeInputSchemas.docx.safeParse(document).success).toBe(true);
    expect(officeInputSchemas.docx.safeParse({ ...document, path: '/private' }).success).toBe(
      false,
    );
    for (const text of ['\0', '\ud800']) {
      expect(
        officeInputSchemas.docx.safeParse({
          ...document,
          spec: { version: 1, blocks: [{ type: 'paragraph', text }] },
        }).success,
      ).toBe(false);
    }
    expect(
      officeInputSchemas.xlsx.safeParse({
        filename: 'book.xlsx',
        spec: {
          version: 1,
          sheets: [
            { name: 'Data', rows: [[1]] },
            { name: 'data', rows: [[2]] },
          ],
        },
      }).success,
    ).toBe(false);
    expect(
      officeInputSchemas.xlsx.safeParse({
        filename: 'book.xlsx',
        spec: { version: 1, sheets: [{ name: 'Data', rows: [[1, 2], [3]] }] },
      }).success,
    ).toBe(false);
  });
});
