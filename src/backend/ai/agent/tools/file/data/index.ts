import * as z from 'zod';

import { FileOperationError } from '@/backend/services/file/errors';
import {
  checkedRow,
  querySchema,
  readTable,
  tableQuery,
} from '@/backend/services/file/tables/query';
import { FileEntryIdSchema } from '@/shared/data/types/file';
import { MAX_DOCUMENT_ATTACHMENT_BYTES } from '@/shared/utils/fileAttachmentPolicy';

import { type FileAccess, fileOperation, withBytes } from '../operation';

const schema = querySchema.extend({
  file_entry_id: FileEntryIdSchema,
  format: z.enum(['csv', 'tsv', 'json', 'jsonl', 'xlsx', 'sqlite']),
  sheet: z.string().min(1).max(128).optional(),
  table: z.string().min(1).max(128).optional(),
});

export function createDataTools(access: FileAccess) {
  return [
    fileOperation(
      'query_data',
      'Query data',
      'Filter local flat rows. CSV/TSV and XLSX (first or named sheet, cached values) need unique headers. JSON accepts arrays up to 5 MiB. SQLite accepts standalone databases up to 20 MiB, omit table to list ordinary tables. For aggregates order_by group, count or value. rate is the fraction whose column equals the given string. For raw rows order_by a selected column. Returns first or top limit rows with exact totals.',
      schema,
      async (input, signal) =>
        withBytes(access, input.file_entry_id, async (source) => {
          const query = tableQuery(input);
          const info: Record<string, z.core.util.JSONType> = {};
          if (input.format === 'xlsx' || input.format === 'sqlite') {
            if (source.size > MAX_DOCUMENT_ATTACHMENT_BYTES)
              throw new FileOperationError('Workbook or database exceeds 20 MiB.');
            const bytes = source.read(0, source.size);
            if (input.format === 'sqlite') {
              const { readImportedTable } = await import('@/backend/data/db/readImportedTable');
              Object.assign(
                info,
                await readImportedTable(bytes, input.table, signal, (row) =>
                  query.add(checkedRow(row)),
                ),
              );
            } else {
              const { workbookRows } = await import('@/backend/services/file/tables/workbook');
              Object.assign(info, workbookRows(bytes, input.sheet, query.add));
            }
          } else await readTable(source, input.format, signal, query);
          signal.throwIfAborted();
          return { value: { status: 'read', ...info, ...query.finish() }, artifacts: [] };
        }),
    ),
  ];
}
