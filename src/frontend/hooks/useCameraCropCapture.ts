import { File } from 'expo-file-system';
import { type RefObject, useCallback, useEffect, useRef, useState } from 'react';

import { loggerService } from '@/shared/core/logger/LoggerService';

import { useCommittedCallback } from './useCommittedCallback';

const logger = loggerService.withContext('useCameraCropCapture');

function discardTemporaryCameraShot(uri: string) {
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch (error) {
    logger.warn('Failed to discard temporary camera photo', error as Error);
  }
}

function discardUnsubmittedShot<TShot extends { uri: string }>(shotRef: RefObject<TShot | null>) {
  const staleShot = shotRef.current;
  if (!staleShot) return;
  shotRef.current = null;
  discardTemporaryCameraShot(staleShot.uri);
}

/**
 * Owns camera photo capture -> crop confirmation -> retake/discard lifecycle,
 * cleaning up unsubmitted temporary photos across dismissal, blur, and unmount.
 */
export function useCameraCropCapture<TShot extends { uri: string }, TEdit>({
  canCrop,
  capture,
  dismissToken,
  focused,
  onCaptureError,
  onSubmit,
}: {
  canCrop: boolean;
  capture: () => Promise<TShot | null>;
  dismissToken?: string;
  focused: boolean;
  onCaptureError: (error: unknown) => void;
  onSubmit: (shot: TShot, edit: TEdit) => void;
}) {
  const [shot, setShot] = useState<TShot | null>(null);
  const [cropOpen, setCropOpen] = useState(false);
  const [shownDismissToken, setShownDismissToken] = useState(dismissToken);
  if (!canCrop && (shot !== null || cropOpen)) {
    setShot(null);
    setCropOpen(false);
  }
  if (dismissToken !== shownDismissToken) {
    setShownDismissToken(dismissToken);
    if (dismissToken) {
      setShot(null);
      setCropOpen(false);
    }
  }

  const retakeAfterClose = useRef(false);
  const mountedRef = useRef(true);
  const canCropRef = useRef(canCrop);
  const focusedRef = useRef(focused);
  const prevDismissTokenRef = useRef(dismissToken);
  const captureNonceRef = useRef(0);
  const unsubmittedShotRef = useRef<TShot | null>(null);

  const captureLatest = useCommittedCallback(capture);
  const onCaptureErrorLatest = useCommittedCallback(onCaptureError);
  const onSubmitLatest = useCommittedCallback(onSubmit);

  useEffect(() => {
    canCropRef.current = canCrop;
    focusedRef.current = focused;
  }, [canCrop, focused]);

  useEffect(() => {
    const isDismissChange = prevDismissTokenRef.current !== dismissToken;
    prevDismissTokenRef.current = dismissToken;
    if (!canCrop || (isDismissChange && Boolean(dismissToken))) {
      captureNonceRef.current += 1;
      retakeAfterClose.current = false;
      discardUnsubmittedShot(unsubmittedShotRef);
    }
  }, [canCrop, dismissToken]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      captureNonceRef.current += 1;
      retakeAfterClose.current = false;
      discardUnsubmittedShot(unsubmittedShotRef);
    };
  }, []);

  const startCapture = useCallback(async () => {
    if (!mountedRef.current || !canCropRef.current || !focusedRef.current) return;
    const captureNonce = ++captureNonceRef.current;
    const nextShot = await captureLatest();
    if (!nextShot) return;
    if (
      !mountedRef.current ||
      !canCropRef.current ||
      !focusedRef.current ||
      captureNonceRef.current !== captureNonce
    ) {
      discardTemporaryCameraShot(nextShot.uri);
      return;
    }
    const previousShot = unsubmittedShotRef.current;
    if (previousShot && previousShot.uri !== nextShot.uri) {
      discardTemporaryCameraShot(previousShot.uri);
    }
    unsubmittedShotRef.current = nextShot;
    setShot(nextShot);
    setCropOpen(true);
  }, [captureLatest]);

  const cancel = useCallback(() => {
    if (!cropOpen) return;
    retakeAfterClose.current = true;
    setCropOpen(false);
  }, [cropOpen]);

  const fail = useCallback(() => {
    retakeAfterClose.current = false;
    setCropOpen(false);
  }, []);

  const submit = useCallback(
    (edit: TEdit) => {
      if (!cropOpen || !shot || !canCropRef.current || !focusedRef.current) return;
      if (unsubmittedShotRef.current === shot) {
        unsubmittedShotRef.current = null;
      }
      setCropOpen(false);
      onSubmitLatest(shot, edit);
    },
    [cropOpen, onSubmitLatest, shot],
  );

  const onClosed = useCallback(() => {
    discardUnsubmittedShot(unsubmittedShotRef);
    setCropOpen(false);
    setShot(null);
    if (retakeAfterClose.current) {
      retakeAfterClose.current = false;
      if (mountedRef.current && canCropRef.current && focusedRef.current) {
        void startCapture().catch(onCaptureErrorLatest);
      }
    }
  }, [onCaptureErrorLatest, startCapture]);

  return {
    cancel,
    fail,
    onClosed,
    open: cropOpen && focused && canCrop,
    shot,
    startCapture,
    submit,
  };
}
