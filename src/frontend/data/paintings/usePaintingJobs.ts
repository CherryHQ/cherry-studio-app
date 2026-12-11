import type { ParamValues } from '@cherrystudio/provider-registry';
import { focusManager, matchQuery, type QueryClient, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';

import { AiFailureSnapshotSchema } from '@/shared/contracts/aiFailure';
import type { JobSnapshot } from '@/shared/data/api/schemas/jobs';

import { useQuery } from '../hooks/useDataApi';
import { queryKeys } from '../queryKeys';

export const PAINTING_GENERATE_JOB_TYPE = 'painting.generate';

const ACTIVE_JOB_STATUSES = 'pending,running,delayed';
const INTERRUPTED_JOB_STATUSES = 'failed,cancelled';
const JOB_POLL_INTERVAL_MS = 1000;
/**
 * Only the newest job per painting is ever read, so this bounds the fan-in
 * rather than the coverage — a painting whose last failure fell off the end has
 * long since been buried under a hundred newer generations.
 */
const INTERRUPTED_JOB_LIMIT = 100;

const activeJobsQuery = { status: ACTIVE_JOB_STATUSES, type: PAINTING_GENERATE_JOB_TYPE };
const interruptedJobsQuery = {
  limit: INTERRUPTED_JOB_LIMIT,
  status: INTERRUPTED_JOB_STATUSES,
  type: PAINTING_GENERATE_JOB_TYPE,
};
const activeJobsFilter = { queryKey: ['/jobs', activeJobsQuery], exact: true } as const;

type JobPollingCoordinator = { subscribers: number; stop: () => void };
const jobPollingByClient = new WeakMap<QueryClient, JobPollingCoordinator>();

function startJobPolling(queryClient: QueryClient): JobPollingCoordinator {
  let previousActiveIds = new Set<string>();
  let timer: ReturnType<typeof setInterval> | undefined;
  const stopTimer = () => {
    if (timer === undefined) return;
    clearInterval(timer);
    timer = undefined;
  };
  const update = (jobs: readonly JobSnapshot[]) => {
    const currentIds = new Set(jobs.map((job) => job.id));
    const started = [...currentIds].some((id) => !previousActiveIds.has(id));
    const settled = [...previousActiveIds].some((id) => !currentIds.has(id));
    previousActiveIds = currentIds;

    if (currentIds.size > 0) {
      timer ??= setInterval(() => {
        if (!focusManager.isFocused()) return;
        void queryClient.refetchQueries(
          { ...activeJobsFilter, type: 'active' },
          { cancelRefetch: false },
        );
      }, JOB_POLL_INTERVAL_MS);
    } else {
      stopTimer();
    }

    // New receipts and terminal outputs both change what the board renders.
    if (started || settled) {
      void queryClient.invalidateQueries({
        predicate: (query) => queryKeys.paintings.isBoardQuery(query.queryKey),
      });
    }
    if (settled) {
      void queryClient.invalidateQueries({
        queryKey: ['/jobs', interruptedJobsQuery],
        exact: true,
      });
    }
  };

  const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
    if (
      event.type === 'updated' &&
      event.action.type === 'success' &&
      matchQuery(activeJobsFilter, event.query)
    ) {
      update(event.query.state.data as JobSnapshot[]);
    }
  });
  const cachedJobs = queryClient.getQueryData<JobSnapshot[]>(activeJobsFilter.queryKey);
  if (cachedJobs) update(cachedJobs);
  return {
    subscribers: 0,
    stop() {
      stopTimer();
      unsubscribe();
    },
  };
}

function subscribeToJobPolling(queryClient: QueryClient) {
  const coordinator = jobPollingByClient.get(queryClient) ?? startJobPolling(queryClient);
  jobPollingByClient.set(queryClient, coordinator);
  coordinator.subscribers += 1;

  return () => {
    coordinator.subscribers -= 1;
    if (coordinator.subscribers > 0) return;
    coordinator.stop();
    jobPollingByClient.delete(queryClient);
  };
}

export type PaintingJobs = {
  /** Newest still-running job per painting; a painting listed here is generating. */
  activeByPaintingId: ReadonlyMap<string, JobSnapshot>;
  isLoading: boolean;
  /**
   * Newest non-completed job per painting, used for the interruption copy and
   * for restoring the params a retry should start from. A painting missing from
   * both maps was interrupted so long ago that job GC already collected it.
   */
  interruptedByPaintingId: ReadonlyMap<string, JobSnapshot>;
};

export type PaintingJobInterruptionReason = 'failed' | 'interrupted';

/**
 * The gallery's live view of `painting.generate`. An output-less painting is
 * "generating" when it appears in {@link PaintingJobs.activeByPaintingId} and
 * "interrupted" otherwise — deriving the interrupted state from the absence of
 * an active job (rather than from a terminal row) keeps it correct even after
 * job GC drops the row that explains why.
 *
 * Polling only runs while something is actually in flight; the list is woken
 * back up by {@link queryKeys.jobs} invalidation when a generation is enqueued.
 */
export function usePaintingJobs(): PaintingJobs {
  const queryClient = useQueryClient();
  const activeQuery = useQuery('/jobs', {
    query: activeJobsQuery,
    staleTime: JOB_POLL_INTERVAL_MS,
  });
  const interruptedQuery = useQuery('/jobs', {
    query: interruptedJobsQuery,
    staleTime: JOB_POLL_INTERVAL_MS,
  });
  useEffect(() => subscribeToJobPolling(queryClient), [queryClient]);

  const activeJobs = activeQuery.data;
  const activeByPaintingId = useMemo(() => indexByPaintingId(activeJobs), [activeJobs]);
  const interruptedByPaintingId = useMemo(
    () => indexByPaintingId(interruptedQuery.data),
    [interruptedQuery.data],
  );
  const isLoading = activeQuery.isLoading || interruptedQuery.isLoading;
  return useMemo(
    () => ({ activeByPaintingId, isLoading, interruptedByPaintingId }),
    [activeByPaintingId, isLoading, interruptedByPaintingId],
  );
}

/**
 * Maps persisted job state to a closed set of presentation reasons. Diagnostic
 * messages stay in the ledger and are never rendered inline.
 */
export function paintingJobInterruptionReason(
  job: JobSnapshot | undefined,
): PaintingJobInterruptionReason {
  return job?.status === 'failed' ? 'failed' : 'interrupted';
}

export function readPaintingJobFailure(job: JobSnapshot | undefined) {
  return AiFailureSnapshotSchema.safeParse(job?.error?.params?.failure).data;
}

export function paintingJobParamValues(job: JobSnapshot | undefined): ParamValues | undefined {
  const paramValues = (job?.input as { paramValues?: unknown } | null)?.paramValues;
  return paramValues && typeof paramValues === 'object' ? (paramValues as ParamValues) : undefined;
}

/** `list` orders by `createdAt` descending, so the first hit per painting is the newest. */
function indexByPaintingId(
  jobs: readonly JobSnapshot[] | undefined,
): ReadonlyMap<string, JobSnapshot> {
  const byPaintingId = new Map<string, JobSnapshot>();
  for (const job of jobs ?? []) {
    const paintingId = (job.input as { paintingId?: unknown } | null)?.paintingId;
    if (typeof paintingId === 'string' && !byPaintingId.has(paintingId)) {
      byPaintingId.set(paintingId, job);
    }
  }
  return byPaintingId;
}
