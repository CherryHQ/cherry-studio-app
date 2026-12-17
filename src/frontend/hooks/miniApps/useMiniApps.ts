import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';

import { queryKeys, useBackendModule } from '@/frontend/data';
import type {
  SaveMiniAppFromFileInput,
  SaveMiniAppHtmlInput,
  UpdateMiniAppMetadataInput,
} from '@/shared/contracts/miniApps';
import type { MiniAppActor, MiniAppMutationOp, MiniAppQueryRequest } from '@/shared/miniApps';

/** Keeps React Query caches fresh whenever SQLite Mini App metadata, versions, or data change. */
export function useMiniAppsSubscription() {
  const miniApps = useBackendModule('miniApps');
  const queryClient = useQueryClient();

  useEffect(() => {
    return miniApps.subscribe((event) => {
      if (event.kind === 'saved' || event.kind === 'deleted') {
        void queryClient.invalidateQueries({ queryKey: queryKeys.miniApps.all });
        return;
      }
      if (event.kind === 'metadata') {
        void queryClient.invalidateQueries({ queryKey: queryKeys.miniApps.lists() });
        void queryClient.invalidateQueries({ queryKey: queryKeys.miniApps.detail(event.appId) });
        return;
      }
      if (event.kind === 'version') {
        void queryClient.invalidateQueries({ queryKey: queryKeys.miniApps.lists() });
        void queryClient.invalidateQueries({ queryKey: queryKeys.miniApps.detail(event.appId) });
        void queryClient.invalidateQueries({ queryKey: queryKeys.miniApps.versions(event.appId) });
        return;
      }
      // Data mutations/undos only affect the target app's mutation log, avoiding unnecessary hub list refetches.
      void queryClient.invalidateQueries({ queryKey: queryKeys.miniApps.mutations(event.appId) });
    });
  }, [miniApps, queryClient]);
}

export function useMiniAppsList(options?: { pinnedOnly?: boolean; search?: string }) {
  const miniApps = useBackendModule('miniApps');
  useMiniAppsSubscription();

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
  useMiniAppsSubscription();

  return useQuery({
    queryKey: queryKeys.miniApps.detail(appId ?? ''),
    queryFn: () => (appId ? miniApps.get(appId) : Promise.resolve(null)),
    enabled: Boolean(appId),
    networkMode: 'always',
  });
}

export function useMiniAppBySourceFile(fileEntryId: string | undefined, enabled = true) {
  const miniApps = useBackendModule('miniApps');
  useMiniAppsSubscription();

  return useQuery({
    queryKey: queryKeys.miniApps.bySourceFile(fileEntryId ?? ''),
    queryFn: () => (fileEntryId ? miniApps.findBySourceFile(fileEntryId) : Promise.resolve(null)),
    enabled: enabled && Boolean(fileEntryId),
    networkMode: 'always',
  });
}

export function useMiniAppMutationsLog(appId: string | undefined, enabled = true) {
  const miniApps = useBackendModule('miniApps');
  useMiniAppsSubscription();

  return useQuery({
    queryKey: queryKeys.miniApps.mutations(appId ?? ''),
    queryFn: () => (appId ? miniApps.listMutations(appId, 50) : Promise.resolve([])),
    enabled: enabled && Boolean(appId),
    networkMode: 'always',
    retry: false,
  });
}

export function useMiniAppActions() {
  const miniApps = useBackendModule('miniApps');
  const queryClient = useQueryClient();

  return useMemo(() => {
    const withInvalidate = async <T>(run: () => Promise<T>): Promise<T> => {
      const result = await run();
      await queryClient.invalidateQueries({ queryKey: queryKeys.miniApps.all });
      return result;
    };

    return {
      delete: (appId: string) => withInvalidate(() => miniApps.delete(appId)),
      exportArchive: (appId: string, options?: { includeData?: boolean }) =>
        miniApps.exportArchive(appId, options),
      importArchive: (rawJson: string) => withInvalidate(() => miniApps.importArchive(rawJson)),
      mutateData: (
        appId: string,
        op: MiniAppMutationOp,
        meta: { actor: MiniAppActor; summary?: string },
      ) => withInvalidate(() => miniApps.mutateData(appId, op, meta)),
      queryData: (appId: string, request: MiniAppQueryRequest) =>
        miniApps.queryData(appId, request),
      restoreVersion: (appId: string, version: number) =>
        withInvalidate(() => miniApps.restoreVersion(appId, version)),
      saveFromFile: (input: SaveMiniAppFromFileInput) =>
        withInvalidate(() => miniApps.saveFromFile(input)),
      saveHtml: (input: SaveMiniAppHtmlInput) => withInvalidate(() => miniApps.saveHtml(input)),
      setPinned: (appId: string, pinned: boolean) =>
        withInvalidate(() => miniApps.setPinned(appId, pinned)),
      undoMutation: (appId: string, mutationId?: string, actor: MiniAppActor = 'user') =>
        withInvalidate(() => miniApps.undoMutation(appId, mutationId, actor)),
      updateMetadata: (appId: string, patch: UpdateMiniAppMetadataInput) =>
        withInvalidate(() => miniApps.updateMetadata(appId, patch)),
    };
  }, [miniApps, queryClient]);
}
