import { type PropsWithChildren, useMemo } from 'react';

import { ErrorBoundary } from '@/frontend/components/ErrorBoundary';
import { useI18n } from '@/frontend/i18n';
import type { DiagnosticUploadResult } from '@/shared/contracts/diagnostics';

import { RecoveryScreen } from '../RecoveryScreen';

type RecoveryUploadResolver = () =>
  | ((signal?: AbortSignal) => Promise<DiagnosticUploadResult>)
  | undefined;

/** Replaces the app tree with a recoverable screen when any part of it fails to render. */
export function AppErrorBoundary({
  children,
  resolveReportDiagnostics,
}: PropsWithChildren<{
  resolveReportDiagnostics?: RecoveryUploadResolver;
}>) {
  return (
    <ErrorBoundary
      fallback={(reset) => (
        <RenderFailureScreen resolveReportDiagnostics={resolveReportDiagnostics} onRetry={reset} />
      )}
      operation="app.render"
    >
      {children}
    </ErrorBoundary>
  );
}

function RenderFailureScreen({
  onRetry,
  resolveReportDiagnostics,
}: {
  onRetry: () => void;
  resolveReportDiagnostics?: RecoveryUploadResolver;
}) {
  const { t } = useI18n();
  const onReportDiagnostics = useMemo(
    () => resolveReportDiagnostics?.(),
    [resolveReportDiagnostics],
  );

  return (
    <RecoveryScreen
      description={t('recovery.renderFailed.description')}
      diagnosticsAction={
        onReportDiagnostics && {
          actionLabel: t('recovery.diagnostics.action'),
          failedLabel: t('recovery.diagnostics.failed'),
          onUpload: onReportDiagnostics,
          unknownLabel: t('settings.about.diagnostics.unknownHint'),
          uploadedLabel: (reportId) => t('recovery.diagnostics.uploaded', { reportId }),
          uploadingLabel: t('recovery.diagnostics.uploading'),
        }
      }
      onRetry={onRetry}
      retryLabel={t('common.retry')}
      title={t('recovery.renderFailed.title')}
    />
  );
}
