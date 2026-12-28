import { utils } from '@e965/xlsx';

import { FileOperationError } from '../../errors';
import { readWorkbook } from '../../textExtraction/office';
import { type DataRow, rowReader } from '../query';

export function workbookRows(
  bytes: Uint8Array,
  sheetName: string | undefined,
  visit: (row: DataRow) => void,
) {
  const book = readWorkbook(bytes);
  const name = sheetName ?? book.SheetNames[0];
  if (!name || !book.SheetNames.includes(name)) throw new FileOperationError('Sheet not found.');
  const sheet = book.Sheets[name]!;
  if (!sheet['!ref'] || (sheet['!fullref'] && sheet['!fullref'] !== sheet['!ref']))
    throw new FileOperationError('Worksheet is empty or exceeds the local row limit.');
  const range = utils.decode_range(sheet['!ref']);
  const width = range.e.c - range.s.c + 1;
  if (width > 256 || range.e.r >= 10000 || width * (range.e.r - range.s.r + 1) > 250000)
    throw new FileOperationError('Sheet exceeds 256 columns, 10,000 rows or 250,000 cells.');
  const emit = rowReader(visit);
  for (let r = range.s.r; r <= range.e.r; r++) {
    const cells = [];
    let populated = false;
    for (let c = range.s.c; c <= range.e.c; c++) {
      const cell = sheet[utils.encode_cell({ r, c })];
      if (cell?.t === 'e' || (cell?.f && cell.v == null))
        throw new FileOperationError('Cell error or missing cached formula result.');
      if (cell?.v != null) populated = true;
      cells.push(cell?.v ?? null);
    }
    if (populated) emit(cells);
  }
  return { sheet: name, values: 'cached' };
}
