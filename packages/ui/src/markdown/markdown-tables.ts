export type MarkdownTableAlignment = 'left' | 'center' | 'right' | null;

export type ParsedMarkdownTable = {
  alignments: MarkdownTableAlignment[];
  headers: string[];
  markdown: string;
  rows: string[][];
};

const TABLE_DELIMITER_ROW_RE =
  /^[ \t]*\|?[ \t]*:?-{1,}:?[ \t]*(?:\|[ \t]*:?-{1,}:?[ \t]*)*\|?[ \t]*$/;
const FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})/;

/** Fast pre-check so ordinary prose without pipe tables never loads `markdown-it`. */
export function hasMarkdownTable(markdown: string): boolean {
  if (!markdown.includes('|')) return false;
  const lines = markdown.split(/\r\n?|\n/);
  let openFence: { char: string; length: number } | null = null;
  let prevLineHasPipe = false;

  for (const line of lines) {
    const fenceMatch = FENCE_OPEN_RE.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (!openFence) {
        openFence = { char: marker[0], length: marker.length };
      } else if (
        marker[0] === openFence.char &&
        marker.length >= openFence.length &&
        line.trim() === marker
      ) {
        openFence = null;
      }
      prevLineHasPipe = false;
      continue;
    }
    if (openFence) continue;

    if (
      prevLineHasPipe &&
      line.includes('|') &&
      line.includes('-') &&
      TABLE_DELIMITER_ROW_RE.test(line)
    ) {
      return true;
    }
    prevLineHasPipe = line.includes('|');
  }
  return false;
}

/** Splits one GFM pipe-table row into trimmed cells while respecting escaped pipes (`\|`). */
function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) trimmed = trimmed.slice(0, -1);

  const cells: string[] = [];
  let current = '';
  for (let i = 0; i < trimmed.length; i += 1) {
    const char = trimmed[i];
    if (char === '\\' && trimmed[i + 1] === '|') {
      current += '|';
      i += 1;
      continue;
    }
    if (char === '|') {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += char;
  }
  cells.push(current.trim());
  return cells;
}

function parseAlignment(cell: string): MarkdownTableAlignment {
  const token = cell.trim();
  const left = token.startsWith(':');
  const right = token.endsWith(':');
  if (left && right) return 'center';
  if (right) return 'right';
  if (left) return 'left';
  return null;
}

function normalizeRow(cells: readonly string[], columnCount: number): string[] {
  if (cells.length === columnCount) return [...cells];
  if (cells.length > columnCount) return cells.slice(0, columnCount);
  return [...cells, ...Array.from({ length: columnCount - cells.length }, () => '')];
}

/** Parses one standalone GFM pipe table into headers, alignments, and rows. */
export function extractMarkdownTable(markdown: string): ParsedMarkdownTable | null {
  const lines = markdown
    .trim()
    .split(/\r\n?|\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length < 2) return null;

  const headerLine = lines[0];
  const delimiterLine = lines[1];
  if (!headerLine || !delimiterLine) return null;
  if (
    !headerLine.includes('|') ||
    !delimiterLine.includes('|') ||
    !TABLE_DELIMITER_ROW_RE.test(delimiterLine)
  ) {
    return null;
  }

  const headers = splitTableRow(headerLine);
  const delimiters = splitTableRow(delimiterLine);
  if (headers.length === 0 || delimiters.length !== headers.length) return null;

  const alignments = delimiters.map(parseAlignment);
  const rows = lines.slice(2).map((line) => normalizeRow(splitTableRow(line), headers.length));

  return {
    alignments,
    headers,
    markdown: markdown.trim(),
    rows,
  };
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

/** Formats parsed table headers and rows as RFC 4180 CSV. */
export function formatMarkdownTableAsCsv(
  table: Pick<ParsedMarkdownTable, 'headers' | 'rows'>,
): string {
  return [table.headers, ...table.rows]
    .map((row) => row.map((cell) => escapeCsvCell(cell)).join(','))
    .join('\n');
}

function escapeMarkdownTableCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\r\n?|\n/g, ' ');
}

/** Formats a chart point series as a two-column GFM Markdown table. */
export function formatSeriesAsMarkdownTable(
  headers: readonly [string, string],
  points: readonly { label: string; value: number | string | null }[],
): string {
  const [labelHeader, valueHeader] = headers;
  const headerRow = `| ${escapeMarkdownTableCell(labelHeader)} | ${escapeMarkdownTableCell(valueHeader)} |`;
  const separatorRow = '| --- | ---: |';
  const bodyRows = points.map(
    ({ label, value }) =>
      `| ${escapeMarkdownTableCell(label)} | ${escapeMarkdownTableCell(value === null ? '' : String(value))} |`,
  );
  return [headerRow, separatorRow, ...bodyRows].join('\n');
}

/** Formats a chart point series as a two-column RFC 4180 CSV document. */
export function formatSeriesAsCsv(
  headers: readonly [string, string],
  points: readonly { label: string; value: number | string | null }[],
): string {
  return formatMarkdownTableAsCsv({
    headers: [headers[0], headers[1]],
    rows: points.map(({ label, value }) => [label, value === null ? '' : String(value)]),
  });
}
