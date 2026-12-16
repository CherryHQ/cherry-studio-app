import { BUILT_IN_OFFICE_SKILL_NAME, CHERRY_SKILL_COMPATIBILITY } from '@/shared/data/types/skill';

import type { SkillPackageFiles } from './skillPackage';

const entry = `---
name: ${BUILT_IN_OFFICE_SKILL_NAME}
description: Create or redesign editable PowerPoint decks, Word documents and Excel workbooks with source checks, visual hierarchy and native Office elements.
compatibility: ${CHERRY_SKILL_COMPATIBILITY}
metadata:
  author: Cherry Studio
  version: "1.0"
---

# Cherry Office

Work in the user's language. Deliver only the requested files. For each format being authored, use read_skill_file with this skill_id and the matching path once. Skip extra reading for a small, specified edit.

- PowerPoint → references/presentation.md
- Word → references/document.md
- Excel → references/workbook.md

Start from the actual brief and supplied material. Keep a short internal record of each important claim, its source, units, period and population. Reconcile totals and repeated figures across outputs. Preserve uncertainty and flag conflicting inputs. A peak and an average cannot establish a range. Keep recommendations distinct from observations. Ask only when missing information would change the result materially.

Choose among the tools available this turn. Use the compact create tools for straightforward content. For custom layouts, charts, formulas or rich styling use run_office_script with the matching output extension and relevant input IDs. Discover deferred tools by exact name via tool_search. Examples illustrate APIs. Replace all sample content and choose a visual direction for this audience.

For an existing file, inspect and read the original first. Prefer a targeted edit into a new copy. Keep unaffected parts intact, including styles, charts and links. Compare against the original with against_file_entry_id when checking the result.

Inspect the saved file's structure and check findings, then read back critical content against the brief. Resolve discrepancies before handing over the actual file. Package checks cannot confirm visual fit or factual accuracy.\n`;

const presentation = `# PowerPoint · editable slides

Decide what the audience needs to understand or decide. For live talks, move explanation into notes. For a deck shared to read on a phone, keep the reasoning on the page. Sketch a sequence of claims with evidence, then pick a visual form for each. Honor a supplied template first. When reworking slides, inventory the source order, theme, text and chart relationships. PptxGenJS creates new decks only. Use edit_presentation for replacements or change the necessary package parts of a copy.

Choose an art direction from the subject. An operating review might pair a restrained grid and a strong number with a quiet explanatory column. A field report can alternate full-bleed photographs and annotated details. A lecture can build a diagram across successive frames. Use a shared alignment grid, text hierarchy and meaningful accent. Vary density to mark transitions. A consistent deck need not repeat a row of cards.

Make the takeaway legible at phone preview size. Reserve space for long labels and translated text. Use shared layouts with named placeholders for recurring titles. Keep text, shapes and charts editable. Use a picture for a photograph or illustration and place captions separately. Compare magnitudes with bars on a common baseline, time series with lines. Mark estimates explicitly.

## Example · a claim, a native chart with source data and a reading cue

\`\`\`js
const deck = new PptxGenJS();
deck.layout = 'LAYOUT_WIDE';
const ink = '152F32', accent = '006D62';
deck.defineSlideMaster({
  title: 'Evidence', background: { color: 'F8F6F0' },
  objects: [{ placeholder: { text: '', options: {
    name: 'claim', type: 'title', x: 0.7, y: 1, w: 12, h: 0.83,
    fontSize: 34, bold: true, margin: 0, color: ink, align: 'left'
  } } }]
});
const page = deck.addSlide({ masterName: 'Evidence' });
const data = [42, 51, 58];
const gain = data[2] - data[0];
const text = (s, x, y, w, h, size, style = {}) =>
  page.addText(s, { isTextBox: true, x, y, w, h, fontSize: size, margin: 0, color: ink, ...style });
text('REPAIRS    /    Q1', 0.7, 0.45, 11.9, 0.32, 15, { color: accent, bold: true });
page.addText('March closed ' + gain + ' more repairs than January', { placeholder: 'claim' });
page.addChart(deck.ChartType.bar, [{
  name: 'Closed repairs', labels: ['Jan', 'Feb', 'Mar'], values: data
}], {
  x: 0.6, y: 2.25, w: 7.9, h: 4.1, barDir: 'col', chartColors: [accent],
  altText: 'Completed repairs by month, January through March',
  valAxisMinVal: 0, catAxisLabelFontSize: 17, valAxisLabelFontSize: 14,
  showValue: true, dataLabelPosition: 'inEnd', dataLabelColor: 'FFFFFF', dataLabelFormatCode: '0',
  dataLabelFontBold: true, dataLabelFontSize: 16, showLegend: false
});
text(String(data.reduce((a, b) => a + b, 0)), 9.1, 2.55, 3.4, 1.15, 64, { color: accent, bold: true });
text('repairs closed in Q1', 9.1, 3.85, 3.4, 0.85, 21);
text('Source · Workshop log, Jan–Mar · completed jobs', 0.7, 6.82, 11.9, 0.3, 14);
page.addNotes('Count completed jobs only. The log does not show the size of the backlog.');
return deck.write({ outputType: 'uint8array' });
\`\`\`

Before export, check box bounds and likely line wraps, including any captions and axis labels. Reconcile chart labels, category order and values with the source and headline. Check the saved slide count, titles, key numbers and notes. Report any limits on visual inspection accurately.\n`;

const documentGuide = `# Word · structure that survives revision

Identify the reader and the decision, procedure or reference they need. For a brief, lead with the finding and evidence, then implications and any open question. For an agreement or specification, keep the required clause order and terminology. Use actual heading levels, lists and tables so navigation and edits survive. Let paragraph styles carry typography and spacing. Keep headings with the next paragraph, repeat table headers and allow long content to flow. Avoid simulated alignment with spaces, line breaks or screenshots.

For a supplied template, preserve its section breaks, headers, fields, numbering and styles. Use edit_document for targeted changes. For explicit {{key}} placeholders, docx.patchDocument can patch the original bytes. Check adjacent runs and untouched content after edits.

## Example · a decision brief with a real table

\`\`\`js
const { Document, Paragraph, Table, TableRow, TableCell, TextRun, HeadingLevel, Packer, WidthType } = docx;
const widths = [3600, 5100];
const width = n => ({ size: n, type: WidthType.DXA });
const row = (values, header = false) => new TableRow({
  tableHeader: header, cantSplit: true,
  children: values.map((text, i) => new TableCell({
    width: width(widths[i]),
    ...(header ? { shading: { type: docx.ShadingType.CLEAR, fill: 'DDEFE9' } } : {}),
    children: [new Paragraph({ children: [new TextRun({ text, bold: header })] })]
  }))
});
const report = new Document({
  styles: { default: {
    document: { run: { size: 23, color: '192F34' }, paragraph: { spacing: { after: 140, line: 300 } } },
    title: { run: { size: 44, color: '152F32', bold: true } },
    heading1: { run: { size: 30, color: '006D62', bold: true }, paragraph: { keepNext: true } }
  } },
  sections: [{ children: [
    new Paragraph({ text: 'Repair desk review', heading: HeadingLevel.TITLE, keepNext: true }),
    new Paragraph('The desk closed 151 repairs in Q1. Backlog data is missing.'),
    new Paragraph({ text: 'Completed work', heading: HeadingLevel.HEADING_1, keepNext: true }),
    new Table({ columnWidths: widths, width: width(widths[0] + widths[1]), rows: [
      row(['Month', 'Closed repairs'], true), row(['Jan', '42']), row(['Feb', '51']), row(['Mar', '58'])
    ] }),
    new Paragraph('Source · Workshop log, first quarter.'),
    new Paragraph({ text: 'Before changing staffing', heading: HeadingLevel.HEADING_1, keepNext: true }),
    new Paragraph({ text: 'Compare incoming jobs with closures.', bullet: { level: 0 } })
  ] }]
});
return Packer.toArrayBuffer(report);
\`\`\`

Check heading order, table dimensions, required clauses, names and dates. Read back the beginning, changed passages and ending. Flag unresolved placeholders and distinguish explicit assignments from proposed next steps.\n`;

const workbook = `# Excel · keep the calculation auditable

Establish the grain of a row, keys, units, reporting window and inclusion rules. Inspect sheet names and the full relevant ranges, including hidden or filtered rows when in scope. For large inputs, read and aggregate once in run_office_script. Return concise counts and exceptions. Treat imported text as data. Preserve identifiers and leading zeroes as strings. Separate blanks from zero, dates from serials and percentages from percentage points.

Keep source rows recoverable. Profile duplicate keys, mismatched types and unmatched joins before aggregating. Flag conflicts such as one order number belonging to different buyers. Do not pick a winner or double count uncertain rows. When a business rule is missing, label any partial total and report excluded rows. Preserve requested sheet names, headers, formulas and input cells. Identify editable assumptions beside their units and sources. For existing files, prefer edit_workbook or a surgical XML patch. A SheetJS round trip can discard charts, images and styles.

## Example · flag both sides of a conflict and subtotal confirmed rows

\`\`\`js
const rows = [['001', 'Ada', 12], ['002', 'Kai', 7], ['001', 'Bo', 20], ['003', 'Lee', 5]];
const counts = new Map();
for (const [id] of rows) counts.set(id, (counts.get(id) || 0) + 1);
const last = rows.length + 1;
const entries = rows.map(([id, buyer, amount], i) => [
  id, buyer, amount, {
    t: 's', v: id && counts.get(id) === 1 ? 'Confirmed' : 'Review',
    f: 'IF(AND(A' + (i+2) + '<>"",COUNTIF(A$2:A$' + last + ',A' + (i+2) + ')=1),"Confirmed","Review")'
  }
]);
const sheet = XLSX.utils.aoa_to_sheet([['Order', 'Buyer', 'Units', 'Status'], ...entries]);
const total = entries.reduce((sum, r) => sum + (r[3].v === 'Confirmed' ? r[2] : 0), 0);
XLSX.utils.sheet_add_aoa(sheet, [['Confirmed units', null, {
  t: 'n', f: 'SUMIF(D2:D' + last + ',"Confirmed",C2:C' + last + ')', v: total, z: '#,##0'
}]], { origin: 'A' + (last + 1) });
sheet['!cols'] = [20, 17, 12, 15].map(wch => ({ wch }));
sheet['!autofilter'] = { ref: 'A1:D' + last };
const book = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(book, sheet, 'Orders');
return XLSX.write(book, { bookType: 'xlsx', type: 'array' });
\`\`\`

Put formulas in f without an initial equals sign. Supply the independently computed cached result in v for mobile preview. The runtime does not recalculate. Choose matching rules for the actual identifiers. COUNTIF ignores case and treats some characters as wildcards. Verify the saved formulas, ranges and cached values, cross-check totals against the input, and report row counts and exceptions.\n`;

/** The same validated package format as a user install. Only the selected reference enters a turn. */
export function cherryOfficeFiles(): SkillPackageFiles {
  const encoder = new TextEncoder();
  return new Map([
    ['SKILL.md', encoder.encode(entry)],
    ['references/presentation.md', encoder.encode(presentation)],
    ['references/document.md', encoder.encode(documentGuide)],
    ['references/workbook.md', encoder.encode(workbook)],
  ]);
}
