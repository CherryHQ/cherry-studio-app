import type { SwarmContextMode } from '@/shared/swarm';

export type SwarmWorkerDispatchInput = {
  readonly parentSessionId: string;
  readonly originMessageId?: string;
  readonly swarmId: string;
  readonly memberName: string;
  readonly prompt: string;
  readonly contextMode: SwarmContextMode;
  readonly modelId?: string;
  readonly existingSessionId?: string;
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

export type SwarmWorkerSessionStatus =
  | 'running'
  | 'awaiting-approval'
  | 'awaiting-input'
  | 'cancelling'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'interrupted'
  | null;

/**
 * Execution port implemented by `DurableAgentHost` over `SubagentCoordinator` and
 * `PiDurableAgentRuntime`. Keeps `src/backend/services/swarm` independent of `src/backend/ai`.
 */
export interface SwarmWorkerExecutor {
  dispatchWorker(
    input: SwarmWorkerDispatchInput,
    signal: AbortSignal,
    onSessionBound?: (binding: { sessionId: string; answerId: string }) => Promise<void> | void,
  ): Promise<SwarmWorkerDispatchResult>;
  stopWorker(parentSessionId: string, sessionId: string, answerId?: string): Promise<void>;
  getSessionStatus(sessionId: string): SwarmWorkerSessionStatus;
  subscribeSessionStatus(sessionId: string, listener: () => void): () => void;
}
