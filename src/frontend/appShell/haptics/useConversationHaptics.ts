import { cancelHaptics, haptics } from '@cherrystudio/ui/haptics';
import { useIsFocused } from 'expo-router';
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import type { ConversationExecution, ConversationSnapshot } from '@/frontend/appShell/conversation';

type ExecutionState = ConversationExecution['state'];

type SnapshotBaseline = {
  readonly scope: string;
  readonly executionStates: ReadonlyMap<string, ExecutionState>;
  readonly pendingInteractionIds: ReadonlySet<string>;
};

const ACTIVE_EXECUTION_STATES = new Set<ExecutionState>([
  'running',
  'awaiting-approval',
  'awaiting-input',
  'finalizing',
]);

function isWaitingState(state: ExecutionState | undefined): boolean {
  return state === 'awaiting-approval' || state === 'awaiting-input';
}

function didTransitionFromActive(
  executions: ConversationSnapshot['executions'],
  previousStates: ReadonlyMap<string, ExecutionState>,
  target: 'completed' | 'cancelled',
): boolean {
  return executions.some((run) => {
    const prior = previousStates.get(run.id);
    return run.state === target && prior !== undefined && ACTIVE_EXECUTION_STATES.has(prior);
  });
}

function captureBaseline(
  scope: string,
  executions: ConversationSnapshot['executions'],
  interactions: ConversationSnapshot['interactions'],
): SnapshotBaseline {
  return {
    executionStates: new Map(executions.map((run) => [run.id, run.state])),
    pendingInteractionIds: new Set(
      interactions.filter((item) => item.state === 'pending').map((item) => item.id),
    ),
    scope,
  };
}

/**
 * Observes live conversation transitions while the screen is focused and foreground-active,
 * triggering semantic haptics for reply completion, approval/question arrival, and failure.
 * Ignores historical mounts, scope switches, cached snapshots, and backgrounded transitions.
 */
export function useConversationHaptics(scope: string, snapshot: ConversationSnapshot): void {
  const isFocused = useIsFocused();
  const previousRef = useRef<SnapshotBaseline | undefined>(undefined);
  const { executions, freshness, interactions } = snapshot;

  useEffect(() => {
    if (!isFocused || freshness.state !== 'current') {
      previousRef.current = undefined;
      return;
    }

    const last = previousRef.current;
    const next = captureBaseline(scope, executions, interactions);
    previousRef.current = next;

    if (!last || last.scope !== scope || AppState.currentState !== 'active') {
      return;
    }

    const hasNewFailure = executions.some(
      (run) => run.state === 'failed' && last.executionStates.get(run.id) !== 'failed',
    );
    if (hasNewFailure) {
      haptics.error();
      return;
    }

    const hasNewWaitingExecution = executions.some(
      (run) => isWaitingState(run.state) && !isWaitingState(last.executionStates.get(run.id)),
    );
    const hasNewPendingInteraction = interactions.some(
      (item) => item.state === 'pending' && !last.pendingInteractionIds.has(item.id),
    );
    if (hasNewWaitingExecution || hasNewPendingInteraction) {
      haptics.attention();
      return;
    }

    if (didTransitionFromActive(executions, last.executionStates, 'completed')) {
      haptics.complete();
      return;
    }

    if (didTransitionFromActive(executions, last.executionStates, 'cancelled')) {
      cancelHaptics();
    }
  }, [executions, freshness.state, interactions, isFocused, scope]);
}
