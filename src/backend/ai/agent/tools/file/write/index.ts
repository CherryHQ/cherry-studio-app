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

import type { RuntimeTool, RuntimeToolResult } from '../../../runtime';
import { toolValidationError, toRuntimeInputSchema } from '../../runtimeToolSchema';
import type { TextWrite, WorkspaceFileAccess } from '../../workspaceFileAccess';
import { type FilePartHandler, WRITE_FILE_MAX_PART_BYTES } from '../writeParts';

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

const createSchema = z.strictObject({
  filename: z.string().trim().min(1).max(4096).describe('Plain filename at the file library root.'),
  content: z.string().describe('Full UTF-8 text, up to 1 MiB.'),
  mode: z.enum(['create']).optional(),
  line_ending: z
    .enum(['lf', 'crlf'])
    .optional()
    .describe(
      'Only for new CSV/TSV in one call. Set for an explicit record ending, e.g. crlf for Windows. Omit to preserve.',
    ),
  exact_filename: z
    .boolean()
    .optional()
    .describe(
      'Keep a literal extensionless name. Notes default to .txt except dotfiles and project names like Dockerfile.',
    ),
  save_to_library: z
    .boolean()
    .optional()
    .describe(
      'Defaults to true (saves to the file library or workspace). Set false for intermediate or scratch source files (such as MiniApp sources before mini_app_pack) so they stay conversation-only without appearing in the file library.',
    ),
});

const rootSchema = createSchema.extend({
  mode: z.enum(['create', 'append']).optional(),
  content: z.string().describe('Full text or append suffix (1 MiB).'),
  base_file_entry_id: z
    .string()
    .refine((value) => FileEntryIdSchema.safeParse(value).success, 'Must be a managed file UUID.')
    .optional()
    .describe('Latest fileEntryId. Omit for new files.'),
  base_revision: z
    .int()
    .nonnegative()
    .optional()
    .describe('Revision from the same result. Omit for new files.'),
});

export const writeFileInputSchema = rootSchema.extend({
  filename: createSchema.shape.filename.describe(
    'Relative workspace path. Keep the directory when updating a file.',
  ),
  mode: z.enum(['create', 'overwrite', 'append']).optional(),
});

const sectionFields = {
  part: z
    .int()
    .min(1)
    .max(513)
    .optional()
    .describe('Only for part or finish. Start at 1, then use nextPart. Include separators.'),
  content: z
    .string()
    .describe(
      `Full text or append suffix (1 MiB). Sections up to ${WRITE_FILE_MAX_PART_BYTES / 1024} KiB each, 512 total, 5 MiB combined. Empty for status, discard or finish without a final section.`,
    ),
};
const sectionModes = ['part', 'finish', 'status', 'discard'] as const;
const multipartRootSchema = rootSchema.extend({
  ...sectionFields,
  mode: z.enum([...rootSchema.shape.mode.unwrap().options, ...sectionModes]).optional(),
});
const multipartSchema = writeFileInputSchema.extend({
  ...sectionFields,
  mode: z.enum([...writeFileInputSchema.shape.mode.unwrap().options, ...sectionModes]).optional(),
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
      saveToLibrary?: boolean;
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
  const segmentedWrites = Boolean(access && writePart);
  const directSchema = access?.folderId ? writeFileInputSchema : rootSchema;
  const stagedSchema = access?.folderId ? multipartSchema : multipartRootSchema;
  const schema = segmentedWrites ? stagedSchema : directSchema;
  const destination = access?.folderId
    ? 'Use a workspace path. For overwrite or append, supply both base fields from the last read.'
    : 'Use a plain filename at the library root. Rewriting a unique root file already available in this conversation advances a new version on it.' +
      (access
        ? ' Append only to a draft created this turn, using its saved name and both base fields.'
        : '');
  return {
    ref: { source: 'builtin', capabilityId: WRITE_FILE_TOOL_NAME },
    providerName: WRITE_FILE_TOOL_NAME,
    displayName: 'Write file',
    description:
      'Create a UTF-8 text or code file. Office, PDF and binary files require dedicated tools. ' +
      destination +
      ' Repeated writes to the same filename in a turn update the current draft in place instead of creating duplicates. Set save_to_library=false to keep intermediate source files conversation-only.' +
      (segmentedWrites
        ? ' For long files, send complete sections with part, then finish once to publish. Use status to resume or discard to cancel.' +
          (access?.folderId ? ' For a segmented overwrite supply base fields only on finish.' : '')
        : ''),
    inputSchema: toRuntimeInputSchema(access ? schema : createSchema),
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

      const { mode, part, base_file_entry_id, base_revision, content, save_to_library } =
        parsed.data;
      const requestedSaveToLibrary = save_to_library;
      const saveToLibrary = requestedSaveToLibrary !== false;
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
      if (operation === 'overwrite' && (!access?.folderId || !saveToLibrary))
        return invalid(
          'invalid_tool_input',
          saveToLibrary
            ? 'Overwrite requires a workspace. Use edit_file for replacements or append for a same-turn draft.'
            : 'Conversation-only files do not support overwrite. Repeat write_file to replace a same-turn draft or use edit_file.',
        );
      const target = resolveWriteFilePath(parsed.data.filename, parsed.data);
      if (!target || ((!access?.folderId || !saveToLibrary) && target.path !== target.filename)) {
        return invalid(
          'invalid_filename',
          saveToLibrary
            ? 'Invalid filename. Use a plain name such as report.md, or a relative path inside the selected workspace.'
            : 'Invalid filename. Conversation-only files require a plain name such as index.html.',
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

      const ending = parsed.data.line_ending;
      if (
        ending &&
        (segmented || operation !== 'create' || (extension !== 'csv' && extension !== 'tsv'))
      )
        return invalid(
          'invalid_tool_input',
          'Use line_ending only when creating a CSV or TSV in one call.',
        );

      const mediaType = mediaTypeForFilename(filename);
      const targetFile = {
        path,
        name: filename,
        mediaType,
        mode: operation,
        baseFileEntryId: base_file_entry_id,
        baseUpdatedAt: base_revision,
        ...(requestedSaveToLibrary !== undefined ? { saveToLibrary: requestedSaveToLibrary } : {}),
      } as const;
      if (segmented && writePart && access) {
        const result = await writePart(
          {
            mode,
            path,
            part,
            content,
            ...(requestedSaveToLibrary !== undefined
              ? { saveToLibrary: requestedSaveToLibrary }
              : {}),
          },
          signal,
          (file, resolvedSaveToLibrary) =>
            access.write(
              {
                ...targetFile,
                saveToLibrary: resolvedSaveToLibrary,
                data: file,
              },
              signal,
            ),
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

      const data = ending
        ? tableRecordEndings(content, ending, extension === 'tsv' ? '\t' : ',')
        : content;
      if (data === undefined)
        return invalid(
          'invalid_tool_input',
          'Close the quoted field before converting record endings.',
        );
      if (
        data.length > content.length &&
        oversizedTextBytes(data, WRITE_FILE_MAX_CONTENT_BYTES) !== undefined
      )
        return invalid(
          'file_too_large',
          segmentedWrites
            ? 'Converted table exceeds 1 MiB. Supply sections with the requested record endings.'
            : 'Converted table exceeds 1 MiB. Shorten the text before retrying.',
        );

      // Storage checks again after async work and before committing the entry.
      signal.throwIfAborted();
      let saved: TextWrite;
      if (access) {
        saved = await access.write({ ...targetFile, data }, signal);
      } else {
        const entry = await files.createTextEntry(
          {
            data,
            mediaType,
            name: filename,
            provenance: 'generated',
            aiOperation: 'generate',
            ...(saveToLibrary ? {} : { saveToLibrary: false }),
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

/** Only field-opening quotes protect embedded line breaks. A measurement like 12" is plain text. */
function tableRecordEndings(
  text: string,
  ending: 'lf' | 'crlf',
  delimiter: ',' | '\t',
): string | undefined {
  const separator = ending === 'crlf' ? '\r\n' : '\n';
  if (!text.includes('"')) return text.replace(/\r\n?|\n/g, separator);
  const firstField = text.startsWith('\uFEFF') ? 1 : 0;
  let quoted = false;
  const result = text.replace(/"+|\r\n?|\n/g, (token, offset: number) => {
    if (token[0] !== '"') return quoted ? token : separator;
    // Pairs represent an escaped quote or an empty quoted field.
    if (token.length % 2 === 0) return token;
    const previous = text[offset - 1];
    if (
      quoted ||
      offset === firstField ||
      previous === delimiter ||
      previous === '\r' ||
      previous === '\n'
    )
      quoted = !quoted;
    return token;
  });
  return quoted ? undefined : result;
}

function savedResult(
  saved: TextWrite,
  operation: 'create' | 'append' | 'overwrite',
  baseFileEntryId?: string,
  baseRevision?: number,
): RuntimeToolResult {
  const { entry, filename: savedName, effect } = saved;
  const sourceFileEntryId = saved.sourceFileEntryId ?? baseFileEntryId;
  const previousRevision = saved.previousRevision ?? baseRevision;
  return {
    value: {
      status: 'created',
      operation,
      effect,
      ...(entry.isConversationOnly ? { savedToLibrary: false } : {}),
      ...(sourceFileEntryId && previousRevision !== undefined
        ? { sourceFileEntryId, previousRevision }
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
