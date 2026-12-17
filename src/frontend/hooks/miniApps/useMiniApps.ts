import type { MiniAppActor, MiniAppMutationOp, MiniAppQueryRequest } from '@cherrystudio/mini-apps';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo } from 'react';

import { queryKeys, useBackendModule } from '@/frontend/data';
import type {
  SaveMiniAppFromFileInput,
  SaveMiniAppHtmlInput,
  UpdateMiniAppMetadataInput,
} from '@/shared/contracts/miniApps';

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

  const invalidateAll = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.miniApps.all });
  }, [queryClient]);

  const saveFromFile = useCallback(
    async (input: SaveMiniAppFromFileInput) => {
      const saved = await miniApps.saveFromFile(input);
      await invalidateAll();
      return saved;
    },
    [invalidateAll, miniApps],
  );

  const saveHtml = useCallback(
    async (input: SaveMiniAppHtmlInput) => {
      const saved = await miniApps.saveHtml(input);
      await invalidateAll();
      return saved;
    },
    [invalidateAll, miniApps],
  );

  const updateMetadata = useCallback(
    async (appId: string, patch: UpdateMiniAppMetadataInput) => {
      const updated = await miniApps.updateMetadata(appId, patch);
      await invalidateAll();
      return updated;
    },
    [invalidateAll, miniApps],
  );

  const setPinned = useCallback(
    async (appId: string, pinned: boolean) => {
      const updated = await miniApps.setPinned(appId, pinned);
      await invalidateAll();
      return updated;
    },
    [invalidateAll, miniApps],
  );

  const restoreVersion = useCallback(
    async (appId: string, version: number) => {
      const restored = await miniApps.restoreVersion(appId, version);
      await invalidateAll();
      return restored;
    },
    [invalidateAll, miniApps],
  );

  const remove = useCallback(
    async (appId: string) => {
      const removed = await miniApps.delete(appId);
      await invalidateAll();
      return removed;
    },
    [invalidateAll, miniApps],
  );

  const queryData = useCallback(
    (appId: string, request: MiniAppQueryRequest) => miniApps.queryData(appId, request),
    [miniApps],
  );

  const mutateData = useCallback(
    async (
      appId: string,
      op: MiniAppMutationOp,
      meta: { actor: MiniAppActor; summary?: string },
    ) => {
      const result = await miniApps.mutateData(appId, op, meta);
      await invalidateAll();
      return result;
    },
    [invalidateAll, miniApps],
  );

  const undoMutation = useCallback(
    async (appId: string, mutationId?: string, actor: MiniAppActor = 'user') => {
      const result = await miniApps.undoMutation(appId, mutationId, actor);
      await invalidateAll();
      return result;
    },
    [invalidateAll, miniApps],
  );

  const exportArchive = useCallback(
    (appId: string, options?: { includeData?: boolean }) => miniApps.exportArchive(appId, options),
    [miniApps],
  );

  const importArchive = useCallback(
    async (rawJson: string) => {
      const imported = await miniApps.importArchive(rawJson);
      await invalidateAll();
      return imported;
    },
    [invalidateAll, miniApps],
  );

  return useMemo(
    () => ({
      delete: remove,
      exportArchive,
      importArchive,
      mutateData,
      queryData,
      restoreVersion,
      saveFromFile,
      saveHtml,
      setPinned,
      undoMutation,
      updateMetadata,
    }),
    [
      exportArchive,
      importArchive,
      mutateData,
      queryData,
      remove,
      restoreVersion,
      saveFromFile,
      saveHtml,
      setPinned,
      undoMutation,
      updateMetadata,
    ],
  );
}
