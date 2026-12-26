import { Typography } from '@cherrystudio/ui/components';
import { ContentStack, StateRegion } from '@cherrystudio/ui/layout';
import { Button, ContentState } from '@cherrystudio/ui/shell';
import { useEffect, useRef, useState } from 'react';
import { type LayoutChangeEvent } from 'react-native';

import type { DiagnosticUploadResult } from '@/shared/contracts/diagnostics';

export type RecoveryDiagnosticsAction = {
  actionLabel: string;
  failedLabel: string;
  onUpload: (signal: AbortSignal) => Promise<DiagnosticUploadResult>;
  unknownLabel?: string;
  uploadedLabel: (reportId: string) => string;
  uploadingLabel: string;
};

type RecoveryScreenProps = {
  description: string;
  diagnosticsAction?: RecoveryDiagnosticsAction;
  onLayout?: (event: LayoutChangeEvent) => void;
  onRetry: () => void;
  retryLabel: string;
  secondaryAction?: { label: string; onPress: () => void };
  title: string;
};

type UploadStatus =
  | { kind: 'idle' }
  | { kind: 'uploading' }
  | { kind: 'uploaded'; reportId: string }
  | { kind: 'unknown' }
  | { kind: 'failed' };

export function RecoveryScreen({
  description,
  diagnosticsAction,
  onLayout,
  onRetry,
  retryLabel,
  secondaryAction,
  title,
}: RecoveryScreenProps) {
  const [uploadStatus, setUploadStatus] = useState<UploadStatus>({ kind: 'idle' });
  const uploadAbortRef = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      uploadAbortRef.current?.abort();
      uploadAbortRef.current = null;
    },
    [],
  );

  const handleUpload = () => {
    if (!diagnosticsAction || uploadStatus.kind === 'uploading') return;
    uploadAbortRef.current?.abort();
    const controller = new AbortController();
    uploadAbortRef.current = controller;
    setUploadStatus({ kind: 'uploading' });
    void diagnosticsAction
      .onUpload(controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        if (result.status === 'uploaded') {
          setUploadStatus({ kind: 'uploaded', reportId: result.reportId });
        } else if (result.status === 'submission_unknown') {
          setUploadStatus({ kind: 'unknown' });
        } else {
          setUploadStatus({ kind: 'failed' });
        }
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setUploadStatus({ kind: 'failed' });
      })
      .finally(() => {
        if (uploadAbortRef.current === controller) uploadAbortRef.current = null;
      });
  };

  return (
    <StateRegion
      accessibilityLiveRegion="polite"
      placement="centeredScreen"
      spacing="wide"
      onLayout={onLayout}
    >
      <ContentStack gap="compact">
        <ContentState.Error
          description={description}
          primaryAction={{ children: retryLabel, onPress: onRetry }}
          secondaryAction={
            secondaryAction && { children: secondaryAction.label, onPress: secondaryAction.onPress }
          }
          prominence="prominent"
          title={title}
        />
        {diagnosticsAction ? (
          uploadStatus.kind === 'uploaded' ? (
            <Typography.Caption align="center">
              {diagnosticsAction.uploadedLabel(uploadStatus.reportId)}
            </Typography.Caption>
          ) : (
            <>
              <Button
                disabled={uploadStatus.kind === 'uploading'}
                onPress={handleUpload}
                shape="pill"
                size="sm"
                variant="ghost"
              >
                {uploadStatus.kind === 'uploading'
                  ? diagnosticsAction.uploadingLabel
                  : diagnosticsAction.actionLabel}
              </Button>
              {uploadStatus.kind === 'failed' || uploadStatus.kind === 'unknown' ? (
                <Typography.Caption align="center">
                  {uploadStatus.kind === 'unknown'
                    ? (diagnosticsAction.unknownLabel ?? diagnosticsAction.failedLabel)
                    : diagnosticsAction.failedLabel}
                </Typography.Caption>
              ) : null}
            </>
          )
        ) : null}
      </ContentStack>
    </StateRegion>
  );
}
