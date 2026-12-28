import * as z from 'zod';

import { FileEntryIdSchema } from '@/shared/data/types/file';

export const FileAttachmentIssueSchema = z.strictObject({
  code: z.enum([
    'unavailable',
    'metadata-mismatch',
    'unsupported-type',
    'model-unsupported',
    'runtime-unsupported',
    'audio-requires-standard',
    'count',
    'file-bytes',
    'context',
    'invalid-utf8',
    'nul-byte',
    'document-empty',
    'document-invalid',
    'document-ocr-failed',
    'document-ocr-unsupported',
    'image-ocr-empty',
    'image-ocr-failed',
    'image-ocr-unsupported',
    'parser-unavailable',
    'parser-unsupported',
    'pure-images-only',
  ]),
  fileEntryId: FileEntryIdSchema.optional(),
  name: z.string().optional(),
  limit: z.number().nonnegative().optional(),
});
export type FileAttachmentIssue = z.infer<typeof FileAttachmentIssueSchema>;

export class FileAttachmentError extends Error {
  constructor(
    readonly issue: FileAttachmentIssue,
    options?: ErrorOptions,
  ) {
    super(fileAttachmentDiagnostic(issue), options);
    this.name = 'FileAttachmentError';
  }
}

/** Persist facts about what was sent, never extracted file bodies. */
export const FileAttachmentReportSchema = z.strictObject({
  mode: z.enum([
    'image',
    'image-text',
    'text',
    'document-text',
    'document-ir',
    'provider-document',
    'audio',
    'reference',
  ]),
  sourceTruncated: z.boolean(),
  /** One-based PDF pages whose visual content did not yield recognized text. */
  unrecognizedPages: z.array(z.number().int().positive()).optional(),
  requestTruncated: z.boolean(),
  includedCharacters: z.number().int().nonnegative().optional(),
  parser: z
    .enum(['anydoc', 'builtin', 'native-pdf', 'native-image-ocr', 'deepseek-ocr'])
    .optional(),
  parserVersion: z.string().optional(),
  delivery: z.enum(['complete', 'deferred']).optional(),
  images: z
    .strictObject({
      sent: z.number().int().nonnegative(),
      omitted: z.number().int().nonnegative(),
      omittedReasons: z
        .array(z.enum(['model-unsupported', 'unsupported-type', 'budget']))
        .optional(),
    })
    .optional(),
});
export type FileAttachmentReport = z.infer<typeof FileAttachmentReportSchema>;

export type DocumentParserMode = 'anydoc' | 'builtin' | 'deepseek';
export const DEFAULT_DOCUMENT_PARSER_MODE: DocumentParserMode = 'anydoc';

export const OCR_ENGINES = ['local', 'deepseek'] as const;
export type OcrEngine = (typeof OCR_ENGINES)[number];

export type OcrEngineDefinition = {
  readonly execution: 'local' | 'cloud';
  readonly providerId?: 'deepseek';
};

export const OCR_ENGINE_DEFINITIONS = {
  local: { execution: 'local' },
  deepseek: { execution: 'cloud', providerId: 'deepseek' },
} as const satisfies Record<OcrEngine, OcrEngineDefinition>;

export function normalizeOcrEngine(value: unknown): OcrEngine {
  return OCR_ENGINES.find((engine) => engine === value) ?? 'local';
}

export function isCloudOcrEngine(engine: unknown): boolean {
  return OCR_ENGINE_DEFINITIONS[normalizeOcrEngine(engine)].execution === 'cloud';
}

/** Opaque JSON, not a schema for a particular community IR version. */
export type DocumentJsonValue =
  | null
  | boolean
  | number
  | string
  | DocumentJsonValue[]
  | { [key: string]: DocumentJsonValue };

export type DocumentAsset = {
  assetRef: string;
  contentType: string | null;
  bytes: ArrayBuffer;
};

export type DocumentAssetDelivery = {
  assetRef: string;
  contentType: string | null;
  size: number;
  status: 'sent' | 'model-unsupported' | 'unsupported-type' | 'budget';
};

/** Ephemeral send-time content. Neither IR nor derived image bytes are persisted. */
export type FileAttachmentContent =
  | { kind: 'text'; text: string }
  | {
      kind: 'document';
      parser: 'anydoc';
      parserVersion: string;
      totalCharacters: number;
      document:
        | {
            delivery: 'complete';
            result: { status: 'ok'; ir: DocumentJsonValue; warnings: string[] };
          }
        | { delivery: 'deferred' };
      assetDelivery: DocumentAssetDelivery[];
      /** Only admitted images travel to the runtime; references in the IR are unchanged. */
      assets: DocumentAsset[];
    };

export type FileAttachmentFact = {
  revision?: number;
  fileEntryId: z.infer<typeof FileEntryIdSchema>;
  mediaType: string;
  name: string;
  size: number;
};

/** Supplied by the business backend after resolving the actual selected model. */
export type FileAttachmentTarget = {
  purpose: 'chat' | 'painting';
  acceptsImages: boolean;
  /** Standard chat can pass an unrecognized file to tools without reading its contents. */
  canReferenceUnsupportedFiles?: boolean;
  maxImages?: number;
  maxInputTokens?: number;
};

function fileAttachmentDiagnostic(issue: FileAttachmentIssue): string {
  const name = `Attachment ${JSON.stringify(issue.name ?? '')}`;
  switch (issue.code) {
    case 'model-unsupported':
      return 'The selected model does not accept these attachments.';
    case 'file-bytes':
      return `${name} exceeds the ${issue.limit}-byte file limit.`;
    case 'nul-byte':
      return `${name} contains NUL bytes and appears to be binary.`;
    case 'invalid-utf8':
      return `${name} is not valid UTF-8 text.`;
    case 'document-empty':
      return `${name} has no readable text after document extraction and any applicable PDF text recognition.`;
    case 'document-invalid':
      return `${name} could not be parsed. It may be damaged or password-protected.`;
    case 'document-ocr-failed':
      return `${name} could not be read because scanned-page text recognition failed. The user can retry, or attach the relevant pages as images.`;
    case 'document-ocr-unsupported':
      return `${name} has no text layer, and scanned-page recognition does not support the current app language. The user can attach the relevant pages as images.`;
    case 'image-ocr-empty':
      return `${name} has no readable text. This model cannot see the image; choose a vision-capable model or remove the image.`;
    case 'image-ocr-failed':
      return `${name} could not be read by on-device text recognition. Retry, choose a vision-capable model, or remove the image.`;
    case 'image-ocr-unsupported':
      return `${name} cannot be read because on-device text recognition does not support the current app language. Choose a vision-capable model or remove the image.`;
    case 'parser-unavailable':
      return 'The document parser is unavailable. Rebuild the development client or select the built-in parser.';
    case 'parser-unsupported':
      return `${name} is not supported by the selected document parser.`;
    case 'pure-images-only':
      return `${name} cannot be attached in pure mode; only images are supported.`;
    default:
      return `${name}: ${issue.code}`;
  }
}
