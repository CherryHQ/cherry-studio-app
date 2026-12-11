import { useCallback, useEffect, useRef } from 'react';

import { useReportStartupContentReady } from './StartupReadinessContext';

export function useStartupReadyAfterFrames() {
  const reportContentReady = useReportStartupContentReady();
  const pendingFrameRef = useRef<number | undefined>(undefined);
  const hasScheduledRef = useRef(false);

  useEffect(() => {
    return () => {
      if (pendingFrameRef.current !== undefined) {
        cancelAnimationFrame(pendingFrameRef.current);
        pendingFrameRef.current = undefined;
      }
    };
  }, []);

  return useCallback(() => {
    if (hasScheduledRef.current) {
      return;
    }

    hasScheduledRef.current = true;
    pendingFrameRef.current = requestAnimationFrame(() => {
      pendingFrameRef.current = undefined;
      reportContentReady();
    });
  }, [reportContentReady]);
}
