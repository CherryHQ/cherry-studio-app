import { getBuiltInSkillFiles } from '@cherrystudio/mobile-skills/files';
import { strFromU8, unzipSync } from 'fflate';

import type { OfficeFormat } from '../officeSpec';
import { createOfficeScriptCode } from '../runOfficeScript';
import { runOfficeJob } from './_officeJob';

const files = getBuiltInSkillFiles('cherry-office');

async function example(name: string, format: OfficeFormat) {
  const guide = new TextDecoder().decode(files.get(`references/${name}.md`));
  const script = guide.split('```js\n')[1]?.split('```')[0];
  if (!script) throw new Error(`Missing ${name} example`);
  const { output, value } = await runOfficeJob(createOfficeScriptCode(format, script, {}));
  expect(value).toBe(output?.length);
  return unzipSync(output!);
}

describe('Cherry Office references in the app’s Office job', () => {
  test('saves native text, a chart with its data and separate speaker notes', async () => {
    const parts = await example('presentation', 'pptx');
    const slide = strFromU8(parts['ppt/slides/slide1.xml']);
    const layout = strFromU8(parts['ppt/slideLayouts/slideLayout2.xml']);
    expect(layout).toContain('name="Evidence"');
    expect(layout).toContain('sz="3600"');
    expect(slide).toContain('<a:schemeClr val="accent1"');
    const theme = strFromU8(parts['ppt/theme/theme1.xml']);
    expect(theme).toContain('<a:accent1><a:srgbClr val="006D62"');
    expect(theme).toContain('<a:latin typeface="Cambria"');
    expect(strFromU8(parts['ppt/presentation.xml'])).toContain('name="Operations"');
    expect(slide).toMatch(/<p:ph\b[^>]+type="title"/);
    expect(slide).toContain('txBox="1"');
    expect(slide).toContain('March closed 16 more repairs than January');
    expect(slide).toContain('>151<');
    expect(slide).toContain('<c:chart');
    expect(strFromU8(parts['ppt/notesSlides/notesSlide1.xml'])).toContain('backlog');
    const chart = strFromU8(parts['ppt/charts/chart1.xml']);
    expect(chart).toContain('Closed repairs');
    expect(chart).toContain('<c:dLblPos val="inEnd"');
    expect(chart).toMatch(/<a:defRPr[^>]+b="1"[^>]+sz="1600"/);
    const embedded = Object.keys(parts).find(
      (path) => path.startsWith('ppt/embeddings/') && path.endsWith('.xlsx'),
    );
    const data = unzipSync(parts[embedded!]);
    const worksheet = strFromU8(data['xl/worksheets/sheet1.xml']);
    for (const count of [42, 51, 58]) expect(worksheet).toContain(`<v>${count}</v>`);
  });

  test('uses Word structure for headings, repeating table headers and lists', async () => {
    const parts = await example('document', 'docx');
    const xml = strFromU8(parts['word/document.xml']);
    expect(xml).toContain('w:val="Heading1"');
    const styles = strFromU8(parts['word/styles.xml']);
    const heading = styles.match(/<w:style\b[^>]*w:styleId="Heading1"[\s\S]*?<\/w:style>/)?.[0];
    expect(heading).toContain('w:ascii="Arial"');
    expect(heading).toContain('w:before="240"');
    expect(heading).toContain('w:after="120"');
    expect(xml).toContain('<w:keepNext');
    expect(xml).toContain('<w:tbl>');
    expect(xml).toContain('<w:tblHeader');
    for (const width of [3600, 5100]) {
      expect(xml).toContain(`<w:gridCol w:w="${width}"`);
      expect(xml).toContain(`<w:tcW w:type="dxa" w:w="${width}"`);
    }
    expect(xml).toContain('<w:numPr>');
    expect(xml).toContain('151 repairs');
  });

  test('retains both conflicting IDs and excludes them from the cached subtotal', async () => {
    const parts = await example('workbook', 'xlsx');
    const xml = strFromU8(parts['xl/worksheets/sheet1.xml']);
    expect(xml.match(/>001</g)).toHaveLength(2);
    expect(xml.match(/>Review</g)).toHaveLength(2);
    expect(xml.match(/COUNTIF\(A\$2:A\$5,A[2-5]\)/g)).toHaveLength(4);
    expect(xml).toContain('SUMIF(D2:D5,');
    expect(xml).toContain('C2:C5)</f><v>12</v>');
    expect(xml).toContain('autoFilter ref="A1:D5"');
  });
});
