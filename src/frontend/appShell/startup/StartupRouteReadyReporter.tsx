import { useSegments } from 'expo-router';
import { type PropsWithChildren, useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { FirstUseAdmissionProvider, useFirstUseAdmission } from '@/frontend/appShell/navigation';

import { useReportStartupContentReady } from './StartupReadinessContext';

export function StartupRouteReadyReporter({ children }: PropsWithChildren) {
  const [route, setRoute] = useState<string>();
  const [hasLayout, setHasLayout] = useState(false);
  const [settled, setSettled] = useState(false);
  const reportContentReady = useReportStartupContentReady();
  const handleLayout = useCallback(() => setHasLayout(true), []);
  const handleReady = useCallback(() => {
    reportContentReady();
    setSettled(true);
  }, [reportContentReady]);

  return (
    // Startup may settle on a deep link outside the drawer. Keep eligibility available for
    // when that route later opens the drawer, even after the startup route observer unmounts.
    <FirstUseAdmissionProvider observe={settled || route === '(drawer)'}>
      {settled ? null : (
        <>
          <StartupSegmentObserver onRouteChange={setRoute} />
          <RouteReadiness hasLayout={hasLayout} onReady={handleReady} route={route} />
        </>
      )}
      <View collapsable={false} style={styles.root} onLayout={settled ? undefined : handleLayout}>
        {children}
      </View>
    </FirstUseAdmissionProvider>
  );
}

function StartupSegmentObserver({ onRouteChange }: { onRouteChange: (route?: string) => void }) {
  const segments = useSegments();
  const route = segments[0];
  useLayoutEffect(() => onRouteChange(route), [onRouteChange, route]);
  return null;
}

function RouteReadiness({
  hasLayout,
  onReady,
  route,
}: {
  hasLayout: boolean;
  onReady: () => void;
  route?: string;
}) {
  const admission = useFirstUseAdmission();
  // Keep the UU callback placeholder covered until the validated target replaces it.
  // The drawer is ready only when admission keeps it as the visible destination.
  const shouldReportRouteReady = Boolean(
    route && route !== 'uu-remote' && (route !== '(drawer)' || admission === 'admitted'),
  );

  useEffect(() => {
    if (!hasLayout || !shouldReportRouteReady) return;
    const frame = requestAnimationFrame(onReady);
    return () => cancelAnimationFrame(frame);
  }, [hasLayout, onReady, shouldReportRouteReady]);

  return null;
}

const styles = StyleSheet.create({
  root: { flex: 1 },
});
