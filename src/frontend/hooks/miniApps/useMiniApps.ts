import { useQuery as useTanStackQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';

import { queryKeys, useBackendModule } from '@/frontend/data';

export function useMarkMiniAppOpened(appId: string | undefined): void {
  const miniApps = useBackendModule('miniApps');
  const markedIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!appId || markedIdRef.current === appId) return;
    markedIdRef.current = appId;
    void miniApps.markOpened(appId);
  }, [appId, miniApps]);
}

export function useMiniAppsSubscription(): void {
  const miniApps = useBackendModule('miniApps');
  const queryClient = useQueryClient();

  useEffect(() => {
    return miniApps.subscribe(() => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.miniApps.all });
    });
  }, [miniApps, queryClient]);
}

export function useMiniAppsList() {
  const miniApps = useBackendModule('miniApps');
  useMiniAppsSubscription();

  return useTanStackQuery({
    queryKey: queryKeys.miniApps.list(),
    queryFn: () => miniApps.list(),
    networkMode: 'always',
  });
}

export function useMiniApp(appId: string | undefined) {
  const miniApps = useBackendModule('miniApps');
  useMiniAppsSubscription();

  return useTanStackQuery({
    queryKey: queryKeys.miniApps.detail(appId ?? ''),
    queryFn: () => miniApps.get(appId!),
    enabled: Boolean(appId),
    networkMode: 'always',
  });
}

export function useMiniAppUsage(appId: string | undefined, enabled = true) {
  const miniApps = useBackendModule('miniApps');

  return useTanStackQuery({
    queryKey: queryKeys.miniApps.usage(appId ?? ''),
    queryFn: () => miniApps.getUsage(appId!),
    enabled: Boolean(appId) && enabled,
    networkMode: 'always',
  });
}
