import InfoIcon from '@cherrystudio/app-icons/icons/info';
import PencilIcon from '@cherrystudio/app-icons/icons/pencil';
import RotateCcwIcon from '@cherrystudio/app-icons/icons/rotate-ccw';
import { Button, MediaWorkspace } from '@cherrystudio/ui/components';
import { Inline } from '@cherrystudio/ui/layout';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { AiFailureDetailSheet } from '@/frontend/components/AiFailure';
import type { AiFailureSnapshot } from '@/shared/contracts/aiFailure';

import { paintingFailurePresentation } from '../utils/paintingFailurePresentation';

/** A stopped image keeps its canvas, which names the failure and brief; recovery sits below. */
export function PaintingGenerationFailure({
  failure,
  aspectRatio,
  message,
  onEditRetry,
  onRetry,
  onReport,
  prompt,
  status,
}: {
  failure?: AiFailureSnapshot;
  aspectRatio: number;
  message?: string;
  onEditRetry?: () => void;
  onRetry?: () => Promise<void>;
  onReport: (destination?: 'feedback' | 'diagnosis') => void;
  prompt: string | undefined;
  status: 'failed' | 'interrupted';
}) {
  const { t } = useTranslation();
  const [isDetailOpen, setIsDetailOpen] = useState(false);
  const [isRetrying, setIsRetrying] = useState(false);
  const retryInFlight = useRef(false);
  const { titleKey, reasonCode } = paintingFailurePresentation(status, failure, message);

  async function retry() {
    if (!onRetry || retryInFlight.current) return;
    retryInFlight.current = true;
    setIsRetrying(true);
    try {
      await onRetry();
    } finally {
      retryInFlight.current = false;
      setIsRetrying(false);
    }
  }

  return (
    <MediaWorkspace.Failure
      title={t(titleKey)}
      aspectRatio={aspectRatio}
      prompt={prompt}
      testID="painting-generation-failure"
    >
      <Inline gap="compact" justify="center" wrap>
        {onRetry ? (
          <Button
            accessibilityLabel={t('painting.status.retry')}
            disabled={isRetrying}
            icon={<RotateCcwIcon />}
            loading={isRetrying}
            onPress={retry}
            shape="pill"
            size="sm"
            testID="painting-generation-retry"
          >
            <Button.Label>{t('painting.status.retry')}</Button.Label>
          </Button>
        ) : null}
        {onEditRetry ? (
          <Button
            accessibilityLabel={t('painting.status.editRetry')}
            disabled={isRetrying}
            icon={<PencilIcon />}
            onPress={onEditRetry}
            shape="pill"
            size="sm"
            testID="painting-generation-edit-retry"
            variant="secondary"
          >
            <Button.Label>{t('painting.status.editRetry')}</Button.Label>
          </Button>
        ) : null}
        {status === 'failed' ? (
          <Button
            accessibilityLabel={t('painting.errorDetail.action')}
            icon={<InfoIcon />}
            onPress={() => setIsDetailOpen(true)}
            shape="pill"
            size="sm"
            variant="secondary"
          />
        ) : null}
      </Inline>
      {isDetailOpen ? (
        <AiFailureDetailSheet
          data={{
            ...failure,
            reasonCode,
            message: message?.trim() ? message : t('painting.errorDetail.unavailable'),
          }}
          onClose={() => setIsDetailOpen(false)}
          onReport={onReport}
          testID="painting-error-detail"
        />
      ) : null}
    </MediaWorkspace.Failure>
  );
}
