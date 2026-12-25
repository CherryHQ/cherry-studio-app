import * as z from 'zod';

import type { DocumentParserMode } from '@/shared/contracts/fileAttachment';
import { FileEntryIdSchema, type FileEntryId } from '@/shared/data/types/file';
import {
  workspacePathSegments,
  fileNameKey,
  type FileFolder,
  type LibraryFile,
} from '@/shared/data/types/fileLibrary';
import { fileAttachmentMode } from '@/shared/utils/fileAttachmentPolicy';
import { isSvgMediaType } from '@/shared/utils/imageFileTypes';
import { isSupportedTextAttachment } from '@/shared/utils/textFileTypes';
import { yieldToRuntime } from '@/shared/utils/yieldToRuntime';

import type { ManagedFileResolver } from '../../../resources/managedFileResolver';
import type { RuntimeJsonValue, RuntimeTool, RuntimeToolResult } from '../../../runtime';
import { toRuntimeInputSchema, toolValidationError } from '../../runtimeToolSchema';
import type { WorkspaceFileAccess } from '../../workspaceFileAccess';
import {
  buildFileReadInstructions,
  createReadFileContentReader,
  createReadFileTool,
  FILE_SCAN_SLICE_MS,
  lineEnd,
  readFileByIdSchema,
  READ_FILE_MAX_SOURCE_BYTES,
  READ_FILE_MAX_TEXT_BYTES,
} from '../read';

const searchSchema = z.strictObject({
  query: z.string().trim().max(255),
  cursor: z.string().optional(),
});
const directorySchema = z.strictObject({
  path: z.string().max(4096).default('.'),
  cursor: z.string().optional(),
});
const createFolderSchema = z.strictObject({ path: z.string().min(1).max(4096) });
const searchOutputSchema = z.toJSONSchema(
  z.strictObject({
    files: z.array(
      z.strictObject({
        fileId: z.string(),
        folderId: z.string().nullable(),
        fileEntryId: z.string(),
        revision: z.number(),
        name: z.string(),
        mediaType: z.string(),
        size: z.number(),
      }),
    ),
    nextCursor: z.string().nullable(),
  }),
) as RuntimeTool['outputSchema'];

export const LIST_WORKSPACE_TOOL_NAME = 'list_workspace';

export function createFileLibraryTools(
  access: WorkspaceFileAccess,
  files: ManagedFileResolver,
  parser: DocumentParserMode,
  /** The folder's display name, so the model knows which library folder is its workspace. */
  workspaceName?: string,
  acceptsImages = true,
  readContent = createReadFileContentReader(files, parser),
): RuntimeTool[] {
  const tools: RuntimeTool[] = [
    {
      ref: { source: 'builtin', capabilityId: 'library_search_files' },
      providerName: 'library_search_files',
      displayName: 'Search file library',
      deferred: true,
      approval: 'auto',
      description:
        'Search active file names across the file library. An empty query lists files. In Code Mode, read result.value.files and use each fileEntryId; this result has no status field. Pass nextCursor as cursor to read the next page; null ends the list. Use library_read_file to read files outside the workspace. To organize the library, find library_list_folders, library_create_folder, library_move_item, library_rename_item, library_trash_item, library_list_trash and library_restore_item through tool_search.',
      inputSchema: toRuntimeInputSchema(searchSchema),
      outputSchema: searchOutputSchema,
      async execute({ input }) {
        const parsed = searchSchema.parse(input);
        const result = await access.library.list({ search: parsed.query, cursor: parsed.cursor });
        return {
          value: {
            files: result.items.map((file) => ({
              fileId: file.id,
              folderId: file.folderId,
              fileEntryId: file.entry.id,
              revision: file.entry.updatedAt,
              name: file.name,
              mediaType: file.entry.mediaType,
              size: file.entry.size,
            })),
            nextCursor: result.nextCursor ?? null,
          },
          artifacts: [],
        };
      },
    },
    {
      ref: { source: 'builtin', capabilityId: 'library_read_file' },
      providerName: 'library_read_file',
      displayName: 'Read library file',
      deferred: true,
      approval: 'auto',
      description: `Read a file outside the workspace using file_entry_id from library_search_files. A successful read permits editing this source into a new workspace file during this turn; it never gives read_file unrestricted library access. ${buildFileReadInstructions(readContent.documentParserMode, acceptsImages, readContent.ocrEngine)}`,
      inputSchema: toRuntimeInputSchema(readFileByIdSchema),
      executionSettingsKey: readContent.executionSettingsKey,
      async execute(call) {
        const parsed = readFileByIdSchema.parse(call.input);
        const id = FileEntryIdSchema.parse(parsed.file_entry_id);
        const reader = createReadFileTool(
          files,
          { fileEntryIds: new Set([id]) },
          parser,
          undefined,
          acceptsImages,
          readContent,
        );
        const result = await reader.execute({ ...call, input: parsed });
        call.signal.throwIfAborted();
        if (
          typeof result.value === 'object' &&
          result.value !== null &&
          !Array.isArray(result.value) &&
          result.value.status === 'ok'
        )
          access.approveLibraryRead(id);
        return result;
      },
    },
  ];
  const workspaceId = access.folderId;
  if (!workspaceId) return tools;
  tools.push(
    {
      ref: { source: 'builtin', capabilityId: LIST_WORKSPACE_TOOL_NAME },
      providerName: LIST_WORKSPACE_TOOL_NAME,
      displayName: 'List workspace',
      approval: 'auto',
      description: `${
        workspaceName
          ? `This conversation's workspace is the file-library folder ${JSON.stringify(workspaceName)}. `
          : ''
      }List a relative workspace directory; "." is the workspace itself. Files include their current fileEntryId; use it as base_file_entry_id when changing an existing path. No device paths are exposed.`,
      inputSchema: toRuntimeInputSchema(directorySchema),
      async execute({ input }) {
        const parsed = directorySchema.parse(input);
        const folder = await access.library.resolveDirectory(workspaceId, parsed.path);
        const [folders, result] = await Promise.all([
          access.library.folders(),
          access.library.list({ folderId: folder.id, cursor: parsed.cursor }),
        ]);
        return {
          value: {
            path: parsed.path,
            folders: folders.filter((item) => item.parentId === folder.id).map((item) => item.name),
            files: result.items.map((file) => ({
              name: file.name,
              fileEntryId: file.entry.id,
              revision: file.entry.updatedAt,
              size: file.entry.size,
              mediaType: file.entry.mediaType,
            })),
            nextCursor: result.nextCursor ?? null,
          },
          artifacts: [],
        };
      },
    },
    {
      ref: { source: 'builtin', capabilityId: 'find_workspace_files' },
      providerName: 'find_workspace_files',
      displayName: 'Find workspace files',
      deferred: true,
      approval: 'auto',
      description:
        'Find file names within the workspace and its descendants. Results identify current versions. Use library_search_files for files outside the workspace.',
      inputSchema: toRuntimeInputSchema(searchSchema),
      async execute({ input }) {
        const parsed = searchSchema.parse(input);
        const [result, folders] = await Promise.all([
          access.library.list({ workspaceId, search: parsed.query, cursor: parsed.cursor }),
          access.library.folders(),
        ]);
        const parents = new Map(folders.map((folder) => [folder.id, folder]));
        const results = result.items.map((file) => {
          return {
            path: workspaceFilePath(file, workspaceId, parents),
            fileEntryId: file.entry.id,
            revision: file.entry.updatedAt,
            mediaType: file.entry.mediaType,
            size: file.entry.size,
          };
        });
        return { value: { files: results, nextCursor: result.nextCursor ?? null }, artifacts: [] };
      },
    },
    {
      ref: { source: 'builtin', capabilityId: 'create_workspace_folder' },
      providerName: 'create_workspace_folder',
      displayName: 'Create workspace folder',
      deferred: true,
      approval: 'auto',
      description: 'Create one folder at a relative workspace path. Its parent must exist.',
      inputSchema: toRuntimeInputSchema(createFolderSchema),
      async execute({ input }): Promise<RuntimeToolResult> {
        const parsed = createFolderSchema.parse(input);
        const segments = workspacePathSegments(parsed.path);
        const name = segments.pop();
        if (!name)
          return {
            value: { status: 'error', message: 'A new folder name is required.' },
            artifacts: [],
          };
        const parent = await access.library.resolveDirectory(workspaceId, segments.join('/'));
        await access.library.createFolder(parent.id, name, workspaceId);
        return { value: { status: 'created', path: [...segments, name].join('/') }, artifacts: [] };
      },
    },
  );
  return tools;
}

function workspaceFilePath(
  file: LibraryFile,
  root: string,
  folders: ReadonlyMap<string, FileFolder>,
) {
  const parts = [file.name];
  let current = file.folderId;
  while (current && current !== root) {
    const folder = folders.get(current);
    if (!folder) break;
    parts.unshift(folder.name);
    current = folder.parentId;
  }
  return parts.join('/');
}

export const SEARCH_FILE_CONTENT_TOOL_NAME = 'search_file_content';
const contentSearchSchema = z.strictObject({
  query: z.string().min(1).max(512),
  path: z
    .string()
    .max(4096)
    .optional()
    .describe('Relative workspace path prefix. Use "." for the whole workspace.'),
  file_entry_ids: z
    .array(z.string().refine((id) => FileEntryIdSchema.safeParse(id).success))
    .min(1)
    .optional(),
  case_sensitive: z.boolean().optional(),
  is_regex: z.boolean().optional(),
  max_matches: z.int().min(1).max(200).optional(),
  context_lines: z.int().min(0).max(3).optional(),
});

const contentSearchByIdSchema = contentSearchSchema
  .omit({ path: true })
  .required({ file_entry_ids: true });

/** Only retain the requested context around a match, even for files with millions of lines. */
function matchContext(text: string, start: number, next: number, count: number) {
  const before: string[] = [];
  const after: string[] = [];
  while (start > 0 && before.length < count) {
    const end = start - 1;
    start = end === 0 ? 0 : text.lastIndexOf('\n', end - 1) + 1;
    before.unshift(text.slice(start, Math.min(start + 400, end)));
  }
  while (next < text.length && after.length < count) {
    const end = lineEnd(text, next);
    after.push(text.slice(next, Math.min(next + 400, end)));
    next = end + 1;
  }
  return { before, after };
}

export function createSearchFileContentTool(
  access: WorkspaceFileAccess,
  files: ManagedFileResolver,
  reader: ReturnType<typeof createReadFileContentReader>,
): RuntimeTool {
  return {
    ref: { source: 'builtin', capabilityId: SEARCH_FILE_CONTENT_TOOL_NAME },
    providerName: SEARCH_FILE_CONTENT_TOOL_NAME,
    displayName: 'Search file contents',
    description:
      (access.folderId
        ? 'Search UTF-8 lines in the workspace by default, or just the supplied file_entry_ids. Supply path as well to search both.'
        : 'Search UTF-8 lines in authorized file_entry_ids.') +
      ' Case-insensitive substring or line regex. Default 50 matching lines with optional context. Read the relevant window with read_file.',
    inputSchema: toRuntimeInputSchema(
      access.folderId ? contentSearchSchema : contentSearchByIdSchema,
    ),
    approval: 'auto',
    effect: 'read',
    async execute({ input, signal, toolCallId }) {
      const invalid = (message: string) => ({ value: { status: 'error', message }, artifacts: [] });
      const parsed = contentSearchSchema.safeParse(input);
      if (!parsed.success) return invalid(toolValidationError(parsed.error));
      const {
        query,
        path,
        file_entry_ids: ids,
        is_regex,
        case_sensitive,
        max_matches = 50,
        context_lines = 0,
      } = parsed.data;
      const workspace = access.folderId;
      if (!workspace && (!ids || path !== undefined))
        return invalid('Provide authorized file_entry_ids or link a workspace.');
      // A literal cannot span a line boundary. Regex anchors and escapes stay line-relative.
      const findInText = !is_regex && !query.includes('\n');
      let pattern: RegExp;
      try {
        if (is_regex && /\\[1-9]|\)[*+{]|\(\?[=!<]/.test(query))
          return invalid(
            'Use a simple line regex without backreferences, repeated groups or lookarounds.',
          );
        pattern = new RegExp(
          is_regex ? query : query.replace(/[.*+?^{}$()|[\]\\]/g, '\\$&'),
          (case_sensitive ? 'u' : 'iu') + (findInText ? 'g' : ''),
        );
      } catch {
        return invalid('Invalid regular expression.');
      }
      const matches: RuntimeJsonValue[] = [];
      const seen = new Set<string>();
      const encoder = new TextEncoder();
      // A timer can cost an entire display frame. Check elapsed work across files
      // so short scans can finish while long ones still yield to input and cancellation.
      let sliceStart = performance.now();
      let bytes = 0;
      let skipped = 0;
      const result = (truncated: boolean) => ({
        value: { status: 'ok', matches, truncated, skipped },
        artifacts: [],
      });
      const scan = async (entries: ReadonlyMap<FileEntryId, string | undefined>) => {
        signal.throwIfAborted();
        const sources = await files.resolveAvailable([...entries.keys()]);
        for (const [id, relativePath] of entries) {
          signal.throwIfAborted();
          if (seen.has(id)) continue;
          seen.add(id);
          const source = sources.get(id);
          if (
            !source ||
            source.size > READ_FILE_MAX_SOURCE_BYTES ||
            // Only explicitly requested files may try strict UTF-8 for an unfamiliar type.
            (!isSupportedTextAttachment(source) &&
              !isSvgMediaType(source.mediaType) &&
              (relativePath !== undefined || fileAttachmentMode(source) !== undefined))
          ) {
            skipped++;
            continue;
          }
          let content;
          try {
            content = await reader.read(source, signal, toolCallId);
          } catch {
            signal.throwIfAborted();
            skipped++;
            continue;
          }
          if (content.kind !== 'text') continue;
          const { text } = content;
          let nextHit = -1;
          for (let i = 0, next = 0; i === 0 || next < text.length; i++) {
            if (i % 8192 === 0 && performance.now() - sliceStart >= FILE_SCAN_SLICE_MS) {
              await yieldToRuntime();
              signal.throwIfAborted();
              sliceStart = performance.now();
            }
            const from = next;
            // Seek only once per matching line. A miss skips the remaining line slices.
            if (findInText && nextHit < from) {
              pattern.lastIndex = from;
              const hit = pattern.exec(text);
              if (!hit) break;
              nextHit = hit.index;
            }
            const end = lineEnd(text, from);
            next = end + 1;
            if (findInText && nextHit >= end) continue;
            const line = text.slice(from, end);
            const column = findInText ? nextHit - from : pattern.exec(line)?.index;
            if (column === undefined) continue;
            if (matches.length >= max_matches) return true;
            const start = Math.max(0, column - 120);
            const match = {
              fileEntryId: id,
              ...(source.revision !== undefined ? { revision: source.revision } : {}),
              path: relativePath ?? source.name,
              line: i + 1,
              column: column + 1,
              text: line.slice(start, start + 800),
              ...(start || line.length > 800 ? { lineTruncated: true } : {}),
              ...(context_lines ? matchContext(text, from, next, context_lines) : {}),
            };
            bytes += encoder.encode(JSON.stringify(match)).length + 1;
            if (bytes > READ_FILE_MAX_TEXT_BYTES) return true;
            matches.push(match);
          }
        }
        return false;
      };
      if (ids) {
        const explicit = new Map<FileEntryId, undefined>();
        for (const id of new Set(ids)) {
          signal.throwIfAborted();
          explicit.set(await access.resolveRead({ file_entry_id: id }), undefined);
        }
        if (await scan(explicit)) return result(true);
      }
      if (workspace && (!ids || path !== undefined)) {
        let normalized: string;
        try {
          normalized = fileNameKey(workspacePathSegments(path ?? '.').join('/'));
        } catch (error) {
          return invalid(error instanceof Error ? error.message : 'Invalid workspace path.');
        }
        const trailingSlash = Boolean(normalized && path?.endsWith('/'));
        const matchesPath = (relativePath: string) => {
          if (!normalized) return true;
          const candidate = fileNameKey(relativePath);
          if (trailingSlash) return candidate.startsWith(normalized + '/');
          return candidate === normalized || candidate.startsWith(normalized + '/');
        };
        const folders = new Map(
          (await access.library.folders()).map((folder) => [folder.id, folder]),
        );
        let cursor: string | undefined;
        do {
          signal.throwIfAborted();
          const page = await access.library.list({ workspaceId: workspace, cursor, limit: 100 });
          const entries = new Map<FileEntryId, string>();
          for (const file of page.items) {
            const relativePath = workspaceFilePath(file, workspace, folders);
            if (matchesPath(relativePath)) entries.set(file.entry.id, relativePath);
          }
          if (entries.size && (await scan(entries))) return result(true);
          cursor = page.nextCursor ?? undefined;
        } while (cursor);
      }
      return result(false);
    },
  };
}
