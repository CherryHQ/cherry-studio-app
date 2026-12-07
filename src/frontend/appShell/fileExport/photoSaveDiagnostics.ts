import { Platform } from 'react-native';

export type PhotoUriKind = 'empty' | 'file' | 'content' | 'path' | 'http' | 'data' | 'other';

export type SavePhotoStage =
  | 'permission-check'
  | 'permission-request'
  | 'open-settings'
  | 'wait-active'
  | 'read'
  | 'validate-uri'
  | 'create-asset';

export type PhotoSaveErrorCode = 'empty-images' | 'invalid-uri';

export class PhotoSaveError extends Error {
  constructor(
    readonly code: PhotoSaveErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'PhotoSaveError';
  }
}

const MAX_DIAGNOSTIC_MESSAGE_LENGTH = 240;
const URI_PATTERN = /\b(?:(?:file|content|https?|ph|assets-library):\/\/|data:)[^\s'"<>)}\]]+/gi;
const POSIX_PATH_PATTERN = /(?<![\w.-])\/(?:[\w.@+-]+\/)+[\w.@+-]*/g;

/** Classify a photo source URI into a coarse, path-free kind for diagnostic logging. */
export function classifyPhotoUri(uri: string): PhotoUriKind {
  const trimmed = uri.trim();
  if (!trimmed) return 'empty';
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('file://')) return 'file';
  if (lower.startsWith('content://')) return 'content';
  if (lower.startsWith('http://') || lower.startsWith('https://')) return 'http';
  if (lower.startsWith('data:')) return 'data';
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return 'path';
  return 'other';
}

/**
 * Validate and normalize an image URI before passing it to MediaLibrary.Asset.create.
 * Bare absolute filesystem paths are normalized to `file://` URIs so Android's
 * ContentResolver can open them reliably.
 */
export function normalizePhotoSaveUri(uri: string): { uri: string; uriKind: PhotoUriKind } {
  const trimmed = uri.trim();
  const uriKind = classifyPhotoUri(trimmed);
  if (uriKind === 'empty') {
    throw new PhotoSaveError('invalid-uri', 'Image URI is empty.');
  }
  if (uriKind === 'path') {
    return { uri: `file://${encodeURI(trimmed)}`, uriKind };
  }
  return { uri: trimmed, uriKind };
}

/** Redact URIs and local filesystem paths from diagnostic messages and bound length. */
export function sanitizeDiagnosticMessage(message: string): string {
  const redacted = message
    .replace(URI_PATTERN, '[redacted-uri]')
    .replace(POSIX_PATH_PATTERN, '[redacted-path]')
    .trim();
  if (redacted.length <= MAX_DIAGNOSTIC_MESSAGE_LENGTH) return redacted;
  return `${redacted.slice(0, MAX_DIAGNOSTIC_MESSAGE_LENGTH - 1)}…`;
}

export type PhotoSaveFailureLog = {
  error: Error;
  metadata: {
    operation: 'saveToPhotos';
    stage: SavePhotoStage;
    platform: typeof Platform.OS;
    platformVersion: typeof Platform.Version;
    errorName: string;
    errorMessage: string;
    code?: string;
    uriKind?: PhotoUriKind;
    imageCount?: number;
    imageIndex?: number;
  };
};

/**
 * Extract structured, PII-safe diagnostic metadata and a path-redacted Error
 * for standard logger reporting.
 */
export function buildPhotoSaveFailureLog(
  rawError: unknown,
  context: {
    stage: SavePhotoStage;
    uriKind?: PhotoUriKind;
    imageCount?: number;
    imageIndex?: number;
  },
): PhotoSaveFailureLog {
  const errorName = rawError instanceof Error && rawError.name ? rawError.name : typeof rawError;
  const rawMessage = rawError instanceof Error ? rawError.message : String(rawError);
  const errorMessage = sanitizeDiagnosticMessage(rawMessage);
  const rawCode =
    rawError !== null && typeof rawError === 'object' && 'code' in rawError
      ? (rawError as { code?: unknown }).code
      : undefined;
  const code =
    typeof rawCode === 'string' || typeof rawCode === 'number' ? String(rawCode) : undefined;

  const safeError = new Error(errorMessage);
  safeError.name = errorName;
  if (rawError instanceof Error && rawError.stack) {
    safeError.stack = rawMessage
      ? rawError.stack.replace(rawMessage, errorMessage)
      : rawError.stack;
  }

  return {
    error: safeError,
    metadata: {
      operation: 'saveToPhotos',
      stage: context.stage,
      platform: Platform.OS,
      platformVersion: Platform.Version,
      errorName,
      errorMessage,
      ...(code !== undefined ? { code } : {}),
      ...(context.uriKind !== undefined ? { uriKind: context.uriKind } : {}),
      ...(context.imageCount !== undefined ? { imageCount: context.imageCount } : {}),
      ...(context.imageIndex !== undefined ? { imageIndex: context.imageIndex } : {}),
    },
  };
}
