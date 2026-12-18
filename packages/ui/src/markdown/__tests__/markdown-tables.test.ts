import {
  extractMarkdownTable,
  formatMarkdownTableAsCsv,
  formatSeriesAsCsv,
  formatSeriesAsMarkdownTable,
  hasMarkdownTable,
} from '../markdown-tables';
import { splitMarkdownBlocks } from '../split-markdown-blocks';

describe('markdown-tables', () => {
  const sampleTable = [
    '| Model | Latency (ms) | Notes |',
    '| :--- | ---: | :---: |',
    '| Alpha | 120 | Fast, "quoted" |',
    '| Beta \\| v2 | 240 | Stable |',
  ].join('\n');

  test('detects and parses GFM tables with alignments and escaped pipes', () => {
    expect(hasMarkdownTable(`Intro\n\n${sampleTable}\n\nTail`)).toBe(true);
    expect(hasMarkdownTable('Plain paragraph without a table')).toBe(false);
    expect(hasMarkdownTable('```md\n| A | B |\n| - | - |\n| 1 | 2 |\n```')).toBe(false);

    const parsed = extractMarkdownTable(sampleTable);
    expect(parsed).toEqual({
      alignments: ['left', 'right', 'center'],
      headers: ['Model', 'Latency (ms)', 'Notes'],
      markdown: sampleTable,
      rows: [
        ['Alpha', '120', 'Fast, "quoted"'],
        ['Beta | v2', '240', 'Stable'],
      ],
    });
  });

  test('formats parsed tables as RFC 4180 CSV', () => {
    const parsed = extractMarkdownTable(sampleTable)!;
    expect(formatMarkdownTableAsCsv(parsed)).toBe(
      ['Model,Latency (ms),Notes', 'Alpha,120,"Fast, ""quoted"""', 'Beta | v2,240,Stable'].join(
        '\n',
      ),
    );
  });

  test('serializes chart series to Markdown table and CSV', () => {
    const points = [
      { label: 'Q1, 2026', value: 120 },
      { label: 'Q2 | "Peak"', value: 245 },
    ];
    expect(formatSeriesAsMarkdownTable(['Label', 'Revenue'], points)).toBe(
      [
        '| Label | Revenue |',
        '| --- | ---: |',
        '| Q1, 2026 | 120 |',
        '| Q2 \\| "Peak" | 245 |',
      ].join('\n'),
    );
    expect(formatSeriesAsCsv(['Label', 'Revenue'], points)).toBe(
      ['Label,Revenue', '"Q1, 2026",120', '"Q2 | ""Peak""",245'].join('\n'),
    );
  });

  test('splitMarkdownBlocks splits settled tables when splitTables is enabled and keeps streaming tails intact', () => {
    const doc = `Before\n\n${sampleTable}\n\nAfter`;
    const settled = splitMarkdownBlocks(doc, false, {}, { splitTables: true });
    expect(settled).toEqual([
      { kind: 'markdown', key: '0', markdown: 'Before\n\n' },
      { kind: 'table', key: 'table:0', markdown: sampleTable },
      { kind: 'markdown', key: String(`Before\n\n${sampleTable}\n`.length), markdown: '\nAfter' },
    ]);

    // While streaming a table at the document tail, keep it in markdown so rows do not flicker.
    const streamingTail = splitMarkdownBlocks(
      `Before\n\n${sampleTable}`,
      true,
      {},
      { splitTables: true },
    );
    expect(streamingTail).toEqual([
      { kind: 'markdown', key: '0', markdown: `Before\n\n${sampleTable}` },
    ]);

    // When splitTables is omitted, tables remain part of markdown segments.
    const defaultSplit = splitMarkdownBlocks(doc, false, {});
    expect(defaultSplit).toEqual([{ kind: 'markdown', key: '0', markdown: doc }]);
  });
});
