/**
 * `read_file`: the model reads a managed text, document, or image file it already holds a
 * reference to.
 *
 * Reads allow conversation references and the selected workspace. Outside
 * library access goes through the library_read_file tool.
 * Output is a bounded line or code-point window so a large file is
 * paged rather than dumped into the context.
 */

import * as z from 'zod';

import {
  readAttachmentContent,
  type ReadAttachmentContent,
} from '@/backend/services/file/attachments/content';
import { countCodePoints } from '@/backend/services/file/text';
import { getFileOcrEngine, linkFileOcr } from '@/backend/services/file/textExtraction';
import type {
  ParsedAnydocDocument,
  ParsedDocument,
} from '@/backend/services/file/textExtraction/parser';
import { raceAbort } from '@/backend/utils/raceAbort';
import {
  DEFAULT_DOCUMENT_PARSER_MODE,
  FileAttachmentError,
  isCloudOcrEngine,
  type DocumentParserMode,
  type FileAttachmentIssue,
  type OcrEngine,
} from '@/shared/contracts/fileAttachment';
import type { FileEntryId } from '@/shared/data/types/file';
import { FileEntryIdSchema } from '@/shared/data/types/file';
import { isAudioMediaType } from '@/shared/utils/audioFileTypes';
import { documentFileTypeFromMediaType } from '@/shared/utils/documentFileTypes';
import {
  MAX_IMAGE_ATTACHMENT_BYTES,
  MAX_TEXT_ATTACHMENT_BYTES,
} from '@/shared/utils/fileAttachmentPolicy';
import { isAiSupportedImageMediaType } from '@/shared/utils/imageFileTypes';
import { yieldToRuntime } from '@/shared/utils/yieldToRuntime';

import type {
  ManagedFileFact,
  ManagedFileResolver,
  TurnFileScope,
} from '../../../resources/managedFileResolver';
import type { RuntimeTool, RuntimeToolResult } from '../../../runtime';
import { toRuntimeInputSchema } from '../../runtimeToolSchema';
import type { WorkspaceFileAccess } from '../../workspaceFileAccess';

export const READ_FILE_TOOL_NAME = 'read_file';
export const READ_FILE_MAX_SOURCE_BYTES = MAX_TEXT_ATTACHMENT_BYTES;
export const READ_FILE_DEFAULT_LINE_LIMIT = 500;
export const READ_FILE_MAX_LINE_LIMIT = 2_000;
/** Below the attachment projection budget: a read is a window, not an attachment. */
export const READ_FILE_MAX_CHARACTERS = 100_000;
/**
 * Pi keeps only the first 50 KiB of a model-facing tool result. A window's text,
 * measured as it appears inside the serialized result, stops below that, leaving
 * room for the other fields, so `nextOffset` never skips text the model was cut off from.
 */
export const READ_FILE_MAX_TEXT_BYTES = 40 * 1024;
/** Shared budget for decoded text and document metadata. */
export const READ_FILE_MAX_CACHED_BYTES = 8 * 1024 * 1024;
/** Check between blocks, leaving time for input in a 60 Hz frame. */
export const FILE_SCAN_SLICE_MS = 12;

export const readFileInputSchema = z.strictObject({
  file_entry_id: z
    .string()
    .refine((value) => FileEntryIdSchema.safeParse(value).success, 'Must be a managed file UUID.')
    .describe('Managed file id from an attachment or an earlier file tool result.')
    .optional(),
  path: z
    .string()
    .min(1)
    .max(4096)
    .optional()
    .describe(
      'Relative workspace path; use instead of file_entry_id. Returns the current version id.',
    ),
  include_line_numbers: z
    .boolean()
    .optional()
    .describe('Prefix each line with N| in line mode only.'),
  start_line: z.int().min(1).optional().describe('One-based line to start from. Defaults to 1.'),
  limit: z
    .int()
    .min(1)
    .max(READ_FILE_MAX_LINE_LIMIT)
    .optional()
    .describe(`Maximum lines to return. Defaults to ${READ_FILE_DEFAULT_LINE_LIMIT}.`),
  offset: z
    .int()
    .min(0)
    .optional()
    .describe(
      'Zero-based Unicode code-point offset into the full text (AnyDoc: its IR JSON). Defaults to 0; continue with nextOffset.',
    ),
  max_characters: z
    .int()
    .min(1)
    .max(READ_FILE_MAX_CHARACTERS)
    .optional()
    .describe(
      `Maximum Unicode code points from offset. Defaults to ${READ_FILE_MAX_CHARACTERS}; a window also ends at about 40 KB of text, so continue with nextOffset. Do not combine with start_line or limit.`,
    ),
});

export const readFileByIdSchema = readFileInputSchema
  .omit({ path: true })
  .required({ file_entry_id: true });

export type ReadFileFiles = {
  readImage?: ManagedFileResolver['readImage'];
  readImageText: ManagedFileResolver['readImageText'];
  readAsBytes(file: ManagedFileFact, signal: AbortSignal): Promise<Uint8Array | undefined>;
  resolveAvailable(ids: readonly FileEntryId[]): Promise<ReadonlyMap<string, ManagedFileFact>>;
  readDocumentText: ManagedFileResolver['readDocumentText'];
};

type ReadContent = (
  | Extract<ReadAttachmentContent, { kind: 'text' }>
  | {
      kind: 'document';
      json: string;
      metadata: {
        parser: 'anydoc';
        parserVersion: string;
        warnings: ParsedAnydocDocument['output']['warnings'];
        assets: {
          assetRef: string;
          contentType: ParsedAnydocDocument['output']['assets'][number]['contentType'];
          size: number;
          delivery: 'reference-only';
        }[];
      };
    }
) & { index?: PageIndex };

const NEEDS_VISION =
  'The current model cannot receive image pixels; tell the user that a vision-capable model is needed to inspect it.';
/** Read failures addressed to the model; the shared diagnostics address the user. */
const MODEL_FACING_READ_ERRORS: Partial<Record<FileAttachmentIssue['code'], string>> = {
  'document-empty':
    'The document has no readable text after extraction and any applicable PDF text recognition. Ask the user for a clearer scan or to attach the relevant pages as images.',
  'image-ocr-empty': `OCR found no readable text in this image. ${NEEDS_VISION}`,
  'image-ocr-failed': `OCR could not read this image. ${NEEDS_VISION}`,
  'image-ocr-unsupported': `OCR is unavailable for this image. ${NEEDS_VISION}`,
};

const ANYDOC_READ_INSTRUCTIONS =
  'AnyDoc returns IR JSON as json-fragment windows: use offset/max_characters, never line parameters. Concatenate text windows in order and continue with nextOffset until complete. Embedded assets are references only.';

/** Each deferred reader must describe its media rules without loading another tool. */
export function buildFileReadInstructions(
  documentParserMode: DocumentParserMode,
  acceptsImages: boolean,
  ocrEngine: OcrEngine,
): string {
  const documents =
    documentParserMode === 'deepseek'
      ? `PDF/DOC/DOCX/PPT/PPTX are sent to DeepSeek OCR; other documents use AnyDoc. ${ANYDOC_READ_INSTRUCTIONS}`
      : documentParserMode === 'anydoc'
        ? `Office/ODF/RTF/EPUB use AnyDoc. ${ANYDOC_READ_INSTRUCTIONS}`
        : 'DOCX/PPTX/XLSX return built-in extracted text; legacy Office/ODF/RTF/EPUB are unsupported by this parser.';
  const pdf =
    documentParserMode !== 'deepseek' && isCloudOcrEngine(ocrEngine)
      ? ' PDF text reads send the file to DeepSeek OCR.'
      : '';
  return `This turn uses the ${documentParserMode} document parser. ${documents}${pdf} Text files up to ${READ_FILE_MAX_SOURCE_BYTES / 1024 / 1024} MiB support start_line/limit (1-based) or offset/max_characters (code points); Never combine the two groups. Continue at startLine + lineCount or nextOffset (when lineTruncated, continue with offset set to nextOffset); sourceTruncated means extractor-truncated. ${
    acceptsImages
      ? 'PNG/JPEG/WebP/GIF return image pixels (omit paging parameters). Code Mode receives image metadata only; use this tool directly, outside Code Mode, for pixels.'
      : isCloudOcrEngine(ocrEngine)
        ? 'Image reads send the image to DeepSeek OCR and return text only; the chat model receives no image pixels.'
        : 'Images return on-device OCR text from the first frame; the chat model receives no image pixels.'
  }`;
}

function cacheKey(source: ManagedFileFact) {
  // Documents and images are immutable versions. A text draft needs a revision.
  if (
    source.revision === undefined &&
    !documentFileTypeFromMediaType(source.mediaType) &&
    !isAiSupportedImageMediaType(source.mediaType)
  )
    return undefined;
  return `${source.fileEntryId}:${source.revision ?? ''}`;
}

/** Shared only by this turn's readers; authorization and availability stay with each tool call. */
export function createReadFileContentReader(
  files: ReadFileFiles,
  documentParserMode: DocumentParserMode = DEFAULT_DOCUMENT_PARSER_MODE,
  ocrEngine = getFileOcrEngine(),
) {
  const cache = new Map<string, { bytes: number; content: ReadContent }>();
  let cachedBytes = 0;
  let lastDocumentKey: string | undefined;
  const pending = new Map<
    string,
    { controller: AbortController; consumers: number; result: Promise<ReadContent> }
  >();

  const project = (content: ReadAttachmentContent, json?: string): ReadContent => {
    if (content.kind === 'text') return { ...content };
    const { parsed } = content;
    // Paging only needs JSON and output metadata, not another copy of the IR or embedded bytes.
    return {
      kind: 'document',
      json: json ?? JSON.stringify(parsed.output.ir),
      metadata: {
        parser: parsed.parser,
        parserVersion: parsed.parserVersion,
        warnings: parsed.output.warnings,
        assets: parsed.output.assets.map((asset) => ({
          assetRef: asset.assetRef,
          contentType: asset.contentType,
          size: asset.bytes.byteLength,
          delivery: 'reference-only',
        })),
      },
    };
  };

  const retain = (key: string, content: ReadContent, fromAttachment: boolean) => {
    if (cache.has(key)) return;
    const text = content.kind === 'document' ? content.json : content.text;
    const bytes =
      2 * text.length +
      (content.kind === 'document'
        ? 2 * JSON.stringify(content.metadata).length
        : 8 * (content.unrecognizedPages?.length ?? 0));
    if (bytes > READ_FILE_MAX_CACHED_BYTES) return;
    // Reserve both lazy indexes up front. A near-capacity body still fits without them.
    const indexBytes = 2 * Uint32Array.BYTES_PER_ELEMENT * Math.ceil(text.length / PAGE_STRIDE);
    const cost = bytes + indexBytes <= READ_FILE_MAX_CACHED_BYTES ? bytes + indexBytes : bytes;
    // Preparation visits current inputs first. Older history must not displace them.
    if (fromAttachment && cachedBytes + cost > READ_FILE_MAX_CACHED_BYTES) return;
    if (content.kind === 'document' || content.parser) {
      if (fromAttachment && lastDocumentKey) return;
      if (lastDocumentKey) {
        cachedBytes -= cache.get(lastDocumentKey)?.bytes ?? 0;
        cache.delete(lastDocumentKey);
      }
      lastDocumentKey = key;
    }
    // When there is no room for offsets, still reuse the totals on subsequent pages.
    content.index = { countsOnly: cost === bytes };
    for (const [oldKey, old] of cache) {
      if (cachedBytes + cost <= READ_FILE_MAX_CACHED_BYTES) break;
      cachedBytes -= old.bytes;
      cache.delete(oldKey);
    }
    cache.set(key, { content, bytes: cost });
    cachedBytes += cost;
  };

  const remember = (source: ManagedFileFact, value: ReadAttachmentContent, json?: string) => {
    const key = cacheKey(source);
    if (key !== undefined) retain(key, project(value, json), true);
  };

  const load = async (
    source: ManagedFileFact,
    signal: AbortSignal,
    key?: string,
  ): Promise<ReadContent> => {
    const content = await readAttachmentContent(
      source,
      {
        readBytes: (file, readSignal) => files.readAsBytes(file, readSignal),
        readDocumentText: (file, readSignal, mode) =>
          files.readDocumentText(file, readSignal, mode, ocrEngine),
        readImageText: (file, readSignal) => files.readImageText(file, readSignal, ocrEngine),
      },
      signal,
      READ_FILE_MAX_SOURCE_BYTES,
      documentParserMode,
    );
    signal.throwIfAborted();
    const result = project(content);
    if (key !== undefined) retain(key, result, false);
    return result;
  };

  const read = async (
    source: ManagedFileFact,
    signal: AbortSignal,
    toolCallId: string,
  ): Promise<ReadContent> => {
    signal.throwIfAborted();
    const key = cacheKey(source);
    const cached = key === undefined ? undefined : cache.get(key);
    if (key !== undefined && cached) {
      cache.delete(key);
      cache.set(key, cached);
      return cached.content;
    }
    // The tool row observes recognition by call ID, including reads by workspace path.
    const unlinkOcr = linkFileOcr(toolCallId, source.fileEntryId);
    try {
      if (key === undefined) return await load(source, signal);
      let operation = pending.get(key);
      if (!operation) {
        const controller = new AbortController();
        operation = {
          controller,
          consumers: 0,
          result: load(source, controller.signal, key),
        };
        pending.set(key, operation);
        const owner = operation;
        const remove = () => {
          if (pending.get(key) === owner) pending.delete(key);
        };
        void operation.result.then(remove, remove);
      }
      const owner = operation;
      owner.consumers += 1;
      try {
        const content = await raceAbort(owner.result, signal);
        signal.throwIfAborted();
        return content;
      } finally {
        owner.consumers -= 1;
        if (owner.consumers === 0 && pending.get(key) === owner) {
          pending.delete(key);
          owner.controller.abort(signal.reason);
        }
      }
    } finally {
      unlinkOcr();
    }
  };
  return {
    read,
    remember,
    documentParserMode,
    ocrEngine,
    executionSettingsKey: JSON.stringify([documentParserMode, ocrEngine]),
  };
}

export function createReadFileTool(
  files: ReadFileFiles,
  scope: TurnFileScope,
  documentParserMode: DocumentParserMode = DEFAULT_DOCUMENT_PARSER_MODE,
  access?: WorkspaceFileAccess,
  acceptsImages = true,
  readContent = createReadFileContentReader(files, documentParserMode),
): RuntimeTool {
  return {
    ref: { source: 'builtin', capabilityId: READ_FILE_TOOL_NAME },
    providerName: READ_FILE_TOOL_NAME,
    displayName: 'Read file',
    description: `Read a Cherry-managed file referenced in this conversation. Use file_entry_id from an attachment or an earlier file tool result. ${buildFileReadInstructions(readContent.documentParserMode, acceptsImages, readContent.ocrEngine)}`,
    inputSchema: toRuntimeInputSchema(access?.folderId ? readFileInputSchema : readFileByIdSchema),
    executionSettingsKey: readContent.executionSettingsKey,
    approval: 'auto',
    async execute({ input, signal, toolCallId }): Promise<RuntimeToolResult> {
      const parsed = readFileInputSchema.safeParse(input);
      if (!parsed.success) {
        return invalid(`Invalid input: ${z.prettifyError(parsed.error)}`);
      }
      const {
        file_entry_id,
        limit = READ_FILE_DEFAULT_LINE_LIMIT,
        start_line = 1,
        offset = 0,
        max_characters = READ_FILE_MAX_CHARACTERS,
      } = parsed.data;
      const hasLineParameters =
        parsed.data.start_line !== undefined ||
        parsed.data.limit !== undefined ||
        parsed.data.include_line_numbers === true;
      const hasJsonParameters =
        parsed.data.offset !== undefined || parsed.data.max_characters !== undefined;
      if (!access && (!file_entry_id || parsed.data.path))
        return invalid('Provide a managed file_entry_id.');
      const fileEntryId = access
        ? await access.resolveRead(parsed.data)
        : FileEntryIdSchema.parse(file_entry_id);
      if (!access && !scope.fileEntryIds.has(fileEntryId)) {
        return invalid('The file is not part of this conversation.');
      }

      signal.throwIfAborted();
      const source = (await files.resolveAvailable([fileEntryId])).get(fileEntryId);
      signal.throwIfAborted();
      if (!source) {
        return invalid('The managed file is unavailable.');
      }
      if (
        hasLineParameters &&
        hasJsonParameters &&
        !(isAiSupportedImageMediaType(source.mediaType) && acceptsImages)
      )
        return invalid('Line parameters and offset parameters cannot be combined.');
      if (isAudioMediaType(source.mediaType))
        return invalid(
          'Audio has no readable text yet. Use transcribe_audio first (load via tool_search if not offered), then read_file on its generated transcript. If that tool is unavailable, ask the user to transcribe the recording from the file menu.',
        );
      if (isAiSupportedImageMediaType(source.mediaType) && acceptsImages) {
        if (source.size > MAX_IMAGE_ATTACHMENT_BYTES)
          return invalid('The image exceeds the attachment byte limit.');
        if (hasLineParameters || hasJsonParameters)
          return invalid(
            'Images do not support paging parameters. Retry this read_file call without start_line, limit, offset, or max_characters.',
          );
        try {
          const image = await files.readImage?.(source, signal);
          signal.throwIfAborted();
          if (!image) return invalid('The image could not be read within the model image budget.');
          return {
            value: {
              status: 'ok',
              fileEntryId,
              ...(source.revision !== undefined ? { revision: source.revision } : {}),
              filename: source.name,
              mediaType: image.mediaType,
              delivery:
                'image-to-model; scripts receive metadata only; read again if pixels are unavailable after rebuilding history',
            },
            modelImages: [image],
            artifacts: [],
          };
        } catch {
          signal.throwIfAborted();
          return invalid('The managed image could not be read.');
        }
      }
      let text: string;
      let index: PageIndex | undefined;
      let sourceTruncated: boolean;
      let unrecognizedPages: number[] | undefined;
      let parser: 'builtin' | 'native-pdf' | 'native-image-ocr' | 'deepseek-ocr' | undefined;
      try {
        const content = await readContent.read(source, signal, toolCallId);
        signal.throwIfAborted();
        if (content.kind === 'document') {
          if (hasLineParameters)
            return invalid('AnyDoc JSON requires offset/max_characters, not start_line/limit.');
          const window = await characterWindow(
            content.json,
            offset,
            max_characters,
            content.index,
            signal,
          );
          return {
            value: {
              status: 'ok',
              fileEntryId,
              ...(source.revision !== undefined ? { revision: source.revision } : {}),
              filename: source.name,
              size: source.size,
              ...content.metadata,
              format: 'json-fragment',
              ...window,
            },
            artifacts: [],
          };
        }
        ({ text, sourceTruncated, parser, unrecognizedPages, index } = content);
      } catch (error) {
        signal.throwIfAborted();
        if (error instanceof FileAttachmentError) {
          if (error.issue.code === 'file-bytes' && error.issue.limit === READ_FILE_MAX_SOURCE_BYTES)
            return invalid(
              `${error.message} If available and authorized, use scan_text for UTF-8 lines or query_data for CSV/TSV/JSONL with file_entry_id ${fileEntryId}.`,
            );
          const cause = error.cause as ParsedDocument | undefined;
          if (cause?.parser === 'anydoc' && cause.output?.status === 'fallback') {
            return {
              value: {
                status: 'error',
                message: error.message,
                parser: cause.parser,
                parserVersion: cause.parserVersion,
                result: cause.output,
              },
              artifacts: [],
            };
          }
          return invalid(MODEL_FACING_READ_ERRORS[error.issue.code] ?? error.message);
        }
        return invalid('The managed file could not be read.');
      }
      signal.throwIfAborted();

      const header = {
        status: 'ok',
        fileEntryId,
        ...(source.revision !== undefined ? { revision: source.revision } : {}),
        filename: source.name,
        size: source.size,
        ...(parser ? { parser } : {}),
        ...(parser === 'native-image-ocr'
          ? {
              delivery:
                'ocr-text-only; first frame; image pixels and visual details are not available to the model',
            }
          : parser === 'deepseek-ocr' && isAiSupportedImageMediaType(source.mediaType)
            ? {
                delivery:
                  'ocr-text-only; image pixels and visual details are not available to the model',
              }
            : {}),
        ...(unrecognizedPages ? { unrecognizedPages } : {}),
      };
      if (hasJsonParameters) {
        return {
          value: {
            ...header,
            ...(await characterWindow(text, offset, max_characters, index, signal)),
            ...(sourceTruncated ? { sourceTruncated: true } : {}),
          },
          artifacts: [],
        };
      }
      const window = lineWindow(text, start_line, limit, parsed.data.include_line_numbers, index);
      return {
        value: {
          ...header,
          startLine: start_line,
          lineCount: window.lineCount,
          totalLines: window.totalLines,
          truncated: window.truncated,
          ...(sourceTruncated ? { sourceTruncated: true } : {}),
          ...(window.nextOffset !== undefined
            ? { lineTruncated: true, nextOffset: window.nextOffset }
            : {}),
          text: window.text,
        },
        artifacts: [],
      };
    },
  };
}

// One UTF-16 position per 1,024 lines or code points. Even newline-only text
// needs at most eight extra bytes per 1,024 code units for both indexes.
const PAGE_STRIDE = 1_024;
type Positions = { total: number; starts: Uint32Array };
type PageIndex = {
  countsOnly?: boolean;
  characters?: Positions & { cursor: number };
  lines?: Positions;
};

export async function characterWindow(
  text: string,
  offset: number,
  maxCharacters: number,
  index: PageIndex = {},
  signal?: AbortSignal,
) {
  // No surrogate pairs means character offsets already are string offsets.
  if (!index.characters) {
    const paired = /[\ud800-\udbff][\udc00-\udfff]/.test(text);
    const cursor = paired ? 0 : text.length;
    index.characters = {
      cursor,
      total: cursor,
      starts: new Uint32Array(
        paired && !index.countsOnly ? Math.ceil(text.length / PAGE_STRIDE) : 0,
      ),
    };
  }
  // Publish only complete blocks before yielding. Another page can continue the same
  // scan while this caller waits, including after this caller is cancelled.
  const positions = index.characters;
  const { starts } = positions;
  let sliceStart = performance.now();
  while (positions.cursor < text.length) {
    let i = positions.cursor;
    let total = positions.total;
    if (starts.length) starts[total / PAGE_STRIDE] = i;
    const end = total + PAGE_STRIDE;
    while (total < end && i < text.length) {
      i += text.codePointAt(i)! > 0xffff ? 2 : 1;
      total++;
    }
    positions.cursor = i;
    positions.total = total;
    if (
      i < text.length &&
      total % (32 * PAGE_STRIDE) === 0 &&
      performance.now() - sliceStart >= FILE_SCAN_SLICE_MS
    ) {
      await yieldToRuntime();
      signal?.throwIfAborted();
      sliceStart = performance.now();
    }
  }
  const totalCharacters = positions.total;
  let start = Math.min(offset, text.length);
  if (totalCharacters !== text.length && offset < totalCharacters) {
    const block = starts.length ? Math.floor(offset / PAGE_STRIDE) : 0;
    start = starts[block] ?? 0;
    for (let i = block * PAGE_STRIDE; i < offset; i++)
      start += text.codePointAt(start)! > 0xffff ? 2 : 1;
  } else if (offset >= totalCharacters) start = text.length;
  const { characterCount, end } = characterEnd(text, start, maxCharacters);
  const complete = offset + characterCount >= totalCharacters;
  return {
    offset,
    characterCount,
    totalCharacters,
    nextOffset: complete ? null : offset + characterCount,
    complete,
    text: text.slice(start, end),
  };
}

function characterEnd(text: string, start: number, maxCharacters: number) {
  let end = start;
  let characterCount = 0;
  let bytes = 0;
  while (end < text.length && characterCount < maxCharacters) {
    const code = text.codePointAt(end)!;
    bytes += serializedBytes(code);
    if (bytes > READ_FILE_MAX_TEXT_BYTES) break;
    characterCount++;
    end += code > 0xffff ? 2 : 1;
  }
  return { characterCount, end };
}

/** UTF-8 bytes of one code point inside a JSON string, escapes included. */
function serializedBytes(code: number): number {
  if (code === 0x22 || code === 0x5c) return 2;
  if (code < 0x20) return [0x08, 0x09, 0x0a, 0x0c, 0x0d].includes(code) ? 2 : 6;
  if (code < 0x80) return 1;
  if (code < 0x800) return 2;
  // JSON.stringify escapes a lone surrogate as \uXXXX.
  if (code >= 0xd800 && code <= 0xdfff) return 6;
  return code < 0x10000 ? 3 : 4;
}

/** Serialized bytes of `text`, stopping once they exceed `limit`. */
function textBytes(text: string, limit: number): number {
  let bytes = 0;
  for (let i = 0; i < text.length;) {
    const code = text.codePointAt(i)!;
    bytes += serializedBytes(code);
    if (bytes > limit) break;
    i += code > 0xffff ? 2 : 1;
  }
  return bytes;
}

type LineWindow = {
  lineCount: number;
  /** Set only when one line alone overran the budget: where its rest starts, as a code-point `offset`. */
  nextOffset?: number;
  text: string;
  totalLines: number;
  truncated: boolean;
};

export function lineEnd(text: string, from: number): number {
  const newline = text.indexOf('\n', from);
  return newline === -1 ? text.length : newline;
}

function linePositions(text: string, countsOnly?: boolean): Positions {
  const starts = new Uint32Array(countsOnly ? 0 : Math.ceil(text.length / PAGE_STRIDE));
  let total = 0;
  let position = 0;
  // A trailing newline adds no row, and an empty file has one empty line.
  do {
    if (!countsOnly && total % PAGE_STRIDE === 0) starts[total / PAGE_STRIDE] = position;
    position = lineEnd(text, position) + 1;
    total++;
  } while (position < text.length);
  return { starts, total };
}

/**
 * `limit` lines from `startLine` (one-based), cut further to the serialized-size
 * budget on a line boundary so `startLine + lineCount` is always the next line
 * to ask for.
 */
export function lineWindow(
  text: string,
  startLine: number,
  limit: number,
  includeLineNumbers = false,
  index: PageIndex = {},
): LineWindow {
  const start = startLine - 1;
  const { starts, total: totalLines } = (index.lines ??= linePositions(text, index.countsOnly));
  const block = starts.length ? Math.floor(start / PAGE_STRIDE) : 0;
  let position = starts[block] ?? 0;
  for (let i = block * PAGE_STRIDE; i < start && i < totalLines; i++)
    position = lineEnd(text, position) + 1;

  const kept: string[] = [];
  let bytes = 0;
  let nextOffset: number | undefined;
  for (let i = start; i < totalLines && kept.length < limit; i++) {
    const end = lineEnd(text, position);
    const prefix = includeLineNumbers ? `${i + 1}| ` : '';
    const line = prefix + text.slice(position, end);
    const separator = kept.length > 0 ? 2 : 0;
    bytes += separator + textBytes(line, READ_FILE_MAX_TEXT_BYTES - bytes - separator);
    if (bytes > READ_FILE_MAX_TEXT_BYTES) {
      if (kept.length === 0) {
        // For an oversized first line, a bounded prefix suffices to compute the continuation.
        const head = characterEnd(line, 0, READ_FILE_MAX_CHARACTERS);
        kept.push(line.slice(0, head.end));
        nextOffset = countCodePoints(text.slice(0, position)) + head.characterCount - prefix.length;
      }
      break;
    }
    kept.push(line);
    position = end + 1;
  }
  return {
    lineCount: kept.length,
    ...(nextOffset !== undefined ? { nextOffset } : {}),
    text: kept.join('\n'),
    totalLines,
    truncated: nextOffset !== undefined || start + kept.length < totalLines,
  };
}

function invalid(message: string): RuntimeToolResult {
  return { value: { status: 'error', message }, artifacts: [] };
}
