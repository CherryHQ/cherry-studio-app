import * as z from 'zod';

import { fileEntryService } from '@/backend/data/services/FileEntryService';
import { createInternalEntryWithPreview } from '@/backend/services/file/filePreviewStorage';
import {
  detectOfficeDownloadFormat,
  OFFICE_DOWNLOAD_MEDIA_TYPES,
} from '@/backend/services/file/officeDownloadFormat';
import { isStaticDownloadedSvg, SVG_MEDIA_TYPE } from '@/backend/services/file/svgDownloadFormat';
import { createHttpClient, HttpError, isHttpError, isPublicWebUrl } from '@/backend/services/http';
import { isDataApiError } from '@/shared/data/api/errors';
import { filenameExtension, readableFilename } from '@/shared/data/types/file';
import {
  AI_SUPPORTED_IMAGE_MEDIA_TYPES,
  generatedImageExtension,
  imageMediaTypeFromHeader,
} from '@/shared/utils/imageFileTypes';

import { createCallErrorToolResult, type RuntimeTool } from '../../runtime';
import { toRuntimeInputSchema, toolValidationError } from '../runtimeToolSchema';

const MAX_FILE_BYTES = 8 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 30_000;
const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const IMAGE_MEDIA_TYPES: readonly string[] = [...AI_SUPPORTED_IMAGE_MEDIA_TYPES, 'image/avif'];
const PDF_MEDIA_TYPE = 'application/pdf';
const PDF_SIGNATURE = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
const FILE_ACCEPT = [
  ...IMAGE_MEDIA_TYPES,
  SVG_MEDIA_TYPE,
  PDF_MEDIA_TYPE,
  ...OFFICE_DOWNLOAD_MEDIA_TYPES,
].join(', ');

const inputSchema = z.strictObject({
  url: z.string().trim().min(1).max(8192).describe('Absolute HTTP(S) URL of the file itself.'),
  name: z.string().trim().min(1).max(255).optional().describe('Optional descriptive filename.'),
  save_to_library: z
    .boolean()
    .optional()
    .describe(
      'Save into the workspace or file library. Leave false or omitted to display the file only in this conversation; set true only when the user explicitly asks to download or save the file.',
    ),
});

export function createDownloadFileTool(folderId: string | null): RuntimeTool {
  return {
    ref: { source: 'builtin', capabilityId: 'download_file' },
    providerName: 'download_file',
    displayName: 'Download file',
    description:
      'Download one file from a direct HTTP(S) URL to display in the conversation or save to the file library. Supports PDF, Word (DOCX), Excel (XLSX), JPEG, PNG, GIF, WebP and AVIF up to 8 MiB, plus self-contained static SVG up to 512 KiB. By default (save_to_library omitted or false), the file appears only in this conversation without entering the file library — use this when showing web images or inspecting PDFs/DOCX/XLSX during research. Set save_to_library to true only when the user explicitly asks to download or save the file into their workspace or file library. The URL must serve the file directly without cookies or authentication headers. Use web_fetch to read a page or look for a file link. Use read_file with the returned fileEntryId to read the document or inspect pixels in a model-supported image format. AVIF and SVG can be shown to the user.',
    inputSchema: toRuntimeInputSchema(inputSchema),
    inputPreview: { textField: 'url', nameField: 'name' },
    approval: 'auto',
    deferred: true,
    async execute({ input, signal }) {
      signal.throwIfAborted();
      const parsed = inputSchema.safeParse(input);
      if (!parsed.success)
        return failure('invalid_tool_input', toolValidationError(parsed.error), true);
      const url = parseDownloadUrl(parsed.data.url);
      if (!url)
        return failure(
          'invalid_download_url',
          'Provide a direct HTTP(S) file URL with a public hostname and no URL credentials.',
          true,
        );

      try {
        const saveToLibrary = parsed.data.save_to_library ?? false;
        const { bytes, format, target } = await downloadBytes(url, signal);
        const name = downloadFilename(parsed.data.name, target, format.extension);
        const entry = await createInternalEntryWithPreview(
          fileEntryService,
          {
            data: bytes,
            ...(saveToLibrary ? { folderId } : { saveToLibrary: false }),
            mediaType: format.mediaType,
            name,
            provenance: 'imported',
            source: 'bytes',
          },
          signal,
        );
        return {
          value: {
            status: 'created',
            fileEntryId: entry.id,
            filename: entry.filename,
            mediaType: entry.mediaType,
            size: entry.size,
            savedToLibrary: saveToLibrary,
          },
          artifacts: [
            {
              ref: { kind: 'managed-file', fileEntryId: entry.id },
              mediaType: entry.mediaType,
              name: entry.filename,
              kind: 'created',
            },
          ],
        };
      } catch (error) {
        signal.throwIfAborted();
        if (isDataApiError(error)) throw error;
        return isHttpError(error)
          ? failure(error.code ?? 'file_download_failed', error.message)
          : failure('file_import_failed', 'The downloaded file could not be imported.');
      }
    },
  };
}

function parseDownloadUrl(input: string, base?: URL): URL | undefined {
  try {
    const url = new URL(input, base);
    if (!isPublicWebUrl(url) || url.pathname.startsWith('//')) return undefined;
    if (base?.protocol === 'https:' && url.protocol !== 'https:') return undefined;
    return url;
  } catch {
    return undefined;
  }
}

async function downloadBytes(url: URL, signal: AbortSignal) {
  const deadline = Date.now() + DOWNLOAD_TIMEOUT_MS;
  let target = url;
  for (let redirects = 0; ; redirects++) {
    signal.throwIfAborted();
    const timeoutMs = deadline - Date.now();
    if (timeoutMs <= 0)
      throw new HttpError('File download timed out.', {
        code: 'download_timeout',
        kind: 'timeout',
      });
    const client = createHttpClient({ baseUrl: target.origin, statusPolicy: 'all' });
    const response = await client.request<ArrayBuffer>({
      method: 'GET',
      path: target.pathname + target.search,
      logPath: '/[file]',
      headers: { Accept: FILE_ACCEPT },
      credentials: 'omit',
      redirect: 'manual',
      responseType: 'arraybuffer',
      maxResponseBytes: MAX_FILE_BYTES,
      timeoutMs,
      signal,
    });
    signal.throwIfAborted();
    if (REDIRECT_STATUSES.has(response.status)) {
      const location = response.headers.location;
      const next = location && parseDownloadUrl(location, target);
      if (redirects >= MAX_REDIRECTS || !next) {
        throw new HttpError('The file redirect could not be followed.', {
          code: 'download_redirect',
          kind: 'invalid_response',
        });
      }
      target = next;
      continue;
    }
    if (response.status !== 200) {
      throw new HttpError(`File download failed with HTTP ${response.status}.`, {
        code: 'download_http_error',
        kind: 'http',
        status: response.status,
      });
    }
    const bytes = new Uint8Array(response.data);
    const format = await detectDownloadFormat(bytes, signal);
    if (!format) {
      throw new HttpError('The URL did not return a supported PDF, DOCX, XLSX or image file.', {
        code: 'unsupported_download_format',
        kind: 'invalid_response',
      });
    }
    return { bytes, format, target };
  }
}

async function detectDownloadFormat(bytes: Uint8Array, signal: AbortSignal) {
  if (PDF_SIGNATURE.every((byte, index) => bytes[index] === byte))
    return { mediaType: PDF_MEDIA_TYPE, extension: 'pdf' };

  const mediaType = imageMediaTypeFromHeader(bytes.subarray(0, 64));
  if (mediaType && IMAGE_MEDIA_TYPES.includes(mediaType))
    return { mediaType, extension: generatedImageExtension(mediaType) };
  if (isStaticDownloadedSvg(bytes)) return { mediaType: SVG_MEDIA_TYPE, extension: 'svg' };
  return detectOfficeDownloadFormat(bytes, signal);
}

function downloadFilename(name: string | undefined, url: URL, extension: string): string {
  let base = name ?? url.pathname.split('/').at(-1) ?? '';
  if (name === undefined) {
    try {
      base = decodeURIComponent(base);
    } catch {
      // A server path can contain invalid percent escapes; retain it as display text.
    }
  }
  const existingExtension = filenameExtension(base);
  if (existingExtension) base = base.slice(0, -existingExtension.length - 1);
  return readableFilename(base, { extension, fallback: 'download' });
}

function failure(code: string, message: string, retryable = false) {
  return createCallErrorToolResult({ code, message, retryable, origin: 'tool' });
}
