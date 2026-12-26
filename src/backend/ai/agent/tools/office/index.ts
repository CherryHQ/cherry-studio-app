import type { JsSandbox } from '@/backend/services/jsSandbox';
import {
  generateOfficeFile,
  OfficeGenerationError,
  officeImageIds,
  officeInputSchemas,
  OFFICE_MAX_FILE_BYTES,
  OFFICE_MAX_IMAGES,
  OFFICE_MAX_INPUT_BYTES,
  OFFICE_MEDIA_TYPES,
  resolveWorkbookFormulas,
  transformOfficeFile,
  type OfficeFormat,
  type OfficeRequest,
} from '@/backend/services/office';
import { loggerService } from '@/shared/core/logger/LoggerService';

import type { RuntimeTool } from '../../runtime';
import { normalizeOutputFilename } from '../file/operation';
import { toRuntimeInputSchema, toolValidationError } from '../runtimeToolSchema';
import type { WorkspaceFileAccess } from '../workspaceFileAccess';
import { createOfficeEditTools } from './edit';
import {
  createdOfficeFileResult,
  createOfficeTiming,
  mebibytes,
  OFFICE_DELIVERY_VERIFICATION_NOTE,
  officeFailure as invalid,
  prepareOfficeImages,
  startOfficeOperation,
  type OfficeFiles,
} from './resources';
import {
  officeToolOutputSchemas,
  workbookVerificationSchema,
  type WorkbookVerificationReceipt,
} from './results';
import { createOfficeScriptTool } from './script';

const logger = loggerService.withContext('OfficeTools');

const formats: readonly {
  format: OfficeFormat;
  name: 'create_document' | 'create_workbook' | 'create_presentation';
  displayName: string;
  description: string;
}[] = [
  {
    format: 'docx',
    name: 'create_document',
    displayName: 'Create document',
    description:
      'Create a simple Word (.docx) file using version 1 blocks including paragraphs, headings, lists, simple tables and managed PNG/JPEG images.',
  },
  {
    format: 'xlsx',
    name: 'create_workbook',
    displayName: 'Create workbook',
    description:
      'Create an Excel (.xlsx) file from version 1 sheets of typed scalar cells and explicit same-sheet numeric SUM formula cells ({ op: "sum", range: "B2:B5" }), with optional column widths, numeric formats and managed PNG/JPEG images anchored to cells. Plain strings starting with "=" remain literal text; complex formulas, chained formulas and charts require run_office_script. Returns a post-save verification receipt (package health, sheet names/cell counts and exact saved SUM formulas) for the final persisted workbook.',
  },
  {
    format: 'pptx',
    name: 'create_presentation',
    displayName: 'Create presentation',
    description:
      'Create a simple widescreen PowerPoint (.pptx) with version 1 title, bullet, table and managed PNG/JPEG image slides in a light or dark theme.',
  },
];

export function createOfficeTools(
  sandbox: JsSandbox,
  files: OfficeFiles,
  access: Pick<WorkspaceFileAccess, 'resolveRead' | 'folderId'>,
): RuntimeTool[] {
  const generators = formats.map(({ format, name, displayName, description }): RuntimeTool => ({
    ref: { source: 'builtin', capabilityId: name },
    providerName: name,
    displayName,
    description: `${description} Saves a new managed file in the selected workspace, or at the library root without a workspace, and returns its attachment; never overwrites or edits a source. Images may come from conversation attachments, generated images or the selected workspace: pass their existing file ids, never regenerate an image to place it. Up to ${OFFICE_MAX_IMAGES} distinct images per file in any image format; large ones are compressed for embedding automatically. Input JSON must fit 128 KiB; the output is limited to ${mebibytes(OFFICE_MAX_FILE_BYTES)}. Use a plain filename with the matching extension. ${format === 'xlsx' ? 'When verification.status is "passed", deliver directly without extra inspect_office_file or read_office_content calls; otherwise inspect the saved workbook and read back critical content (package checks do not prove visual fidelity and XLSX formulas expose cached values; always verify source figures and assumptions).' : OFFICE_DELIVERY_VERIFICATION_NOTE} In Code Mode, use result.value.fileEntryId; a failed call throws its message. store() changes survive only a successful script. Finish a short creation script after storing ids, then perform dependent reads and edits in another script.`,
    inputSchema: toRuntimeInputSchema(officeInputSchemas[format], 'input'),
    outputSchema: officeToolOutputSchemas[name],
    approval: 'auto',
    deferred: true,
    async execute({ input, signal, toolCallId }) {
      signal.throwIfAborted();
      if (new TextEncoder().encode(JSON.stringify(input)).length > OFFICE_MAX_INPUT_BYTES) {
        return invalid(
          'Input exceeds 128 KiB. Reduce the content or split it into separate files.',
        );
      }
      const parsed = officeInputSchemas[format].safeParse(input);
      if (!parsed.success) return invalid(toolValidationError(parsed.error));
      const filename = normalizeOutputFilename(parsed.data.filename, format);
      if (!filename) return invalid(`Use a plain filename ending in .${format}.`);
      // The schema and format are selected together from officeInputSchemas above.
      const request = { ...parsed.data, filename, format } as OfficeRequest;
      let preparedWorkbook: ReturnType<typeof resolveWorkbookFormulas> | undefined;
      if (request.format === 'xlsx') {
        try {
          preparedWorkbook = resolveWorkbookFormulas(request.spec);
        } catch (error) {
          if (error instanceof OfficeGenerationError) return invalid(error.message);
          throw error;
        }
      }
      const ids = officeImageIds(request);
      if (ids.length > OFFICE_MAX_IMAGES)
        return invalid(
          `This file uses ${ids.length} distinct images; one file accepts at most ${OFFICE_MAX_IMAGES}.`,
        );
      for (const id of ids) {
        signal.throwIfAborted();
        await access.resolveRead({ file_entry_id: id });
      }

      const timing = createOfficeTiming(toolCallId, name);
      timing.stage('operation_queue');
      const operation = await startOfficeOperation(files, signal).catch((error) => {
        timing.finish(signal.aborted ? 'cancelled' : 'failed');
        throw error;
      });
      try {
        timing.stage('prepare_images');
        const images = await prepareOfficeImages(ids, files, operation, signal);
        const output = operation.output(format);
        await generateOfficeFile({
          request,
          preparedWorkbookSpec: preparedWorkbook?.spec,
          images,
          output,
          sandbox,
          signal,
          onSettled: operation.job(),
          onStage: timing.stage,
        });
        signal.throwIfAborted();
        timing.stage('publish_file');
        const entry = await files.createFileEntry(
          {
            uri: output,
            name: filename,
            mediaType: OFFICE_MEDIA_TYPES[format],
            provenance: 'generated',
            aiOperation: 'generate',
            folderId: access.folderId,
            workspaceFolderId: access.folderId,
          },
          signal,
        );
        if (format !== 'xlsx') return createdOfficeFileResult(entry);

        signal.throwIfAborted();
        let sha256: string | undefined;
        let verification: WorkbookVerificationReceipt | undefined;
        const finalUri = files.localUri({
          fileEntryId: entry.id,
          name: entry.filename,
          mediaType: entry.mediaType,
          size: entry.size,
          revision: entry.updatedAt,
        });
        const finalSize = finalUri ? files.size(finalUri) : undefined;
        if (finalUri && finalSize && finalSize <= OFFICE_MAX_FILE_BYTES) {
          try {
            timing.stage('verify_file');
            sha256 = await files.hash(finalUri, signal);
            signal.throwIfAborted();
            const verified = await transformOfficeFile({
              source: { uri: finalUri, size: finalSize },
              request: {
                operation: 'verify_workbook',
                format: 'xlsx',
                sheets: preparedWorkbook?.sheets,
                formulas: preparedWorkbook?.formulas ?? [],
              },
              sandbox,
              signal,
              onSettled: operation.job(),
              onStage: timing.stage,
            });
            if ('content' in verified) {
              const checked = workbookVerificationSchema.safeParse(verified.content);
              if (checked.success) verification = checked.data;
            }
          } catch (verifyError) {
            signal.throwIfAborted();
            logger.warn(
              'Post-save workbook verification could not complete',
              verifyError instanceof Error ? verifyError : new Error(String(verifyError)),
              { fileEntryId: entry.id },
            );
          }
        }
        return createdOfficeFileResult(entry, undefined, { sha256, verification });
      } catch (error) {
        signal.throwIfAborted();
        if (error instanceof OfficeGenerationError) return invalid(error.message);
        throw error;
      } finally {
        timing.finish(signal.aborted ? 'cancelled' : 'ended');
        operation.finish();
      }
    },
  }));
  return [
    ...generators,
    ...createOfficeEditTools(sandbox, files, access),
    createOfficeScriptTool(sandbox, files, access),
  ];
}
