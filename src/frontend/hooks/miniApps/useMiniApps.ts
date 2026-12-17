import { useQuery } from '@tanstack/react-query';

import { queryKeys, useBackendModule } from '@/frontend/data';
import { MINI_APP_MAX_MUTATION_LOG } from '@/shared/miniApps';

export function useMiniAppsList(options?: { pinnedOnly?: boolean; search?: string }) {
  const miniApps = useBackendModule('miniApps');

  return useQuery({
    queryKey: queryKeys.miniApps.list(options),
    queryFn: () => miniApps.list(options),
    networkMode: 'always',
  });
}

export function usePinnedMiniApps() {
  return useMiniAppsList({ pinnedOnly: true });
}

export function useMiniAppDetail(appId: string | undefined) {
  const miniApps = useBackendModule('miniApps');

  return useQuery({
    queryKey: queryKeys.miniApps.detail(appId ?? ''),
    queryFn: () => (appId ? miniApps.get(appId) : Promise.resolve(null)),
    enabled: Boolean(appId),
    networkMode: 'always',
  });
}

export function useMiniAppBySourceFile(fileEntryId: string | undefined, enabled = true) {
  const miniApps = useBackendModule('miniApps');

  return useQuery({
    queryKey: queryKeys.miniApps.bySourceFile(fileEntryId ?? ''),
    queryFn: () => (fileEntryId ? miniApps.findBySourceFile(fileEntryId) : Promise.resolve(null)),
    enabled: enabled && Boolean(fileEntryId),
    networkMode: 'always',
  });
}

export function useMiniAppMutationsLog(appId: string | undefined, enabled = true) {
  const miniApps = useBackendModule('miniApps');

  return useQuery({
    queryKey: queryKeys.miniApps.mutations(appId ?? ''),
    queryFn: () =>
      appId ? miniApps.listMutations(appId, MINI_APP_MAX_MUTATION_LOG) : Promise.resolve([]),
    enabled: enabled && Boolean(appId),
    networkMode: 'always',
    retry: false,
  });
}

export function useMiniAppActions() {
  return useBackendModule('miniApps');
}
