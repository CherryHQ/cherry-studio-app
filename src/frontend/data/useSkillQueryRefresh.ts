import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef } from 'react';

import { getAppState, observeAppLifecycle } from '@/frontend/utils/appLifecycle';
import type { SkillsModule } from '@/shared/contracts/skills';
import type { ApiClient } from '@/shared/data/api/types';

import { isSkillQuery } from './queryKeys/skills';

export const SKILL_BACKGROUND_REFRESH_MS = 30_000;

export async function refreshSkillQueries(queryClient: QueryClient) {
  const filters = {
    predicate: ({ queryKey }: { queryKey: readonly unknown[] }) => isSkillQuery(queryKey),
  };
  // Invalidation alone reuses an in-flight first read, which may predate the commit.
  await queryClient.cancelQueries(filters);
  await queryClient.invalidateQueries(filters);
}

/** Data changes can arrive before the post-ready installation and foreground listeners start. */
export function useSkillQueryRefresh(
  dataApi: ApiClient,
  skills?: Pick<SkillsModule, 'subscribeChanges'>,
) {
  const queryClient = useQueryClient();
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const clearPending = useCallback(() => {
    if (timer.current !== undefined) clearTimeout(timer.current);
    timer.current = undefined;
  }, []);
  useEffect(() => clearPending, [clearPending, dataApi, queryClient]);

  const refresh = useCallback(() => {
    clearPending();
    void refreshSkillQueries(queryClient);
  }, [clearPending, queryClient]);

  useEffect(() => {
    if (!skills) return;
    let backgroundedAt: number | null = getAppState() === 'active' ? null : Date.now();
    const unsubscribe = skills.subscribeChanges(refresh);
    const subscription = observeAppLifecycle({
      onChange: (state) => {
        if (state !== 'active') {
          backgroundedAt ??= Date.now();
          return;
        }
        const elapsed = backgroundedAt === null ? 0 : Date.now() - backgroundedAt;
        backgroundedAt = null;
        if (elapsed >= SKILL_BACKGROUND_REFRESH_MS) refresh();
      },
    });
    return () => {
      unsubscribe();
      subscription.remove();
    };
  }, [refresh, skills]);

  return useCallback(() => {
    timer.current ??= setTimeout(refresh, 300);
  }, [refresh]);
}
