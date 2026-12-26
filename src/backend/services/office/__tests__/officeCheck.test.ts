import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

import { createOfficeCode } from '../createOfficeCode';
import type { OfficeFormat, OfficeRequest } from '../officeSpec';
import { createOfficeScriptCode } from '../runOfficeScript';
import { createOfficeTransformCode } from '../transformOfficeFile';
import { runOfficeJob, runOfficeJobSync } from './_officeJob';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const S = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const CT = 'http://schemas.openxmlformats.org/package/2006/content-types';
const SOURCE = '00000000-0000-7000-8000-000000000001';

function archive(overrides: Record<string, string> = {}) {
  return zipSync(
    Object.fromEntries(
      Object.entries({
        '[Content_Types].xml': `<Types xmlns="${CT}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
        '_rels/.rels': `<Relationships xmlns="${REL}"><Relationship Id="main" Type="${R}/officeDocument" Target="word/document.xml"/></Relationships>`,
        'word/document.xml': `<w:document xmlns:w="${W}" xmlns:r="${R}"><w:body><w:p><w:r><w:t>Hello</w:t></w:r></w:p></w:body></w:document>`,
        ...overrides,
      }).map(([name, value]) => [name, strToU8(value)]),
    ),
  );
}

type Finding = { rule: string; part: string; severity: string; key: string };
type Check = {
  error?: string;
  errors: number;
  warnings: number;
  existing: number;
  total: number;
  findings: Finding[];
};

function check(
  bytes: Uint8Array,
  original?: Uint8Array,
  limit = 100,
  format: OfficeFormat = 'docx',
) {
  return runOfficeJobSync(
    createOfficeTransformCode({
      operation: 'inspect',
      format,
      kind: 'check',
      against: !!original,
      offset: 0,
      limit,
      shape_offset: 0,
    }),
    original ? [bytes, original] : [bytes],
  ).value as Check;
}

test('accepts generated documents, workbooks and presentations with their real relationships', async () => {
  const requests: OfficeRequest[] = [
    {
      format: 'docx',
      filename: 'a.docx',
      spec: { version: 1, blocks: [{ type: 'paragraph', text: 'Hello' }] },
    },
    {
      format: 'xlsx',
      filename: 'a.xlsx',
      spec: { version: 1, sheets: [{ name: 'Data', rows: [[1, 'Text']] }] },
    },
    {
      format: 'pptx',
      filename: 'a.pptx',
      spec: {
        version: 1,
        slides: [
          { type: 'title', title: 'Hello' },
          { type: 'title', title: 'Second slide' },
        ],
      },
    },
  ];
  for (const request of requests) {
    const { output } = await runOfficeJob(createOfficeCode(request, {}));
    expect(check(output!, undefined, 100, request.format)).toMatchObject({ errors: 0 });
  }
});

test('findings are paged successful results and comparison excludes unchanged original defects', () => {
  const original = archive({
    'word/_rels/document.xml.rels': `<Relationships xmlns="${REL}"><Relationship Id="old" Type="${R}/image" Target="media/old.png"/></Relationships>`,
  });
  const parts = unzipSync(original);
  parts['word/document.xml'] = strToU8(
    strFromU8(parts['word/document.xml']).replace('<w:p>', '<w:p><w:hyperlink r:id="new"/>'),
  );
  const edited = zipSync(parts);
  expect(check(edited, original)).toMatchObject({
    errors: 1,
    existing: 1,
    total: 1,
    findings: [expect.objectContaining({ rule: 'unknown-relationship', location: 'new' })],
  });
  const all = check(edited, undefined, 1);
  expect(all.error).toBeUndefined();
  expect(all.errors).toBe(2);
  expect(all.total).toBe(2);
  expect(all.findings).toHaveLength(1);
});

test('checks content types, internal targets, relationship ids and comments', () => {
  const source = archive({
    'word/document.xml': `<w:document xmlns:w="${W}"><w:body><w:p><w:commentReference w:id="7"/></w:p></w:body></w:document>`,
    'word/_rels/document.xml.rels': `<Relationships xmlns="${REL}"><Relationship Id="r1" Type="${R}/image" Target="media/absent.png"/><Relationship Id="r1" Type="${R}/image" Target="media/second.png"/><Relationship Id="outside" Type="${R}/image" Target="../../secret.png"/></Relationships>`,
    'word/media/image.png': 'data',
  });
  expect(check(source).findings.map((finding) => finding.rule)).toEqual(
    expect.arrayContaining([
      'duplicate-relationship-id',
      'dangling-relationship',
      'invalid-target',
      'missing-content-type',
      'missing-comment',
    ]),
  );
});

test('resolves percent-encoded targets and treats external links as inert metadata', () => {
  const source = archive({
    'word/_rels/document.xml.rels': `<Relationships xmlns="${REL}"><Relationship Id="item" Type="${R}/customXml" Target="../customXml/a%20b.xml"/><Relationship Id="url" Type="${R}/hyperlink" Target="https://example.com/?a=1&amp;b=2" TargetMode="External"/></Relationships>`,
    'customXml/a b.xml': '<root/>',
  });
  expect(check(source)).toMatchObject({ errors: 0 });
});

test('does not skip malformed XML above the old 1 MiB validation cutoff', () => {
  const source = archive({
    'customXml/large.xml': '<root>' + 'x'.repeat(1024 * 1024 + 10) + '</different>',
  });
  expect(check(source).findings).toContainEqual(
    expect.objectContaining({ rule: 'malformed-xml', part: 'customXml/large.xml' }),
  );
});

test.each([
  '<root><unclosed></root>',
  '<root/><second/>',
  '<!DOCTYPE root [<!ENTITY a "text">]><root>&a;</root>',
  '<root xmlns:a="urn:test" xmlns:b="urn:test" a:x="1" b:x="2"/>',
  '<root><undeclared:element/></root>',
])('rejects malformed or unsupported XML: %s', (xml) => {
  expect(check(archive({ 'customXml/item.xml': xml })).findings).toContainEqual(
    expect.objectContaining({ rule: 'malformed-xml', part: 'customXml/item.xml' }),
  );
});

test('counts additional duplicates even when the original already contains one', () => {
  const relationships = (count: number) =>
    `<Relationships xmlns="${REL}">${Array.from({ length: count }, () => `<Relationship Id="url" Type="${R}/hyperlink" Target="https://example.com" TargetMode="External"/>`).join('')}</Relationships>`;
  const original = archive({ 'word/_rels/document.xml.rels': relationships(2) });
  const after = archive({ 'word/_rels/document.xml.rels': relationships(3) });
  expect(check(after, original)).toMatchObject({ errors: 1, existing: 1 });
});

const identifiedParagraph = '<w:p w14:paraId="1234ABCD"><w:r><w:t>Text</w:t></w:r></w:p>';
const alternateContent = (choice: string, fallback = identifiedParagraph) =>
  `<mc:AlternateContent><mc:Choice Requires="w14">${choice}</mc:Choice><mc:Fallback>${fallback}</mc:Fallback></mc:AlternateContent>`;
function paragraphArchive(body: string) {
  return archive({
    'word/document.xml': `<w:document xmlns:w="${W}" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" mc:Ignorable="w14"><w:body>${body}</w:body></w:document>`,
  });
}

test('accepts paragraph IDs reused across mutually exclusive nested alternatives before publication', async () => {
  const source = paragraphArchive(alternateContent(alternateContent(identifiedParagraph)));
  expect(check(source)).toMatchObject({ errors: 0, findings: [] });
  const { output } = await runOfficeJob(
    createOfficeScriptCode('docx', `return inputs['${SOURCE}'].bytes;`, {
      [SOURCE]: {
        name: 'a.docx',
        mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        size: source.length,
      },
    }),
    [source],
  );
  expect(output).toEqual(source);
});

test.each([
  ['same choice', alternateContent(identifiedParagraph + identifiedParagraph)],
  [
    'same fallback',
    alternateContent(identifiedParagraph, identifiedParagraph + identifiedParagraph),
  ],
  ['before a block', identifiedParagraph + alternateContent(identifiedParagraph)],
  ['after a block', alternateContent(identifiedParagraph) + identifiedParagraph],
  [
    'separate blocks',
    alternateContent(identifiedParagraph) + alternateContent(identifiedParagraph),
  ],
  [
    'nested active branch',
    alternateContent(identifiedParagraph + alternateContent(identifiedParagraph)),
  ],
])('still rejects paragraph ID duplicates in %s', (_name, body) => {
  expect(check(paragraphArchive(body)).findings).toContainEqual(
    expect.objectContaining({ rule: 'duplicate-paraId', severity: 'error' }),
  );
});

test('comparison reports a new paragraph ID duplicate within an existing alternative', () => {
  const original = paragraphArchive(alternateContent(identifiedParagraph));
  const edited = paragraphArchive(alternateContent(identifiedParagraph + identifiedParagraph));
  expect(check(edited, original)).toMatchObject({
    errors: 1,
    existing: 0,
    findings: [expect.objectContaining({ rule: 'duplicate-paraId' })],
  });
});

test('rejects corrupt script output before writing while allowing unchanged baseline defects', async () => {
  const source = archive({
    'word/_rels/document.xml.rels': `<Relationships xmlns="${REL}"><Relationship Id="old" Type="${R}/image" Target="media/absent.png"/></Relationships>`,
  });
  const inputs = {
    [SOURCE]: {
      name: 'a.docx',
      mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      size: source.length,
    },
  };
  const same = await runOfficeJob(
    createOfficeScriptCode('docx', `return inputs['${SOURCE}'].bytes;`, inputs, SOURCE),
    [source],
  );
  expect(same.output).toEqual(source);
  const script = `const parts = zip.unzipSync(inputs['${SOURCE}'].bytes);
    delete parts['word/document.xml']; return zip.zipSync(parts);`;
  await expect(
    runOfficeJob(createOfficeScriptCode('docx', script, inputs, SOURCE), [source]),
  ).rejects.toThrow('word/document.xml is missing');
});

test('script mutations of its inputs cannot replace the untouched comparison baseline', async () => {
  const source = archive();
  const code = createOfficeScriptCode(
    'docx',
    `
    const parts = zip.unzipSync(inputs['${SOURCE}'].bytes);
    const doc = new xml.DOMParser().parseFromString(zip.strFromU8(parts['word/document.xml']), 'application/xml');
    doc.documentElement.setAttributeNS('${R}', 'r:id', 'missing');
    parts['word/document.xml'] = zip.strToU8(new xml.XMLSerializer().serializeToString(doc));
    const output = zip.zipSync(parts);
    inputs['${SOURCE}'] = { bytes: output };
    return output;
  `,
    {
      [SOURCE]: {
        name: 'source.docx',
        mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        size: source.length,
      },
    },
    SOURCE,
  );
  await expect(runOfficeJob(code, [source])).rejects.toThrow('unknown-relationship');
});

function workbookArchive(sheetXml: string) {
  return zipSync(
    Object.fromEntries(
      Object.entries({
        '[Content_Types].xml': `<Types xmlns="${CT}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`,
        '_rels/.rels': `<Relationships xmlns="${REL}"><Relationship Id="main" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
        'xl/workbook.xml': `<workbook xmlns="${S}" xmlns:r="${R}"><sheets><sheet name="Sheet1" sheetId="1" r:id="s1"/></sheets></workbook>`,
        'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${REL}"><Relationship Id="s1" Type="${R}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
        'xl/worksheets/sheet1.xml': `<worksheet xmlns="${S}"><sheetData>${sheetXml}</sheetData></worksheet>`,
      }).map(([name, value]) => [name, strToU8(value)]),
    ),
  );
}

test('rejects worksheet formulas that start with "=" while allowing valid "=" expressions', () => {
  const broken = workbookArchive(
    '<row r="1"><c r="A1"><f>=SUM(B1:B2)</f><v>3</v></c><c r="A2"><f>  &#x3d;B1+B2</f><v>3</v></c></row>',
  );
  expect(check(broken, undefined, 100, 'xlsx')).toMatchObject({
    errors: 2,
    findings: [
      expect.objectContaining({
        rule: 'leading-equals-formula',
        part: 'xl/worksheets/sheet1.xml',
        location: 'A1',
        severity: 'error',
      }),
      expect.objectContaining({
        rule: 'leading-equals-formula',
        part: 'xl/worksheets/sheet1.xml',
        location: 'A2',
        severity: 'error',
      }),
    ],
  });

  const valid = workbookArchive(
    '<row r="1"><c r="A1"><f>IF(B1&lt;0,0,B1&#x3d;C1)</f><v>1</v></c><c r="A2"><f t="shared" si="0"/></c></row>',
  );
  expect(check(valid, undefined, 100, 'xlsx')).toMatchObject({ errors: 0, findings: [] });
});

test('comparison preserves untouched baseline leading-equals formulas while rejecting new ones', () => {
  const original = workbookArchive('<row r="1"><c r="A1"><f>=SUM(B1:B2)</f><v>3</v></c></row>');
  const untouched = workbookArchive(
    '<row r="1"><c r="A1"><f>=SUM(B1:B2)</f><v>3</v></c><c r="C1"><f>B1+B2</f><v>3</v></c></row>',
  );
  expect(check(untouched, original, 100, 'xlsx')).toMatchObject({
    errors: 0,
    existing: 1,
    findings: [],
  });

  const introduced = workbookArchive(
    '<row r="1"><c r="A1"><f>=SUM(B1:B2)</f><v>3</v></c><c r="C1"><f>=B1+B2</f><v>3</v></c></row>',
  );
  expect(check(introduced, original, 100, 'xlsx')).toMatchObject({
    errors: 1,
    existing: 1,
    findings: [
      expect.objectContaining({
        rule: 'leading-equals-formula',
        part: 'xl/worksheets/sheet1.xml',
        location: 'C1',
      }),
    ],
  });
});

test('blocks SheetJS script output when a formula includes a leading "="', async () => {
  const script = `
    const sheet = XLSX.utils.aoa_to_sheet([[1], [2]]);
    sheet.A3 = { t: 'n', f: '=SUM(A1:A2)', v: 3 };
    sheet['!ref'] = 'A1:A3';
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, 'Data');
    return XLSX.write(book, { bookType: 'xlsx', type: 'array' });
  `;
  await expect(runOfficeJob(createOfficeScriptCode('xlsx', script, {}))).rejects.toThrow(
    'leading-equals-formula',
  );
});
