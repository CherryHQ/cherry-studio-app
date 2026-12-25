import { useQueryClient } from '@tanstack/react-query';
import { createContext, type PropsWithChildren, use, useEffect } from 'react';

import type { SkillsModule } from '@/shared/contracts/skills';
import { mcpServerPaths } from '@/shared/data/api/mcpServerPaths';
import type { ApiClient } from '@/shared/data/api/types';

import { refreshCatalogChanges } from '../providers/catalogChanges';
import { isSkillQuery } from '../queryKeys/skills';
import { useSkillQueryRefresh } from '../useSkillQueryRefresh';

const DataApiContext = createContext<ApiClient | null>(null);

type DataApiProviderProps = PropsWithChildren<{
  dataApi: ApiClient;
  skills?: Pick<SkillsModule, 'subscribeChanges'>;
}>;

export function DataApiProvider({ children, dataApi, skills }: DataApiProviderProps) {
  const queryClient = useQueryClient();
  const queueSkillRefresh = useSkillQueryRefresh(dataApi, skills);
  useEffect(() => {
    const paths = new Set<string>();
    const refreshedQueries = new Map<string, Set<string>>();
    // Record refreshes after the latest queued write, including events in the same clock tick.
    const unsubscribeCache = queryClient.getQueryCache().subscribe((event) => {
      if (!refreshedQueries.size || event.type !== 'updated') return;
      if (
        event.action.type === 'invalidate' ||
        (event.action.type === 'fetch' && !event.action.meta?.fetchMore) ||
        (event.action.type === 'success' && event.action.manual)
      ) {
        const {
          queryHash,
          queryKey: [resource],
        } = event.query;
        refreshedQueries.get(String(resource))?.add(queryHash);
      }
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = dataApi.subscribeChanges?.((changedPaths) => {
      // A collection-only model notification can come from a background projection.
      // Leave it in the client-scoped queue. Model writes identify their actual rows.
      const catalog =
        changedPaths.includes('/desktop-connections') ||
        changedPaths.includes('/providers') ||
        changedPaths.some((path) => path.startsWith('/models/'));
      const catalogPaths: string[] = [];
      for (const path of changedPaths) {
        if (
          catalog &&
          /^\/(?:(?:desktop-connections|models|providers)(?:\/.*)?|(?:agents|agent-sessions)(?:\/[^/]+)?)$/.test(
            path,
          )
        ) {
          catalogPaths.push(path);
          continue;
        }
        if (isSkillQuery([path])) {
          queueSkillRefresh();
          continue;
        }
        if (/^\/agents\/[^/]+\/tool-bindings$/.test(path)) {
          // Editors seed their local draft once. Never reopen from an invalidated snapshot.
          const filters = { queryKey: [path] };
          queryClient.removeQueries({ ...filters, type: 'inactive' });
          void queryClient.cancelQueries(filters);
          void queryClient.invalidateQueries(filters);
          continue;
        }
        paths.add(path);
        if (
          path === mcpServerPaths.list ||
          path.startsWith(`${mcpServerPaths.list}/`) ||
          /^\/agent-sessions\/[^/]+\/messages$/.test(path)
        )
          refreshedQueries.set(path, new Set());
      }
      if (catalogPaths.length) refreshCatalogChanges(queryClient, catalogPaths);
      if (!paths.size) return;
      // Coalesce a burst without postponing refresh indefinitely during long tool loops.
      timer ??= setTimeout(() => {
        const changed = new Set(paths);
        paths.clear();
        timer = undefined;
        const fileIds = new Set(
          [...changed].flatMap((path) =>
            path.startsWith('/files/entries/') ? [path.slice('/files/entries/'.length)] : [],
          ),
        );
        const alreadyRefreshed = new Map(refreshedQueries);
        refreshedQueries.clear();
        void queryClient.invalidateQueries({
          predicate: ({ queryKey: [resource, idOrKind], queryHash, meta }) => {
            const path = String(resource);
            const refreshed = alreadyRefreshed.get(path);
            if (refreshed) {
              // Skip only queries that already started an invalidation or non-pagination refetch
              // after the latest queued write notification.
              return !refreshed.has(queryHash);
            }
            return (
              changed.has(path) ||
              (fileIds.size > 0 &&
                ((Array.isArray(meta?.fileEntryIds) &&
                  meta.fileEntryIds.some((id) => fileIds.has(id))) ||
                  (resource === 'files' && fileIds.has(String(idOrKind)))))
            );
          },
        });
      }, 300);
    });
    return () => {
      unsubscribe?.();
      unsubscribeCache();
      if (timer) clearTimeout(timer);
    };
  }, [dataApi, queryClient, queueSkillRefresh]);
  return <DataApiContext value={dataApi}>{children}</DataApiContext>;
}

/**
 * Public through @/frontend/data for imperative resource work and custom Query lifetimes.
 * Prefer the endpoint hooks for ordinary reads and mutations. Direct callers own cancellation,
 * cache keys and refresh behavior; the client remains the typed in-process resource boundary.
 */
export function useApiClient(): ApiClient {
  const dataApi = use(DataApiContext);

  if (!dataApi) {
    throw new Error('Data API hooks must be used within DataApiProvider');
  }

  return dataApi;
}
