/**
 * `write_file`: the model saves text as a managed file.
 *
 * Bounded on purpose (docs/references/agent/agent-tools-and-resources.md): UTF-8
 * text only, workspace-relative paths, and checked version replacement. The model names
 * the file; where the bytes live is Cherry's business, so the result carries an
 * entry id rather than a URI.
 */

import * as z from 'zod';

import { DataApiErrorFactory } from '@/shared/data/api/errors';
import {
  FALLBACK_MEDIA_TYPE,
  type FileEntry,
  FileEntryIdSchema,
  type FileEntryProvenance,
  filenameExtension,
  SafeNameSchema,
} from '@/shared/data/types/file';
import { resolveAudioImportMediaType } from '@/shared/utils/audioFileTypes';
import { resolveDocumentImportMediaType } from '@/shared/utils/documentFileTypes';
import { isImageFileExtension } from '@/shared/utils/imageFileTypes';

import type { RuntimeTool, RuntimeToolResult } from '../runtime';
import { type FilePartHandler, WRITE_FILE_MAX_PART_BYTES } from './fileWriteParts';
import { toolValidationError, toRuntimeInputSchema } from './runtimeToolSchema';
import type { TextWrite, WorkspaceFileAccess } from './workspaceFileAccess';

export const WRITE_FILE_TOOL_NAME = 'write_file';

/** Direct writes and append suffixes arrive as one complete tool argument. */
export const WRITE_FILE_MAX_CONTENT_BYTES = 1_048_576;

/** Return the exact size only for oversized text, skipping allocation when it is sure to fit. */
export function oversizedTextBytes(text: string, maxBytes: number): number | undefined {
  // Each UTF-16 code unit needs at most three UTF-8 bytes.
  if (text.length * 3 <= maxBytes) return;
  const size = new TextEncoder().encode(text).byteLength;
  return size > maxBytes ? size : undefined;
}

/** Markdown and HTML metadata can push an otherwise valid result over the byte cap. */
export function assertPreparedTextSize(text: string, maxBytes = WRITE_FILE_MAX_CONTENT_BYTES) {
  if (oversizedTextBytes(text, maxBytes) !== undefined)
    throw DataApiErrorFactory.invalidOperation(
      'save text',
      `The final file, including metadata, exceeds ${maxBytes / 1_048_576} MiB.`,
    );
}

const PROJECT_FILENAMES = new Set([
  'dockerfile',
  'containerfile',
  'makefile',
  'gnumakefile',
  'gemfile',
  'podfile',
  'jenkinsfile',
  'procfile',
]);

/**
 * Only extensions whose media type earns something (preview, library filter).
 * Anything absent falls back to `text/plain`, which is also why source-code
 * extensions are left out: `ts` maps to `video/mp2t` in the IANA registry.
 */
const MEDIA_TYPES_BY_EXTENSION: Record<string, string> = {
  css: 'text/css',
  csv: 'text/csv',
  htm: 'text/html',
  html: 'text/html',
  json: 'application/json',
  markdown: 'text/markdown',
  md: 'text/markdown',
  svg: 'image/svg+xml',
  tsv: 'text/tab-separated-values',
  xml: 'application/xml',
  yaml: 'application/yaml',
  yml: 'application/yaml',
};

export const writeFileInputSchema = z.strictObject({
  filename: z
    .string()
    .trim()
    .min(1)
    .max(4096)
    .describe(
      'Filename or relative workspace path, e.g. Reports/report.md. Keep the directory and use the saved filename for an existing file.',
    ),
  content: z
    .string()
    .describe('Full text, or only the suffix for append. At most 1 MiB of UTF-8 input.'),
  mode: z
    .enum(['create', 'overwrite', 'append'])
    .optional()
    .describe(
      'create saves a new file. overwrite requires a workspace. append accepts an existing workspace file or this turn’s root draft. Omit to infer create or overwrite.',
    ),
  exact_filename: z
    .boolean()
    .optional()
    .describe(
      'Set true for an explicit extensionless filename. New notes otherwise default to .txt. Dotfiles and common names like Dockerfile keep their names.',
    ),
  base_file_entry_id: z
    .string()
    .refine((value) => FileEntryIdSchema.safeParse(value).success, 'Must be a managed file UUID.')
    .optional()
    .describe(
      'For append or overwrite, pass fileEntryId from the latest file result. Omit for create.',
    ),
  base_revision: z
    .int()
    .nonnegative()
    .optional()
    .describe('For append or overwrite, pass revision from the same result as base_file_entry_id.'),
});

const multipartSchema = writeFileInputSchema.extend({
  mode: z
    .enum(['create', 'overwrite', 'append', 'part', 'finish', 'status', 'discard'])
    .optional()
    .describe(
      'Use create for short files, overwrite for a workspace file, append for a workspace file or this turn’s root draft. For long text call part in order, then finish once. Only finish publishes. Use status after interruptions, discard to cancel.',
    ),
  part: z
    .int()
    .min(1)
    .max(513)
    .optional()
    .describe(
      'For part or finish only. Start at 1 and copy nextPart from each result. Keep the same path and supply your own separators. Send base fields only on finish to replace a workspace file.',
    ),
  content: z
    .string()
    .describe(
      `Full short text or append suffix (1 MiB). For long files one section per call (${WRITE_FILE_MAX_PART_BYTES / 1024} KiB, 512 sections, 5 MiB total). Empty string for status, discard or finish without a last section.`,
    ),
});

/** The slice of the managed-file port this tool needs. */
export type WriteFileFiles = {
  createTextEntry(
    input: {
      data: string;
      mediaType: string;
      name: string;
      provenance: FileEntryProvenance;
      aiOperation?: 'generate' | 'edit';
      onPreparedText?: (text: string) => void;
    },
    signal: AbortSignal,
  ): Promise<FileEntry>;
};

export function createWriteFileTool(
  files: WriteFileFiles,
  access?: WorkspaceFileAccess,
  writePart?: FilePartHandler,
): RuntimeTool {
  return {
    ref: { source: 'builtin', capabilityId: WRITE_FILE_TOOL_NAME },
    providerName: WRITE_FILE_TOOL_NAME,
    displayName: 'Write file',
    description:
      'Save UTF-8 text or code at a relative workspace path, or at the library root without a workspace. Office packages, PDF and binary files require dedicated tools. Append only the new text using the saved filename and latest version and revision. Without a workspace only this turn’s root drafts allow append. Re-read on conflict. Check operation and effect to distinguish creation, draft updates and new versions.' +
      (writePart
        ? ' For long files, start with mode=part and part=1 before reaching the output limit. Send complete sections in order. Use status to recover nextPart and finish once to publish.'
        : ''),
    inputSchema: toRuntimeInputSchema(writePart ? multipartSchema : writeFileInputSchema),
    inputPreview: { textField: 'content', nameField: 'filename' },
    // The catalog overrides this from the resolved binding policy; the value
    // here is only the floor this tool declares for itself.
    approval: 'auto',
    async execute({ input, signal }) {
      const parsed = multipartSchema.safeParse(input);
      if (!parsed.success) {
        const invalidName = parsed.error.issues.every(
          (issue) => issue.path[0] === 'filename' && issue.code !== 'invalid_type',
        );
        return invalid(
          invalidName ? 'invalid_filename' : 'invalid_tool_input',
          toolValidationError(parsed.error),
        );
      }

      const { mode, part, base_file_entry_id, base_revision, content } = parsed.data;
      const hasBase = base_file_entry_id !== undefined || base_revision !== undefined;
      const segmented =
        mode === 'part' || mode === 'finish' || mode === 'status' || mode === 'discard';
      if (segmented && (!writePart || !access))
        return invalid('invalid_tool_input', 'Segmented writes require a conversation.');
      if ((mode === 'part' || mode === 'finish') !== (part !== undefined))
        return invalid(
          'invalid_tool_input',
          'Supply part only with mode=part or finish. Start at part=1.',
        );
      if (segmented && mode !== 'finish' && hasBase)
        return invalid(
          'invalid_tool_input',
          'Only finish accepts a base version for a segmented write.',
        );
      const operation = !mode || segmented ? (hasBase ? 'overwrite' : 'create') : mode;
      if (operation === 'create' && hasBase)
        return invalid(
          'invalid_tool_input',
          'Omit base_file_entry_id and base_revision for create.',
        );
      if (operation !== 'create' && (!access || !base_file_entry_id || base_revision === undefined))
        return invalid(
          'invalid_tool_input',
          'Overwrite and append require both base_file_entry_id and base_revision from the same file result.',
        );
      if (operation === 'overwrite' && !access?.folderId)
        return invalid(
          'invalid_tool_input',
          'Overwrite requires a workspace. Use edit_file for replacements or append for a same-turn draft.',
        );
      const target = resolveWriteFilePath(parsed.data.filename, parsed.data);
      if (!target || (!access?.folderId && target.path !== target.filename)) {
        return invalid(
          'invalid_filename',
          'Invalid filename. Use a plain name such as report.md, or a relative path inside the selected workspace.',
        );
      }
      const { path, filename } = target;
      const extension = filenameExtension(filename);
      if (
        (extension !== 'rtf' && resolveDocumentImportMediaType(filename) !== FALLBACK_MEDIA_TYPE) ||
        isImageFileExtension(extension) ||
        resolveAudioImportMediaType(filename) !== FALLBACK_MEDIA_TYPE ||
        extension === 'zip'
      ) {
        return invalid(
          'unsupported_file_format',
          'write_file only saves text. Use the matching format-specific tool if available, or ask before switching to a text format.',
        );
      }

      // read_file refuses NUL as binary; storing it would save a file nothing can read back.
      if (content.includes('\0')) {
        return invalid(
          'not_text',
          'Content contains NUL characters. Remove them; a text file cannot hold NUL.',
        );
      }

      const mediaType = mediaTypeForFilename(filename);
      const targetFile = {
        path,
        name: filename,
        mediaType,
        mode: operation,
        baseFileEntryId: base_file_entry_id,
        baseUpdatedAt: base_revision,
      } as const;
      if (segmented && writePart && access) {
        const result = await writePart({ mode, path, part, content }, signal, (file) =>
          access.write({ ...targetFile, data: file }, signal),
        );
        return 'entry' in result
          ? savedResult(result, operation, base_file_entry_id, base_revision)
          : result;
      }

      const size = oversizedTextBytes(content, WRITE_FILE_MAX_CONTENT_BYTES);
      if (size !== undefined) {
        return invalid(
          'file_too_large',
          `Content is ${size} bytes, over the ${WRITE_FILE_MAX_CONTENT_BYTES}-byte limit. ` +
            (writePart && operation !== 'append'
              ? 'Use mode=part then finish for one long file.'
              : 'Shorten the text before retrying.'),
        );
      }

      // Storage checks again after async work and before committing the entry.
      signal.throwIfAborted();
      let saved: TextWrite;
      if (access) {
        saved = await access.write({ ...targetFile, data: content }, signal);
      } else {
        const entry = await files.createTextEntry(
          {
            data: content,
            mediaType,
            name: filename,
            provenance: 'generated',
            aiOperation: 'generate',
            onPreparedText: assertPreparedTextSize,
          },
          signal,
        );
        saved = { entry, filename: entry.filename, effect: 'file_created' };
      }
      return savedResult(saved, operation, base_file_entry_id, base_revision);
    },
  };
}

function savedResult(
  saved: TextWrite,
  operation: 'create' | 'append' | 'overwrite',
  baseFileEntryId?: string,
  baseRevision?: number,
): RuntimeToolResult {
  const { entry, filename: savedName, effect } = saved;
  return {
    value: {
      status: 'created',
      operation,
      effect,
      ...(baseFileEntryId && baseRevision !== undefined
        ? { sourceFileEntryId: baseFileEntryId, previousRevision: baseRevision }
        : {}),
      fileEntryId: entry.id,
      revision: entry.updatedAt,
      filename: savedName,
      size: entry.size,
    },
    artifacts:
      effect === 'draft_updated'
        ? []
        : [
            {
              ref: { kind: 'managed-file', fileEntryId: entry.id },
              mediaType: entry.mediaType,
              name: savedName,
              kind: 'created',
            },
          ],
  };
}

/**
 * A rejection the model can act on. Thrown errors reach it as an opaque
 * "Tool execution failed", so anything it could fix by retrying is a value.
 */
function invalid(code: string, message: string): RuntimeToolResult {
  return { value: { status: 'error', code, message }, artifacts: [] };
}

/** The host must serialize the same path that the tool will actually write. */
export function resolveWriteFilePath(path: string, input: Record<string, unknown>) {
  const start = path.lastIndexOf('/') + 1;
  const exact = input.exact_filename === true || input.base_file_entry_id !== undefined;
  const raw = path.slice(start);
  const name = exact ? raw : raw.replace(/[\s.]+$/, '');
  if (!SafeNameSchema.safeParse(name).success) return undefined;
  const filename =
    exact ||
    name.startsWith('.') ||
    filenameExtension(name) ||
    PROJECT_FILENAMES.has(name.toLowerCase())
      ? name
      : `${name}.txt`;
  if (!SafeNameSchema.safeParse(filename).success) return undefined;
  return { filename, path: path.slice(0, start) + filename };
}

function mediaTypeForFilename(filename: string): string {
  const extension = filenameExtension(filename);
  return (
    (extension &&
      Object.hasOwn(MEDIA_TYPES_BY_EXTENSION, extension) &&
      MEDIA_TYPES_BY_EXTENSION[extension]) ||
    'text/plain'
  );
}
