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

import type { ParsedAnydocDocument, ParsedDocument } from '@/backend/services/file/documentParser';
import { getFileOcrEngine, linkFileOcr } from '@/backend/services/file/fileTextExtraction';
import {
  readAttachmentContent,
  type ReadAttachmentContent,
} from '@/backend/services/file/readAttachmentContent';
import { countCodePoints } from '@/backend/services/file/utf8Text';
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

import type {
  ManagedFileFact,
  ManagedFileResolver,
  TurnFileScope,
} from '../resources/managedFileResolver';
import type { RuntimeTool, RuntimeToolResult } from '../runtime';
import { toRuntimeInputSchema } from './runtimeToolSchema';
import type { WorkspaceFileAccess } from './workspaceFileAccess';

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

type ReadContent =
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
    };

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
  'AnyDoc documents return original IR JSON as explicit json-fragment windows. Use offset and max_characters, never line parameters. Concatenate text windows in order to recover JSON.stringify(original IR); continue with nextOffset until complete. Unknown fields and styles are retained. Embedded assets are references only.';

/** Each deferred reader must describe its media rules without loading another tool. */
export function buildFileReadInstructions(
  documentParserMode: DocumentParserMode,
  acceptsImages: boolean,
  ocrEngine: OcrEngine,
): string {
  const documents =
    documentParserMode === 'deepseek'
      ? `PDF, DOC, DOCX, PPT, and PPTX are sent to DeepSeek OCR and return extracted text. Other supported documents use AnyDoc. ${ANYDOC_READ_INSTRUCTIONS}`
      : documentParserMode === 'anydoc'
        ? `Office, ODF, RTF, and EPUB use AnyDoc. ${ANYDOC_READ_INSTRUCTIONS}`
        : 'DOCX, PPTX, and XLSX return built-in extracted text. Legacy Office, ODF, RTF, and EPUB are unsupported by this parser.';
  const pdf =
    documentParserMode !== 'deepseek' && isCloudOcrEngine(ocrEngine)
      ? ' PDF text reads send the file to DeepSeek OCR.'
      : '';
  return `This turn uses the ${documentParserMode} document parser. ${documents}${pdf} Extracted and ordinary text support either start_line and limit (one-based) or offset and max_characters (Unicode code points). Never combine the two groups. Continue with startLine + lineCount for lines or nextOffset for offsets. A line larger than one window is flagged with lineTruncated; continue with offset set to nextOffset. sourceTruncated means the extractor reached its own limit. ${
    acceptsImages
      ? 'PNG, JPEG, WebP and GIF reads return bounded image pixels; omit paging parameters. Code Mode receives image metadata only: use this tool directly, outside Code Mode, to inspect pixels. After history is rebuilt, read the image again if its pixels are no longer available.'
      : isCloudOcrEngine(ocrEngine)
        ? 'PNG, JPEG, WebP and GIF reads send the image to DeepSeek OCR and return text only, with the same paging parameters. The chat model receives no image pixels.'
        : 'PNG, JPEG, WebP and GIF reads return on-device OCR text from the first frame, with the same paging parameters. The chat model receives no image pixels.'
  }`;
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

  const load = async (source: ManagedFileFact, signal: AbortSignal): Promise<ReadContent> => {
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
    if (content.kind === 'text') return content;
    const { parsed } = content;
    // Paging only needs JSON and output metadata, not another copy of the IR or embedded bytes.
    return {
      kind: 'document',
      json: JSON.stringify(parsed.output.ir),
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

  const read = async (
    source: ManagedFileFact,
    signal: AbortSignal,
    toolCallId: string,
  ): Promise<ReadContent> => {
    signal.throwIfAborted();
    // Documents and images are immutable versions. Plain text may be a rewritten turn draft.
    const isDocument = !!(
      documentFileTypeFromMediaType(source.mediaType) ||
      isAiSupportedImageMediaType(source.mediaType)
    );
    const isCacheable = isDocument || source.revision !== undefined;
    const key = `${source.fileEntryId}:${source.revision ?? ''}`;
    const cached = cache.get(key);
    if (isCacheable && cached) {
      cache.delete(key);
      cache.set(key, cached);
      return cached.content;
    }
    // The tool row observes recognition by call ID, including reads by workspace path.
    const unlinkOcr = linkFileOcr(toolCallId, source.fileEntryId);
    try {
      if (!isCacheable) return await load(source, signal);
      let operation = pending.get(key);
      if (!operation) {
        const controller = new AbortController();
        operation = {
          controller,
          consumers: 0,
          result: load(source, controller.signal).then((content) => {
            controller.signal.throwIfAborted();
            const bytes =
              content.kind === 'document'
                ? 2 * (content.json.length + JSON.stringify(content.metadata).length)
                : 2 * content.text.length + 8 * (content.unrecognizedPages?.length ?? 0);
            if (isDocument) {
              if (lastDocumentKey) {
                cachedBytes -= cache.get(lastDocumentKey)?.bytes ?? 0;
                cache.delete(lastDocumentKey);
              }
              lastDocumentKey = key;
            }
            if (bytes <= READ_FILE_MAX_CACHED_BYTES) {
              for (const [oldKey, old] of cache) {
                if (cachedBytes + bytes <= READ_FILE_MAX_CACHED_BYTES) break;
                cachedBytes -= old.bytes;
                cache.delete(oldKey);
              }
              cache.set(key, { content, bytes });
              cachedBytes += bytes;
            }
            return content;
          }),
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
          'Audio has no readable text yet. Use transcribe_audio first, then read_file on its generated transcript. If that tool is unavailable, ask the user to transcribe the recording from the file menu.',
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
      let sourceTruncated: boolean;
      let unrecognizedPages: number[] | undefined;
      let parser: 'builtin' | 'native-pdf' | 'native-image-ocr' | 'deepseek-ocr' | undefined;
      try {
        const content = await readContent.read(source, signal, toolCallId);
        signal.throwIfAborted();
        if (content.kind === 'document') {
          if (hasLineParameters)
            return invalid('AnyDoc JSON requires offset/max_characters, not start_line/limit.');
          const window = characterWindow(content.json, offset, max_characters);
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
        ({ text, sourceTruncated, parser, unrecognizedPages } = content);
      } catch (error) {
        signal.throwIfAborted();
        if (error instanceof FileAttachmentError) {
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
            ...characterWindow(text, offset, max_characters),
            ...(sourceTruncated ? { sourceTruncated: true } : {}),
          },
          artifacts: [],
        };
      }
      const window = lineWindow(text, start_line, limit, parsed.data.include_line_numbers);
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

/** Map code-point offsets to string indices without iterating every character as a string. */
export function characterWindow(text: string, offset: number, maxCharacters: number) {
  let start = offset;
  let totalCharacters = text.length;
  // Only a paired surrogate contributes an extra UTF-16 code unit.
  const first = text.search(/[\ud800-\udbff]/);
  for (let i = first; i !== -1 && i < text.length; i++) {
    if (text.codePointAt(i)! <= 0xffff) continue;
    if (i < start) start++;
    totalCharacters--;
    i++;
  }
  let end = start;
  let characterCount = 0;
  let bytes = 0;
  for (const character of text.slice(start, start + maxCharacters * 2)) {
    if (characterCount === maxCharacters) break;
    bytes += serializedBytes(character);
    if (bytes > READ_FILE_MAX_TEXT_BYTES) break;
    characterCount++;
    end += character.length;
  }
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

/** UTF-8 bytes of one code point inside a JSON string, escapes included. */
function serializedBytes(character: string): number {
  const code = character.codePointAt(0)!;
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
  for (const character of text) {
    bytes += serializedBytes(character);
    if (bytes > limit) break;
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
): LineWindow {
  const start = startLine - 1;
  // Count all lines, retaining only the requested rows. A trailing newline adds no row.
  const requested: string[] = [];
  let totalLines = 0;
  let windowStart = 0;
  let position = 0;
  do {
    const end = lineEnd(text, position);
    if (totalLines === start) windowStart = position;
    if (totalLines >= start && requested.length < limit) requested.push(text.slice(position, end));
    totalLines++;
    position = end + 1;
  } while (position < text.length);
  const kept: string[] = [];
  // Serialized bytes never undercount UTF-16 length, so this budget also bounds characters.
  let bytes = 0;
  const prefix = (index: number) => (includeLineNumbers ? `${startLine + index}| ` : '');
  for (const raw of requested) {
    const line = prefix(kept.length) + raw;
    // An escaped newline separator is two bytes.
    const separator = kept.length > 0 ? 2 : 0;
    const size = textBytes(line, READ_FILE_MAX_TEXT_BYTES - bytes - separator) + separator;
    if (bytes + size > READ_FILE_MAX_TEXT_BYTES) {
      break;
    }
    kept.push(line);
    bytes += size;
  }
  let nextOffset: number | undefined;
  if (kept.length === 0 && requested.length > 0) {
    // One line over budget alone: return its head. A later line cannot reach
    // the rest, so the result hands over the code-point offset that does.
    const head = characterWindow(prefix(0) + requested[0]!, 0, READ_FILE_MAX_CHARACTERS);
    kept.push(head.text);
    if (!head.complete) {
      const lineStart = countCodePoints(text.slice(0, windowStart));
      nextOffset = lineStart + head.characterCount - prefix(0).length;
    }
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
