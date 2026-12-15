/**
 * `write_file`: the model saves text as a managed file.
 *
 * Bounded on purpose (docs/references/agent/agent-tools-and-resources.md): UTF-8
 * text only, workspace-relative paths, and checked version replacement. The model names
 * the file; where the bytes live is Cherry's business, so the result carries an
 * entry id rather than a URI.
 */

import * as z from 'zod';

import {
  type FileEntry,
  type FileEntryProvenance,
  filenameExtension,
  SafeNameSchema,
} from '@/shared/data/types/file';

import type { RuntimeTool, RuntimeToolResult } from '../runtime';
import { toRuntimeInputSchema } from './runtimeToolSchema';
import type { WorkspaceFileAccess } from './workspaceFileAccess';

export const WRITE_FILE_TOOL_NAME = 'write_file';

/** Far above any model's output budget: a larger body is a malfunction. */
export const WRITE_FILE_MAX_CONTENT_BYTES = 1_048_576;

const DEFAULT_EXTENSION = 'txt';
const FALLBACK_MEDIA_TYPE = 'text/plain';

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
  content: z
    .string()
    .describe('Full text, or only the suffix for append. Final UTF-8 text at most 1 MiB.'),
  mode: z
    .enum(['create', 'overwrite', 'append'])
    .optional()
    .describe(
      'create requires a new path. overwrite and append require an existing workspace version. Omit to infer create or overwrite.',
    ),
  filename: z
    .string()
    .trim()
    .min(1)
    .max(4096)
    .describe(
      'Filename, or relative path within the selected workspace, including its extension, e.g. Reports/report.md.',
    ),
  base_file_entry_id: z
    .string()
    .optional()
    .describe(
      'For an existing workspace path, the version id returned by the last read. Omit only when creating a new path.',
    ),
  base_revision: z
    .int()
    .nonnegative()
    .optional()
    .describe(
      'For an existing path, the revision returned by read_file. This also detects changes to a draft within a turn.',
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
    },
    signal: AbortSignal,
  ): Promise<FileEntry>;
};

export function createWriteFileTool(
  files: WriteFileFiles,
  access?: WorkspaceFileAccess,
): RuntimeTool {
  return {
    ref: { source: 'builtin', capabilityId: WRITE_FILE_TOOL_NAME },
    providerName: WRITE_FILE_TOOL_NAME,
    displayName: 'Write file',
    description:
      'Save UTF-8 text at a relative workspace path, or at the library root without a workspace. For an existing path supply base_file_entry_id and base_revision from the last read. A same-turn draft is rewritten; otherwise the path advances to a new version. Re-read after a conflict.',
    inputSchema: toRuntimeInputSchema(writeFileInputSchema),
    inputPreview: { textField: 'content', nameField: 'filename' },
    // The catalog overrides this from the resolved binding policy; the value
    // here is only the floor this tool declares for itself.
    approval: 'auto',
    async execute({ input, signal }) {
      const parsed = writeFileInputSchema.safeParse(input);
      if (!parsed.success) {
        return invalid(`Invalid input: ${z.prettifyError(parsed.error)}`);
      }

      const { mode, base_file_entry_id, base_revision } = parsed.data;
      if (
        (mode === 'append' || mode === 'overwrite') &&
        (!access?.folderId || !base_file_entry_id || base_revision === undefined)
      )
        return invalid(
          'Overwrite and append require a workspace path, base_file_entry_id and base_revision from read_file.',
        );
      if (mode === 'create' && (base_file_entry_id !== undefined || base_revision !== undefined))
        return invalid('Omit base_file_entry_id and base_revision for create.');
      const rawName = access?.folderId
        ? parsed.data.filename.split('/').at(-1)!
        : parsed.data.filename;
      const filename = normalizeFilename(rawName);
      if (!filename) {
        return invalid(
          'Invalid filename: give a plain name with an extension, such as `report.md`, without path separators.',
        );
      }

      // read_file refuses NUL as binary; storing it would save a file nothing can read back.
      if (parsed.data.content.includes('\0')) {
        return invalid(
          'Content contains NUL characters. Remove them; a text file cannot hold NUL.',
        );
      }

      const size = new TextEncoder().encode(parsed.data.content).length;
      if (size > WRITE_FILE_MAX_CONTENT_BYTES) {
        return invalid(
          `Content is ${size} bytes, over the ${WRITE_FILE_MAX_CONTENT_BYTES}-byte limit. Write less, or split it across files.`,
        );
      }

      // Storage checks again after async work and before committing the entry.
      signal.throwIfAborted();
      const path =
        parsed.data.filename.slice(0, parsed.data.filename.length - rawName.length) + filename;
      const entry = access
        ? await access.write(
            {
              data: parsed.data.content,
              mediaType: mediaTypeForFilename(filename),
              name: filename,
              path,
              mode,
              baseFileEntryId: parsed.data.base_file_entry_id,
              baseUpdatedAt: parsed.data.base_revision,
            },
            signal,
          )
        : await files.createTextEntry(
            {
              data: parsed.data.content,
              mediaType: mediaTypeForFilename(filename),
              name: filename,
              provenance: 'generated',
              aiOperation: 'generate',
            },
            signal,
          );

      return {
        value: {
          status: 'created',
          fileEntryId: entry.id,
          revision: entry.updatedAt,
          filename: entry.filename,
          size: entry.size,
        },
        artifacts: access?.isDraft(entry.id)
          ? []
          : [
              {
                ref: { kind: 'managed-file', fileEntryId: entry.id },
                mediaType: entry.mediaType,
                name: entry.filename,
                kind: 'created',
              },
            ],
      };
    },
  };
}

/**
 * A rejection the model can act on. Thrown errors reach it as an opaque
 * "Tool execution failed", so anything it could fix by retrying is a value.
 */
function invalid(message: string): RuntimeToolResult {
  return { value: { status: 'error', message }, artifacts: [] };
}

/**
 * Applies the same rules the file library stores by, and adds an extension when
 * the model omitted one. Null means no safe name is recoverable.
 */
function normalizeFilename(filename: string): string | null {
  const trimmed = filename.replace(/[\s.]+$/, '');
  if (!SafeNameSchema.safeParse(trimmed).success) {
    return null;
  }
  const named = filenameExtension(trimmed) ? trimmed : `${trimmed}.${DEFAULT_EXTENSION}`;
  return SafeNameSchema.safeParse(named).success ? named : null;
}

function mediaTypeForFilename(filename: string): string {
  const extension = filenameExtension(filename);
  return (extension && MEDIA_TYPES_BY_EXTENSION[extension]) || FALLBACK_MEDIA_TYPE;
}
