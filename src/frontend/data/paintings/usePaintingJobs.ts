import type { ParamValues } from '@cherrystudio/provider-registry';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef } from 'react';

import { queryKeys, useQuery } from '@/frontend/data';
import { type AiFailureReason, AiFailureSnapshotSchema } from '@/shared/contracts/aiFailure';
import type { JobSnapshot } from '@/shared/data/api/schemas/jobs';
import { classifyAiFailureReason } from '@/shared/utils/aiFailure';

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
    query: { status: ACTIVE_JOB_STATUSES, type: PAINTING_GENERATE_JOB_TYPE },
    refetchInterval: (jobs) => (jobs && jobs.length > 0 ? JOB_POLL_INTERVAL_MS : false),
    staleTime: 0,
  });
  const interruptedQuery = useQuery('/jobs', {
    query: {
      limit: INTERRUPTED_JOB_LIMIT,
      status: INTERRUPTED_JOB_STATUSES,
      type: PAINTING_GENERATE_JOB_TYPE,
    },
    staleTime: 0,
  });

  const activeJobs = activeQuery.data;
  const activeByPaintingId = useMemo(() => indexByPaintingId(activeJobs), [activeJobs]);
  const interruptedByPaintingId = useMemo(
    () => indexByPaintingId(interruptedQuery.data),
    [interruptedQuery.data],
  );

  // The active set changing is the only signal the gallery gets — nothing else
  // invalidates `/paintings` while the user sits on the list. Both edges matter:
  // a job entering means a receipt was just written that has to show up as
  // generating, and a job leaving means its images (or its failure) have landed.
  // Refetching once the active list is in hand also keeps the two in step, so a
  // fresh receipt is never read as interrupted for want of its job.
  const previousActiveIds = useRef<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (!activeJobs) {
      return;
    }
    const currentIds = new Set(activeJobs.map((job) => job.id));
    const previousIds = previousActiveIds.current;
    const settled = [...previousIds].some((id) => !currentIds.has(id));
    const started = [...currentIds].some((id) => !previousIds.has(id));
    previousActiveIds.current = currentIds;
    if (!settled && !started) {
      return;
    }
    void queryClient.invalidateQueries({
      predicate: (query) => queryKeys.paintings.isBoardQuery(query.queryKey),
    });
    if (settled) {
      // Only a terminal row explains an interruption, and the active poll never
      // carries one.
      void queryClient.invalidateQueries({ queryKey: queryKeys.jobs.all() });
    }
  }, [activeJobs, queryClient]);

  return {
    activeByPaintingId,
    isLoading: activeQuery.isLoading || interruptedQuery.isLoading,
    interruptedByPaintingId,
  };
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

/**
 * Classifies a failed painting job into a specific user-facing failure reason
 * so the overview canvas and focus card share the same non-generic status copy.
 */
export function paintingJobFailureReason(
  job: JobSnapshot | undefined,
): AiFailureReason | undefined {
  if (job?.status !== 'failed') return undefined;
  const parsed = AiFailureSnapshotSchema.safeParse(job.error?.params?.failure);
  if (parsed.success && parsed.data.reasonCode !== 'unknown') {
    return parsed.data.reasonCode;
  }
  const message = job.error?.message;
  if (!message) return undefined;
  const classified = classifyAiFailureReason({ message });
  return classified !== 'unknown' ? classified : undefined;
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
