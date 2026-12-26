import { OfficeGenerationError, type WorkbookFormulaCell, type WorkbookSpec } from './officeSpec';

export type ResolvedWorkbookFormula = {
  readonly sheet: string;
  readonly cell: string;
  readonly formula: string;
  readonly expectedValue: number;
};

export type ExpectedWorkbookSheet = {
  readonly name: string;
  readonly nonNullCells: number;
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

type ExactDecimal = {
  readonly coeff: bigint;
  readonly exp: number;
};

const EXCEL_MAX_COLUMNS = 16_384;
const EXCEL_MAX_ROWS = 1_048_576;
const DECIMAL_NUMBER_PATTERN = /^([+-]?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/;
const MAX_DECIMAL_EXPONENT_SPAN = 30;
const MAX_SUM_CELL_VISITS = 200_000;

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

function normalizeDecimal(coeff: bigint, exp: number): ExactDecimal {
  if (coeff === 0n) return { coeff: 0n, exp: 0 };
  let value = coeff;
  let scale = exp;
  while (value % 10n === 0n) {
    value /= 10n;
    scale += 1;
  }
  return { coeff: value, exp: scale };
}

function parseExactDecimal(value: number): ExactDecimal | null {
  if (!Number.isFinite(value)) return null;
  if (value === 0) return { coeff: 0n, exp: 0 };
  const match = DECIMAL_NUMBER_PATTERN.exec(String(value));
  if (!match) return null;
  const sign = match[1] === '-' ? '-' : '';
  const intPart = match[2]!;
  const fracPart = match[3] ?? '';
  const expPart = match[4] ? Number(match[4]) : 0;
  if (!Number.isSafeInteger(expPart)) return null;
  return normalizeDecimal(BigInt(`${sign}${intPart}${fracPart}`), expPart - fracPart.length);
}

function formatExactDecimal(decimal: ExactDecimal): string {
  if (decimal.coeff === 0n) return '0';
  const negative = decimal.coeff < 0n;
  const abs = (negative ? -decimal.coeff : decimal.coeff).toString();
  const sign = negative ? '-' : '';
  if (decimal.exp === 0) return `${sign}${abs}`;
  return `${sign}${abs}e${decimal.exp > 0 ? '+' : ''}${decimal.exp}`;
}

function sumExactNumbers(values: readonly number[], range: string): number {
  if (values.length === 0) return 0;

  const terms: ExactDecimal[] = [];
  let minExp = Number.POSITIVE_INFINITY;
  for (const value of values) {
    if (Number.isInteger(value) && !Number.isSafeInteger(value)) {
      throw new OfficeGenerationError(
        `SUM range "${range}" exceeds safe integer precision in create_workbook; use run_office_script instead.`,
      );
    }
    const decimal = parseExactDecimal(value);
    if (!decimal) {
      throw new OfficeGenerationError(
        `SUM range "${range}" contains a non-finite number that create_workbook cannot sum.`,
      );
    }
    if (decimal.coeff !== 0n) {
      terms.push(decimal);
      if (decimal.exp < minExp) minExp = decimal.exp;
    }
  }
  if (terms.length === 0) return 0;

  let totalCoeff = 0n;
  for (const term of terms) {
    const shift = term.exp - minExp;
    if (shift > MAX_DECIMAL_EXPONENT_SPAN) {
      throw new OfficeGenerationError(
        `SUM range "${range}" exceeds exact decimal precision in create_workbook; use run_office_script instead.`,
      );
    }
    totalCoeff += term.coeff * 10n ** BigInt(shift);
  }

  const normalized = normalizeDecimal(totalCoeff, minExp);
  if (normalized.coeff === 0n) return 0;

  const numeric = Number(formatExactDecimal(normalized));
  if (!Number.isFinite(numeric)) {
    throw new OfficeGenerationError(
      `SUM range "${range}" exceeds exact numeric bounds in create_workbook; use run_office_script instead.`,
    );
  }
  if (normalized.exp >= 0 && !Number.isSafeInteger(numeric)) {
    throw new OfficeGenerationError(
      `SUM range "${range}" exceeds safe integer precision in create_workbook; use run_office_script instead.`,
    );
  }
  const roundTrip = parseExactDecimal(numeric);
  if (!roundTrip || roundTrip.coeff !== normalized.coeff || roundTrip.exp !== normalized.exp) {
    throw new OfficeGenerationError(
      `SUM range "${range}" exceeds exact numeric precision in create_workbook; use run_office_script instead.`,
    );
  }
  return Object.is(numeric, -0) ? 0 : numeric;
}

/**
 * Validates structured `create_workbook` formula cells (same-sheet contiguous numeric SUM ranges),
 * computes exact saved cached values, and leaves plain `"=..."` strings untouched as literal text.
 */
export function resolveWorkbookFormulas(spec: WorkbookSpec): {
  readonly spec: PreparedWorkbookSpec;
  readonly formulas: readonly ResolvedWorkbookFormula[];
  readonly sheets: readonly ExpectedWorkbookSheet[];
} {
  const formulas: ResolvedWorkbookFormula[] = [];
  const sheets: ExpectedWorkbookSheet[] = [];
  let totalCellVisits = 0;

  const preparedSheets = spec.sheets.map((sheet) => {
    const rowCount = sheet.rows.length;
    const colCount = sheet.rows[0]?.length ?? 0;
    const rangeCache = new Map<string, number>();
    let nonNullCells = 0;

    const preparedRows = sheet.rows.map((row, rowIndex) =>
      row.map((cell, colIndex): PreparedWorkbookCell => {
        if (cell !== null) nonNullCells += 1;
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

        const rangeKey = `${start.col}:${start.row}:${end.col}:${end.row}`;
        let expectedValue = rangeCache.get(rangeKey);
        if (expectedValue === undefined) {
          const rangeSize = (end.row - start.row + 1) * (end.col - start.col + 1);
          totalCellVisits += rangeSize;
          if (totalCellVisits > MAX_SUM_CELL_VISITS) {
            throw new OfficeGenerationError(
              `Workbook SUM ranges exceed create_workbook complexity limits; use run_office_script instead.`,
            );
          }

          const values: number[] = [];
          for (let r = start.row; r <= end.row; r++) {
            const sourceRow = sheet.rows[r - 1]!;
            for (let c = start.col; c <= end.col; c++) {
              const input = sourceRow[c - 1];
              if (isFormulaCell(input)) {
                throw new OfficeGenerationError(
                  `SUM range "${cell.range}" in sheet "${sheet.name}" cell ${cellAddress} references another formula cell (${formatCoordinate(c, r)}); use run_office_script for chained formulas.`,
                );
              }
              if (input === null) continue;
              if (typeof input !== 'number' || !Number.isFinite(input)) {
                throw new OfficeGenerationError(
                  `SUM range "${cell.range}" in sheet "${sheet.name}" cell ${cellAddress} includes non-numeric cell ${formatCoordinate(c, r)}; create_workbook SUM only accepts finite numbers or empty cells.`,
                );
              }
              values.push(input);
            }
          }

          expectedValue = sumExactNumbers(values, cell.range);
          rangeCache.set(rangeKey, expectedValue);
        }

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

    sheets.push({ name: sheet.name, nonNullCells });
    return {
      ...sheet,
      rows: preparedRows,
    };
  });

  return {
    spec: { ...spec, sheets: preparedSheets },
    formulas,
    sheets,
  };
}
