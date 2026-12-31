import { useQueries, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';

import {
  readVideoTask,
  VIDEO_JOB_TYPE,
  type VideoIntent,
  type VideoTask,
} from '@/shared/contracts/videos';
import { isTerminalStatus, type JobSnapshot } from '@/shared/data/api/schemas/jobs';
import type { Creation } from '@/shared/data/types/creation';

import { useBackendModule } from '../BackendProvider';
import { useApiClient } from '../DataApiProvider';
import { useQuery } from '../hooks/useDataApi';
import { queryKeys } from '../queryKeys';

export function indexVideoTasks(rows: readonly JobSnapshot[]) {
  const tasks = new Map<string, VideoTask>();
  for (const row of rows) {
    const task = readVideoTask(row);
    if (!task) continue;
    const existing = tasks.get(task.intentId);
    if (
      !existing ||
      (task.active && !existing.active) ||
      (task.active === existing.active &&
        (row.createdAt > existing.job.createdAt ||
          (row.createdAt === existing.job.createdAt && row.id > existing.job.id)))
    )
      tasks.set(task.intentId, task);
  }
  return tasks;
}

/** Job history is retention-limited. A board can outlive it, so its receipts have independent reads. */
export function useVideoTasks() {
  const videos = useBackendModule('videos');
  const client = useQueryClient();
  const query = useQuery('/jobs', {
    query: { type: VIDEO_JOB_TYPE },
    staleTime: 0,
    refetchInterval: (rows) => (rows?.some((job) => !isTerminalStatus(job.status)) ? 1500 : false),
  });
  const tasks = useMemo(() => indexVideoTasks(query.data ?? []), [query.data]);
  const wake = useCallback(() => {
    void client.invalidateQueries({ queryKey: queryKeys.jobs.all() });
  }, [client]);
  const start = useCallback(
    async (input: VideoIntent, token: string) => {
      const result = await videos.start(input, token);
      wake();
      return result;
    },
    [videos, wake],
  );
  const resume = useCallback(
    async (id: string) => {
      const result = await videos.resume(id);
      wake();
      return result;
    },
    [videos, wake],
  );
  const cancel = useCallback(
    async (id: string) => {
      await videos.cancel(id);
      wake();
    },
    [videos, wake],
  );
  return {
    tasks,
    start,
    resume,
    cancel,
    isLoading: query.isLoading,
    error: query.error,
    refresh: query.refetch,
  };
}

export function useBoardReceipts(ids: readonly string[]) {
  const api = useApiClient();
  const distinct = [...new Set(ids)];
  const results = useQueries({
    queries: distinct.map((id) => ({
      queryKey: queryKeys.creations.detail(id),
      queryFn: ({ signal }) => api.get(`/creations/${id}`, { signal }),
      refetchOnMount: 'always' as const,
    })),
  });
  const receipts = new Map<string, Creation>();
  for (const { data } of results) if (data) receipts.set(data.id, data);
  return {
    receipts,
    refresh: (id: string) => results[distinct.indexOf(id)]?.refetch(),
    isLoading: results.some((result) => result.isLoading),
    error: results.find((result) => result.error)?.error,
  };
}
