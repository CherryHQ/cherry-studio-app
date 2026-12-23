import { useEffect, useEffectEvent, useLayoutEffect, useRef } from 'react';

import { getAppState, observeAppLifecycle } from '@/frontend/utils/appLifecycle';

import { observeDiagnosticMotion } from '../../../../modules/diagnostics';
import {
  captureFeedbackScreenshot,
  removeFeedbackScreenshot,
  type FeedbackScreenshot,
} from './feedbackScreenshot';
import { createShakeDetector } from './shakeDetector';

export function useShakeFeedback({
  enabled,
  route,
  onCaptured,
  prepareForNavigation,
  canStart,
  captureScreenshot,
  onCaptureStarted,
}: {
  enabled: boolean;
  captureScreenshot: boolean;
  canStart: () => boolean;
  route: string;
  prepareForNavigation: (signal: AbortSignal) => Promise<boolean>;
  onCaptured: (screenshot: FeedbackScreenshot | undefined) => void;
  onCaptureStarted?: () => (() => void) | undefined;
}) {
  const canBegin = useEffectEvent(canStart);
  const captured = useEffectEvent(onCaptured);
  const prepare = useEffectEvent(prepareForNavigation);
  const captureStarted = useEffectEvent(() => onCaptureStarted?.());
  const shouldCaptureScreenshot = useEffectEvent(() => captureScreenshot);
  const isEnabled = useEffectEvent(() => enabled);
  const resetRoute = useRef<() => void>(undefined);
  useLayoutEffect(() => {
    resetRoute.current?.();
  }, [route]);

  useEffect(() => {
    if (!enabled) return;
    let disposed = false;
    let pending = false;
    let handoff: AbortController | undefined;
    let generation = 0;
    let subscription: ReturnType<typeof observeDiagnosticMotion>;
    let detect = createShakeDetector();

    resetRoute.current = () => {
      detect = createShakeDetector();
      if (!pending) return;
      generation++;
      pending = false;
      handoff?.abort();
      handoff = undefined;
    };

    async function capture() {
      if (pending || disposed || !isEnabled() || getAppState() !== 'active' || !canBegin()) return;
      pending = true;
      const started = generation;
      const controller = new AbortController();
      handoff = controller;
      const finishCapture = captureStarted();
      const isCurrent = () =>
        !disposed && generation === started && isEnabled() && getAppState() === 'active';
      let screenshot: FeedbackScreenshot | undefined;
      try {
        try {
          if (shouldCaptureScreenshot()) screenshot = await captureFeedbackScreenshot();
        } catch {
          // A failed capture still allows text feedback; the form explains the missing image.
        }
        if (!isCurrent()) {
          if (screenshot) removeFeedbackScreenshot(screenshot);
          if (handoff === controller) pending = false;
          return;
        }
        let ready = false;
        try {
          ready = await prepare(controller.signal);
        } catch {
          // Preserve the current surface if it cannot safely yield to navigation.
        }
        if (!ready || !isCurrent()) {
          if (screenshot) removeFeedbackScreenshot(screenshot);
          if (handoff === controller) pending = false;
          return;
        }
        // Keep admission closed until the route changes, even if navigation takes a frame.
        captured(screenshot);
      } finally {
        finishCapture?.();
      }
    }

    function updateSubscription() {
      generation++;
      handoff?.abort();
      subscription?.remove();
      subscription = undefined;
      detect = createShakeDetector();
      if (getAppState() === 'active') {
        subscription = observeDiagnosticMotion((sample) => {
          if (detect(sample)) void capture();
        });
      }
    }
    updateSubscription();
    const appState = observeAppLifecycle({ onChange: updateSubscription });
    return () => {
      disposed = true;
      resetRoute.current = undefined;
      handoff?.abort();
      subscription?.remove();
      appState.remove();
    };
  }, [enabled]);
}
