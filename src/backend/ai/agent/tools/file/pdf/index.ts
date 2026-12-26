import * as z from 'zod';

import { FileOperationError } from '@/backend/services/file/errors';
import { inspectImageFile } from '@/backend/services/file/media';
import {
  canProcessPdf,
  inspectPdfFile,
  recognizePage,
  writePdfJob,
} from '@/backend/services/file/pdf';
import { FileEntryIdSchema, SafeNameSchema } from '@/shared/data/types/file';
import {
  MAX_PDF_ATTACHMENT_BYTES,
  MAX_PDF_ATTACHMENT_PAGES,
} from '@/shared/utils/fileAttachmentPolicy';

import { managedFiles } from '../managedFiles';
import {
  checkSource,
  type FileAccess,
  fileOperation,
  localSource,
  normalizeOutputFilename,
  publishFile,
} from '../operation';

const page = z.int().positive();
const schema = z.strictObject({
  operation: z.enum(['compose', 'images', 'render', 'compress', 'extract_image']),
  sources: z
    .array(
      z.strictObject({
        file_entry_id: FileEntryIdSchema,
        pages: z.array(page).min(1).max(MAX_PDF_ATTACHMENT_PAGES).optional(),
      }),
    )
    .min(1)
    .max(20),
  filename: SafeNameSchema,
  image: z.int().positive().optional(),
  edge: z.int().min(256).max(2048).optional(),
  quality: z.number().min(0.1).max(1).optional(),
  target_bytes: z.int().positive().optional(),
});

const pageSchema = z.strictObject({
  file_entry_id: FileEntryIdSchema,
  page,
  table: z.boolean().optional(),
});

export function createPdfTools(access: FileAccess) {
  if (!canProcessPdf) return [];
  return [
    fileOperation(
      'process_pdf',
      'Process PDF',
      'Create a managed PDF or PNG output. images converts JPG/PNG images to PDF. compose merges PDFs in source and 1-based page order (omit pages for all, or select to split, delete and reorder). compress flattens pages, losing searchable text, links and forms; only compress supports target_bytes. render saves one page as PNG. extract_image saves one direct embedded image by resource name order (1-based) as PNG. For routine images-to-PDF, compose or compress outputs, rely on the returned top-level size and verified metadata (openable and pageCount; images/compress also report contentKind and hasTextLayer) instead of calling read_file or creating extra render preview files; use render only when the user asks for an image or a task genuinely requires visual inspection.',
      schema,
      async (input, signal) => {
        const { operation, sources } = input;
        const png = operation === 'render' || operation === 'extract_image';
        if (png && (sources.length !== 1 || sources[0]!.pages?.length !== 1))
          throw new FileOperationError('Select exactly one page.');
        if (
          (input.target_bytes && operation !== 'compress') ||
          (operation === 'images' && sources.some((s) => s.pages)) ||
          (input.image && operation !== 'extract_image')
        )
          throw new FileOperationError('Options do not match this operation.');
        const name = normalizeOutputFilename(input.filename, png ? 'png' : 'pdf');
        if (!name)
          throw new FileOperationError('Expected output extension .' + (png ? 'png' : 'pdf'));
        const files = await Promise.all(sources.map((s) => localSource(access, s.file_entry_id)));
        if (files.reduce((n, file) => n + file.size, 0) > MAX_PDF_ATTACHMENT_BYTES)
          throw new FileOperationError('Combined input exceeds 50 MiB.');
        return publishFile(
          access,
          name,
          png ? 'image/png' : 'application/pdf',
          signal,
          async (uri) => {
            await writePdfJob(
              {
                operation,
                sources: files.map((file, i) => ({ uri: file.uri, pages: sources[i]!.pages })),
                edge: input.edge ?? 1600,
                quality: input.quality ?? 0.8,
                image: input.image ?? 1,
              },
              uri,
              signal,
              input.target_bytes,
            );
            for (const file of files) await checkSource(access, file);
          },
          'generated',
          async (_entry, finalUri, verifySignal) => {
            if (png) return inspectImageFile(finalUri);
            const facts = await inspectPdfFile(finalUri, verifySignal);
            if (!facts) return undefined;
            return {
              ...facts,
              ...(operation === 'images' || operation === 'compress'
                ? { hasTextLayer: false, contentKind: 'image_only' }
                : {}),
            };
          },
        );
      },
    ),
    fileOperation(
      'read_pdf_page',
      'Recognize PDF page',
      'Run on-device OCR on one 1-based PDF page. table returns candidate rows for create_workbook only when text has consistent delimiters. Confirm columns, amounts and totals against the page.',
      pageSchema,
      async ({ file_entry_id, page, table }, signal) => {
        const file = await localSource(access, file_entry_id);
        if (file.size > MAX_PDF_ATTACHMENT_BYTES)
          throw new FileOperationError('PDF exceeds 50 MiB.');
        const uri = managedFiles.temporaryUri('png');
        try {
          const value = await recognizePage(
            {
              operation: 'render',
              sources: [{ uri: file.uri, pages: [page] }],
              edge: 2048,
              quality: 1,
              image: 1,
            },
            uri,
            signal,
            !!table,
          );
          await checkSource(access, file);
          return { value: { status: 'read', page, ...value }, artifacts: [] };
        } finally {
          managedFiles.discard(uri);
        }
      },
    ),
  ];
}
