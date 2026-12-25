import type { DiagnosticUploadResult } from '@/shared/contracts/diagnostics';

/**
 * Lazy recovery uploader for startup/render failure screens. Avoids eager loading of diagnostic
 * bundle code during healthy launches and works even when SQLite is unavailable.
 */
export function createRecoveryDiagnosticsUploader(
  reason: 'startup_failed' | 'render_failed',
  error?: Error,
): ((signal?: AbortSignal) => Promise<DiagnosticUploadResult>) | undefined {
  try {
    const diagnostics =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- lazy load only when a fatal recovery screen renders
      require('@/backend/services/diagnostics') as typeof import('@/backend/services/diagnostics');
    if (!diagnostics.isRecoveryDiagnosticUploadAvailable()) return undefined;
    return (signal?: AbortSignal) =>
      diagnostics.uploadRecoveryDiagnosticBundle({ reason, error, signal });
  } catch {
    return undefined;
  }
}
