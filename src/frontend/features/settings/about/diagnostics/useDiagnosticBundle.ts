import { useState } from 'react';

import { useBackendModule } from '@/frontend/data';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import type { TextKey } from '@/frontend/i18n';
import {
  DiagnosticError,
  type DiagnosticReportInput,
  type DiagnosticUploadFailureReason,
  type DiagnosticUploadResult,
} from '@/shared/contracts/diagnostics';
import { loggerService } from '@/shared/core/logger/LoggerService';

import { rememberFeedback } from './feedbackHistory';

const logger = loggerService.withContext('DiagnosticBundle');
const FAILURE_KEYS = {
  not_configured: 'settings.about.diagnostics.failures.not_configured',
  invalid_archive: 'settings.about.diagnostics.failures.invalid_archive',
  archive_too_large: 'settings.about.diagnostics.failures.archive_too_large',
  authentication_failed: 'settings.about.diagnostics.failures.authentication_failed',
  rate_limited: 'settings.about.diagnostics.failures.rate_limited',
  service_unavailable: 'settings.about.diagnostics.failures.service_unavailable',
  submission_rejected: 'settings.about.diagnostics.failures.submission_rejected',
} as const satisfies Record<DiagnosticUploadFailureReason, string>;
const ERROR_KEYS = {
  BUNDLE_BUILD_FAILED: 'settings.about.diagnostics.errors.BUNDLE_BUILD_FAILED',
} as const satisfies Record<DiagnosticError['code'], string>;

type FeedbackState =
  | { status: 'editing' }
  | { status: 'failed'; messageKey: TextKey }
  | Extract<DiagnosticUploadResult, { status: 'uploaded' | 'submission_unknown' }>;

export function useDiagnosticBundle(screenshotId?: string) {
  const module = useBackendModule('diagnostics');
  const [selectedScreenshotId, setSelectedScreenshotId] = useState<string>();
  const isScreenshotIncluded = screenshotId !== undefined && selectedScreenshotId === screenshotId;
  const [state, setState] = useState<FeedbackState>({ status: 'editing' });
  const { getState, isRunning, run } = useAsyncAction();
  const canEdit = () => getState().status === 'idle';

  async function submit(
    description: string,
    details?: Pick<DiagnosticReportInput, 'feedback' | 'context' | 'diagnosis'>,
  ) {
    await run(async ({ isCurrent }) => {
      try {
        const result = await module.uploadBundle({
          description,
          ...details,
          ...(isScreenshotIncluded ? { screenshotId } : {}),
        });
        if (result.status === 'uploaded') {
          try {
            rememberFeedback(result.reportId, description);
          } catch {
            // Local history cannot turn an accepted submission into an upload failure.
            logger.warn('Failed to save feedback history');
          }
        }
        if (!isCurrent()) return;
        if (result.status === 'busy') {
          setState({ status: 'failed', messageKey: 'settings.about.diagnostics.errors.busy' });
        } else if (result.status === 'submission_failed') {
          setState({ status: 'failed', messageKey: FAILURE_KEYS[result.reason] });
        } else {
          setState(result);
        }
      } catch (error) {
        logger.error('Feedback submission failed', { error });
        if (isCurrent())
          setState({
            status: 'failed',
            messageKey:
              error instanceof DiagnosticError
                ? ERROR_KEYS[error.code]
                : 'settings.about.diagnostics.errors.operationFailed',
          });
      }
    });
  }

  return {
    state: isRunning ? ({ status: 'submitting' } as const) : state,
    isScreenshotIncluded,
    setScreenshotIncluded: (included: boolean) => {
      if (canEdit()) setSelectedScreenshotId(included ? screenshotId : undefined);
    },
    submit,
    edit: () => {
      if (canEdit()) setState({ status: 'editing' });
    },
    close: (onClose: () => void) => {
      if (canEdit()) onClose();
    },
  };
}
