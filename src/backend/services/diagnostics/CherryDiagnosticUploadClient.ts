import { CryptoDigestAlgorithm, digestStringAsync, randomUUID } from 'expo-crypto';
import { z } from 'zod';

import { hashLocalFile } from '@/backend/services/file/hash';
import {
  diagnosticDescriptionByteLength,
  DIAGNOSTIC_DESCRIPTION_MAX_BYTES,
  DiagnosticReportIdSchema,
  normalizeDiagnosticDescription,
  type DiagnosticUploadFailureReason,
} from '@/shared/contracts/diagnostics';
import { loggerService } from '@/shared/core/logger/LoggerService';

import { getNativeDiagnostics } from '../../../../modules/diagnostics';

const logger = loggerService.withContext('DiagnosticUpload');
const ARCHIVE_LIMIT_BYTES = 100 * 1024 * 1024;
const CLIENT_ID = 'cherry-studio';
// Native DiagnosticsModule exposes a single global cancelOperations(); track active ownership.
let activeNativeUploadOwner: symbol | null = null;
const UploadResponseSchema = z.object({
  id: DiagnosticReportIdSchema,
  status: z.literal('pending'),
});
const ErrorResponseSchema = z.object({ error: z.object({ code: z.string() }) });
const ERROR_REASONS: Record<string, DiagnosticUploadFailureReason | undefined> = {
  invalid_request: 'submission_rejected',
  invalid_content_type: 'submission_rejected',
  invalid_file_size: 'invalid_archive',
  invalid_diagnostic_archive: 'invalid_archive',
  invalid_diagnostic_source: 'submission_rejected',
  unsupported_signature_version: 'authentication_failed',
  invalid_signature_headers: 'authentication_failed',
  invalid_timestamp: 'authentication_failed',
  expired_timestamp: 'authentication_failed',
  invalid_signature: 'authentication_failed',
  request_too_large: 'archive_too_large',
  upload_too_large: 'archive_too_large',
  upload_rate_limited: 'rate_limited',
  upload_capacity_exceeded: 'service_unavailable',
  storage_unavailable: 'service_unavailable',
  diagnostic_storage_failed: 'service_unavailable',
};

export type CherryDiagnosticUploadResult =
  | { status: 'uploaded'; reportId: string }
  | { status: 'rejected'; reason: DiagnosticUploadFailureReason }
  | { status: 'submission_unknown' };

export class CherryDiagnosticUploadClient {
  get isAvailable(): boolean {
    try {
      return getNativeDiagnostics().isUploadConfigured();
    } catch {
      // Older development clients may not include the configured native transport.
      return false;
    }
  }

  async upload(input: {
    description: string;
    fileName: string;
    filePath: string;
    signal?: AbortSignal;
  }): Promise<CherryDiagnosticUploadResult> {
    input.signal?.throwIfAborted();
    if (!this.isAvailable) return { status: 'rejected', reason: 'not_configured' };
    const native = getNativeDiagnostics();
    const description = normalizeDiagnosticDescription(input.description);
    if (diagnosticDescriptionByteLength(description) > DIAGNOSTIC_DESCRIPTION_MAX_BYTES)
      return { status: 'rejected', reason: 'submission_rejected' };

    let fileSize: number;
    let fileSha256: string;
    let descriptionSha256: string;
    try {
      fileSize = native.identifyFile(input.filePath).size;
      if (!Number.isSafeInteger(fileSize) || fileSize <= 0 || !/\.zip$/i.test(input.fileName)) {
        logger.warn('Diagnostic bundle upload failed', {
          operation: 'diagnostics.upload',
          phase: 'prepare',
          reasonCode: 'invalid_archive',
        });
        return { status: 'rejected', reason: 'invalid_archive' };
      }
      if (fileSize > ARCHIVE_LIMIT_BYTES) {
        logger.warn('Diagnostic bundle upload failed', {
          operation: 'diagnostics.upload',
          phase: 'prepare',
          reasonCode: 'archive_too_large',
          byteLength: fileSize,
        });
        return { status: 'rejected', reason: 'archive_too_large' };
      }
      fileSha256 = await hashLocalFile(
        input.filePath,
        input.signal ?? new AbortController().signal,
      );
      input.signal?.throwIfAborted();
      descriptionSha256 = await digestStringAsync(CryptoDigestAlgorithm.SHA256, description);
      input.signal?.throwIfAborted();
    } catch (error) {
      input.signal?.throwIfAborted();
      logger.warn('Diagnostic bundle upload failed', error as Error, {
        operation: 'diagnostics.upload',
        phase: 'prepare',
        reasonCode: 'invalid_archive',
      });
      return { status: 'rejected', reason: 'invalid_archive' };
    }

    // Sign only after hashing, so large archives do not consume the timestamp window.
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const requestId = randomUUID().toLowerCase();
    const headers: Record<string, string> = {
      'X-Signature-Version': '2',
      'X-Client-ID': CLIENT_ID,
      'X-Diagnostics-Source': 'app',
      'X-Timestamp': timestamp,
      'X-Request-ID': requestId,
      'X-File-Size': fileSize.toString(),
      'X-File-SHA256': fileSha256,
      'X-Description-SHA256': descriptionSha256,
    };
    try {
      headers['X-Signature'] = await native.sign(
        [
          'v2',
          'POST',
          '/diagnostics',
          '',
          CLIENT_ID,
          timestamp,
          requestId,
          fileSize.toString(),
          fileSha256,
          descriptionSha256,
        ].join('\n'),
      );
    } catch (error) {
      input.signal?.throwIfAborted();
      logger.warn('Diagnostic bundle upload failed', error as Error, {
        operation: 'diagnostics.upload',
        phase: 'sign',
        reasonCode: 'authentication_failed',
      });
      return { status: 'rejected', reason: 'authentication_failed' };
    }

    input.signal?.throwIfAborted();
    const nativeOwner = Symbol('native-diagnostic-upload');
    activeNativeUploadOwner = nativeOwner;
    const cancel = () => {
      if (activeNativeUploadOwner === nativeOwner) native.cancelOperations();
    };
    input.signal?.addEventListener('abort', cancel, { once: true });
    try {
      const response = await native.upload(input.filePath, input.fileName, description, headers);
      input.signal?.throwIfAborted();
      let body: unknown;
      if (!response.invalidResponse) {
        try {
          body = JSON.parse(response.body);
        } catch {
          /* A missing acknowledgement must never become a fabricated success. */
        }
      }
      if (response.status === 201) {
        const parsed = UploadResponseSchema.safeParse(body);
        if (parsed.success) return { status: 'uploaded', reportId: parsed.data.id };
        logger.warn('Diagnostic bundle upload failed', {
          operation: 'diagnostics.upload',
          phase: 'parse',
          reasonCode: 'submission_unknown',
          statusCode: response.status,
        });
        return { status: 'submission_unknown' };
      }
      if (response.status >= 400 && response.status < 600) {
        const parsed = ErrorResponseSchema.safeParse(body);
        // A replay may refer to a submission that already reached storage.
        if (parsed.success && parsed.data.error.code === 'replayed_request') {
          logger.warn('Diagnostic bundle upload failed', {
            operation: 'diagnostics.upload',
            phase: 'upload',
            code: 'replayed_request',
            reasonCode: 'submission_unknown',
            statusCode: response.status,
          });
          return { status: 'submission_unknown' };
        }
        const knownCode =
          parsed.success && Object.hasOwn(ERROR_REASONS, parsed.data.error.code)
            ? parsed.data.error.code
            : undefined;
        const reason: DiagnosticUploadFailureReason =
          (knownCode ? ERROR_REASONS[knownCode] : undefined) ??
          (response.status === 401 || response.status === 403
            ? 'authentication_failed'
            : response.status === 413
              ? 'archive_too_large'
              : response.status === 429
                ? 'rate_limited'
                : response.status >= 500
                  ? 'service_unavailable'
                  : 'submission_rejected');
        logger.warn('Diagnostic bundle upload failed', {
          operation: 'diagnostics.upload',
          phase: 'upload',
          code: knownCode,
          reasonCode: reason,
          statusCode: response.status,
        });
        return { status: 'rejected', reason };
      }
      logger.warn('Diagnostic bundle upload failed', {
        operation: 'diagnostics.upload',
        phase: 'upload',
        reasonCode: 'submission_unknown',
        statusCode: response.status,
      });
      return { status: 'submission_unknown' };
    } catch (error) {
      input.signal?.throwIfAborted();
      const reason =
        error instanceof Error && 'code' in error && error.code === 'ERR_UPLOAD_PREPARATION'
          ? 'invalid_archive'
          : 'submission_unknown';
      logger.warn('Diagnostic bundle upload failed', error as Error, {
        operation: 'diagnostics.upload',
        phase: 'upload',
        reasonCode: reason,
      });
      if (reason === 'invalid_archive') return { status: 'rejected', reason: 'invalid_archive' };
      return { status: 'submission_unknown' };
    } finally {
      input.signal?.removeEventListener('abort', cancel);
      if (activeNativeUploadOwner === nativeOwner) activeNativeUploadOwner = null;
    }
  }
}
