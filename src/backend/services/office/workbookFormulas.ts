import { OfficeGenerationError, type WorkbookFormulaCell, type WorkbookSpec } from './officeSpec';

export type ResolvedWorkbookFormula = {
  readonly sheet: string;
  readonly cell: string;
  readonly formula: string;
  readonly expectedValue: number;
};

type SheetJsFormulaCell = {
  readonly t: 'n';
  readonly f: string;
  readonly v: number;
};

type PreparedWorkbookCell = string | number | boolean | null | SheetJsFormulaCell;

export type PreparedWorkbookSpec = Omit<WorkbookSpec, 'sheets'> & {
  readonly sheets: readonly (Omit<WorkbookSpec['sheets'][number], 'rows'> & {
    readonly rows: readonly (readonly PreparedWorkbookCell[])[];
  })[];
};

const EXCEL_MAX_COLUMNS = 16_384;
const EXCEL_MAX_ROWS = 1_048_576;
const DECIMAL_PATTERN = /^([+-]?)(\d+)(?:\.(\d+))?$/;

function isFormulaCell(cell: unknown): cell is WorkbookFormulaCell {
  return typeof cell === 'object' && cell !== null && 'op' in cell && cell.op === 'sum';
}

function parseCoordinate(value: string): { col: number; row: number } {
  const match = /^([A-Z]{1,3})([1-9][0-9]{0,6})$/.exec(value);
  if (!match) throw new OfficeGenerationError(`Invalid A1 cell coordinate "${value}".`);
  let col = 0;
  for (const char of match[1]!) col = col * 26 + char.charCodeAt(0) - 64;
  const row = Number(match[2]);
  if (col < 1 || col > EXCEL_MAX_COLUMNS || row < 1 || row > EXCEL_MAX_ROWS) {
    throw new OfficeGenerationError(`Cell coordinate "${value}" is outside the Excel grid.`);
  }
  return { col, row };
}

function formatCoordinate(col: number, row: number): string {
  let remaining = col;
  let letters = '';
  while (remaining > 0) {
    remaining -= 1;
    letters = String.fromCharCode(65 + (remaining % 26)) + letters;
    remaining = Math.floor(remaining / 26);
  }
  return `${letters}${row}`;
}

function parseRange(range: string) {
  const [startRaw, endRaw, extra] = range.split(':');
  if (!startRaw || !endRaw || extra !== undefined) {
    throw new OfficeGenerationError(`Invalid SUM range "${range}".`);
  }
  const start = parseCoordinate(startRaw);
  const end = parseCoordinate(endRaw);
  if (start.col > end.col || start.row > end.row) {
    throw new OfficeGenerationError(`SUM range "${range}" endpoints are reversed.`);
  }
  return { start, end };
}

function parseDecimalParts(value: number) {
  const match = DECIMAL_PATTERN.exec(String(value));
  if (!match) return null;
  const frac = match[3] ?? '';
  return { sign: match[1] ?? '', integer: match[2]!, frac, digits: frac.length };
}

function sumExactNumbers(values: readonly number[], range: string): number {
  if (values.length === 0) return 0;

  if (values.every((value) => Number.isSafeInteger(value))) {
    let total = 0;
    for (const value of values) {
      total += value;
      if (!Number.isSafeInteger(total)) {
        throw new OfficeGenerationError(
          `SUM range "${range}" exceeds safe integer precision in create_workbook; use run_office_script instead.`,
        );
      }
    }
    return Object.is(total, -0) ? 0 : total;
  }

  let maxScale = 0;
  const parsed: NonNullable<ReturnType<typeof parseDecimalParts>>[] = [];
  for (const value of values) {
    const parts = parseDecimalParts(value);
    if (!parts || parts.digits > 6) {
      parsed.length = 0;
      break;
    }
    parsed.push(parts);
    if (parts.digits > maxScale) maxScale = parts.digits;
  }

  if (parsed.length === values.length && maxScale > 0) {
    const factor = 10 ** maxScale;
    let scaledTotal = 0;
    let safe = true;
    for (const parts of parsed) {
      const scaled = Number(`${parts.sign}${parts.integer}${parts.frac.padEnd(maxScale, '0')}`);
      if (!Number.isSafeInteger(scaled)) {
        safe = false;
        break;
      }
      scaledTotal += scaled;
      if (!Number.isSafeInteger(scaledTotal)) {
        safe = false;
        break;
      }
    }
    if (safe) {
      const result = scaledTotal / factor;
      return Object.is(result, -0) ? 0 : result;
    }
  }

  let total = 0;
  for (const value of values) {
    total += value;
    if (!Number.isFinite(total)) {
      throw new OfficeGenerationError(`SUM range "${range}" overflowed finite numeric bounds.`);
    }
  }
  return Object.is(total, -0) ? 0 : total;
}

/**
 * Validates structured `create_workbook` formula cells (same-sheet contiguous numeric SUM ranges),
 * computes exact saved cached values, and leaves plain `"=..."` strings untouched as literal text.
 */
export function resolveWorkbookFormulas(spec: WorkbookSpec): {
  readonly spec: PreparedWorkbookSpec;
  readonly formulas: readonly ResolvedWorkbookFormula[];
} {
  const formulas: ResolvedWorkbookFormula[] = [];
  const preparedSheets = spec.sheets.map((sheet) => {
    const rowCount = sheet.rows.length;
    const colCount = sheet.rows[0]?.length ?? 0;
    const preparedRows = sheet.rows.map((row, rowIndex) =>
      row.map((cell, colIndex): PreparedWorkbookCell => {
        if (!isFormulaCell(cell)) return cell;

        const targetRow = rowIndex + 1;
        const targetCol = colIndex + 1;
        const cellAddress = formatCoordinate(targetCol, targetRow);
        const { start, end } = parseRange(cell.range);

        if (end.row > rowCount || end.col > colCount) {
          throw new OfficeGenerationError(
            `SUM range "${cell.range}" in sheet "${sheet.name}" cell ${cellAddress} extends outside the sheet bounds (${formatCoordinate(colCount, rowCount)}).`,
          );
        }
        if (
          targetRow >= start.row &&
          targetRow <= end.row &&
          targetCol >= start.col &&
          targetCol <= end.col
        ) {
          throw new OfficeGenerationError(
            `SUM range "${cell.range}" in sheet "${sheet.name}" cell ${cellAddress} cannot reference itself.`,
          );
        }

        const values: number[] = [];
        for (let r = start.row; r <= end.row; r++) {
          for (let c = start.col; c <= end.col; c++) {
            const input = sheet.rows[r - 1]![c - 1];
            const inputAddress = formatCoordinate(c, r);
            if (isFormulaCell(input)) {
              throw new OfficeGenerationError(
                `SUM range "${cell.range}" in sheet "${sheet.name}" cell ${cellAddress} references another formula cell (${inputAddress}); use run_office_script for chained formulas.`,
              );
            }
            if (input === null) continue;
            if (typeof input !== 'number' || !Number.isFinite(input)) {
              throw new OfficeGenerationError(
                `SUM range "${cell.range}" in sheet "${sheet.name}" cell ${cellAddress} includes non-numeric cell ${inputAddress}; create_workbook SUM only accepts finite numbers or empty cells.`,
              );
            }
            values.push(input);
          }
        }

        const expectedValue = sumExactNumbers(values, cell.range);
        const formula = `SUM(${formatCoordinate(start.col, start.row)}:${formatCoordinate(end.col, end.row)})`;
        formulas.push({
          sheet: sheet.name,
          cell: cellAddress,
          formula,
          expectedValue,
        });
        return { t: 'n', f: formula, v: expectedValue };
      }),
    );

    return {
      ...sheet,
      rows: preparedRows,
    };
  });

  return {
    spec: { ...spec, sheets: preparedSheets },
    formulas,
  };
}
