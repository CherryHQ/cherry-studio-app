import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { AppState } from 'react-native';

import { useBackendModule } from './BackendProvider';
import { useApiClient } from './DataApiProvider';
import { isSkillQuery } from './queryKeys/skills';

export const SKILL_BACKGROUND_REFRESH_MS = 30_000;

/** Keep installation and environment projections current across mounted screens. */
export function SkillQueryBridge() {
  const skills = useBackendModule('skills');
  const dataApi = useApiClient();
  const queryClient = useQueryClient();
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let backgroundedAt: number | null = AppState.currentState === 'active' ? null : Date.now();
    const filters = {
      predicate: ({ queryKey }: { queryKey: readonly unknown[] }) => isSkillQuery(queryKey),
    };
    const refresh = async () => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      // Invalidation alone reuses an in-flight first read, which may predate the commit.
      await queryClient.cancelQueries(filters);
      await queryClient.invalidateQueries(filters);
    };
    const unsubscribe = skills.subscribeChanges(() => void refresh());
    const unsubscribeData = dataApi.subscribeChanges?.((paths) => {
      if (paths.some((path) => /^\/(skills|agents|plugins|mcp-servers)(\/|$)/.test(path))) {
        timer ??= setTimeout(() => {
          timer = undefined;
          void refresh();
        }, 300);
      }
    });
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        backgroundedAt ??= Date.now();
        return;
      }
      const elapsed = backgroundedAt === null ? 0 : Date.now() - backgroundedAt;
      backgroundedAt = null;
      if (elapsed >= SKILL_BACKGROUND_REFRESH_MS) void refresh();
    });
    return () => {
      unsubscribe();
      unsubscribeData?.();
      subscription.remove();
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [dataApi, queryClient, skills]);
  return null;
}
