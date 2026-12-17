import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo } from 'react';

import { useBackendModule } from '@/frontend/data';
import {
  selectPendingDecisionQueue,
  type SwarmMember,
  type SwarmPendingDecision,
  type SwarmRun,
} from '@/shared/swarm';

const EMPTY_SWARMS: readonly SwarmRun[] = [];

export type SwarmSessionDecisionMatch = {
  readonly swarm: SwarmRun;
  readonly member: SwarmMember;
  readonly decision?: SwarmPendingDecision;
  readonly queueCount: number;
};

/**
 * Selects the single most prominent swarm to surface in the inline capsule:
 * prefers an active/blocked run over completed/stopped history, breaking ties by latest update.
 */
export function selectPrimarySwarm(runs: readonly SwarmRun[]): SwarmRun | undefined {
  if (runs.length === 0) return undefined;
  let best: SwarmRun | undefined;
  for (const run of runs) {
    if (!best) {
      best = run;
      continue;
    }
    const runLive = run.status === 'active';
    const bestLive = best.status === 'active';
    if (runLive !== bestLive) {
      if (runLive) best = run;
      continue;
    }
    if (run.updatedAt > best.updatedAt) {
      best = run;
    }
  }
  return best;
}

/**
 * Matches a waiting child subagent session ID back to the Swarm member (and pending decision, if any)
 * so the centralized `Waiting for you` dock can attribute approvals/questions to `@<member>`.
 */
export function findSwarmDecisionForSession(
  runs: readonly SwarmRun[],
  workerSessionId?: string,
  requestId?: string,
): SwarmSessionDecisionMatch | undefined {
  if (!workerSessionId) return undefined;
  for (const run of runs) {
    const queue = selectPendingDecisionQueue(run);
    const matchedDecision = queue.find(
      (decision) =>
        decision.sessionId === workerSessionId && (!requestId || decision.requestId === requestId),
    );
    const matchedMember =
      (matchedDecision
        ? run.members.find((member) => member.name === matchedDecision.memberName)
        : undefined) ?? run.members.find((member) => member.subagentSessionId === workerSessionId);
    if (matchedMember) {
      return {
        swarm: run,
        member: matchedMember,
        ...(matchedDecision ? { decision: matchedDecision } : {}),
        queueCount: Math.max(queue.length, 1),
      };
    }
  }
  return undefined;
}

export function useSessionSwarms(sessionId?: string) {
  const swarmService = useBackendModule('swarm');
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: ['agent-swarms', sessionId],
    enabled: Boolean(sessionId),
    networkMode: 'always',
    gcTime: 0,
    queryFn: ({ signal }) =>
      swarmService.listBySession(sessionId!).then((runs) => {
        signal.throwIfAborted();
        return runs;
      }),
  });

  useEffect(() => {
    if (!sessionId) return;
    return swarmService.subscribe(sessionId, () => {
      void queryClient.invalidateQueries({ queryKey: ['agent-swarms', sessionId] });
    });
  }, [queryClient, sessionId, swarmService]);

  const swarms = query.data ?? EMPTY_SWARMS;
  const primarySwarm = useMemo(() => selectPrimarySwarm(swarms), [swarms]);

  const invalidate = useCallback(() => {
    if (!sessionId) return;
    void queryClient.invalidateQueries({ queryKey: ['agent-swarms', sessionId] });
  }, [queryClient, sessionId]);

  const stopSwarm = useCallback(
    async (swarmId: string, reason?: string) => {
      if (!sessionId) return null;
      const result = await swarmService.stopSwarm(swarmId, { role: 'user', sessionId }, reason);
      invalidate();
      return result;
    },
    [invalidate, sessionId, swarmService],
  );

  const stopMember = useCallback(
    async (swarmId: string, memberName: string, reason?: string) => {
      if (!sessionId) return null;
      const result = await swarmService.stopMember(
        swarmId,
        memberName,
        { role: 'user', sessionId },
        reason,
      );
      invalidate();
      return result;
    },
    [invalidate, sessionId, swarmService],
  );

  const postUserMessage = useCallback(
    async (swarmId: string, text: string) => {
      if (!sessionId) return null;
      const result = await swarmService.postUserMessage({ sessionId, swarmId, text });
      invalidate();
      return result;
    },
    [invalidate, sessionId, swarmService],
  );

  return {
    swarms,
    primarySwarm,
    isLoading: query.isLoading,
    stopSwarm,
    stopMember,
    postUserMessage,
  };
}
