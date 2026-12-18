import type { SwarmContextMode, SwarmDelegation } from '@/shared/swarm';

export type SwarmWorkerDispatchInput = {
  readonly parentSessionId: string;
  readonly originMessageId?: string;
  readonly swarmId: string;
  readonly memberName: string;
  readonly prompt: string;
  readonly contextMode: SwarmContextMode;
  readonly modelId?: string;
  readonly existingSessionId?: string;
  readonly previousAnswerId?: string;
  readonly delegation?: SwarmDelegation;
  readonly workspaceFolderId?: string | null;
};

export type SwarmWorkerArtifactFile = {
  readonly fileEntryId: string;
  readonly mediaType: string;
  readonly filename?: string;
};

export type SwarmWorkerDispatchResult = {
  readonly sessionId: string;
  readonly answerId: string;
  readonly state: 'completed' | 'failed' | 'stopped' | 'interrupted';
  readonly report?: string;
  readonly error?: string;
  readonly files: readonly SwarmWorkerArtifactFile[];
};

export type SwarmWorkerDecisionEvent = {
  readonly sessionId: string;
  readonly answerId: string;
  readonly requestId: string;
  readonly kind: 'approval' | 'question';
  readonly status: 'pending' | 'approved' | 'denied' | 'answered' | 'cancelled';
  readonly title?: string;
};

/**
 * Execution port implemented by `DurableAgentHost` over `SubagentCoordinator` and
 * `PiDurableAgentRuntime`. Keeps `src/backend/services/swarm` independent of `src/backend/ai`.
 */
export interface SwarmWorkerExecutor {
  assertStandardMode(parentSessionId: string): Promise<void>;
  dispatchWorker(
    input: SwarmWorkerDispatchInput,
    signal: AbortSignal,
    onSessionBound?: (binding: {
      sessionId: string;
      answerId: string;
      delegation?: SwarmDelegation;
    }) => Promise<void> | void,
  ): Promise<SwarmWorkerDispatchResult>;
  stopWorker(parentSessionId: string, sessionId: string, answerId: string): Promise<void>;
  reconcileWorker(
    parentSessionId: string,
    sessionId: string,
    worker: Pick<
      SwarmWorkerDispatchInput,
      'swarmId' | 'memberName' | 'delegation' | 'previousAnswerId'
    >,
  ): Promise<'stopped' | 'parked' | 'completed'>;
}
