export const COORDINATOR_MEMBER_NAME = 'coordinator' as const;
export const USER_ACTOR_NAME = 'user' as const;
export const ALL_MENTION_TARGET = 'all' as const;

export const DEFAULT_MAX_BOARD_HISTORY = 200;
export const MIN_BOARD_HISTORY = 20;
export const MAX_BOARD_HISTORY = 1000;
export const MAX_WORKER_NAME_LENGTH = 24;
export const MAX_SWARM_SPAWN_BATCH = 12;

export type SwarmRunStatus = 'active' | 'completed' | 'stopped' | 'failed';
export type SwarmMemberRole = 'coordinator' | 'worker';
export type SwarmMemberStatus = 'working' | 'waiting' | 'blocked' | 'done' | 'stopped';
export type SwarmContextMode = 'fresh' | 'fork';
export type SwarmBoardMarker = 'done' | 'blocked';
export type SwarmDecisionKind = 'approval' | 'question';
export type SwarmDecisionStatus = 'pending' | 'resolved' | 'cancelled';

export type SwarmTemplateId =
  | 'deep-research-synthesis'
  | 'red-blue-review'
  | 'parallel-blind-opinions';

export type SwarmArtifactRef = {
  readonly id: string;
  readonly fileEntryId?: string;
  readonly label: string;
  readonly mediaType?: string;
  readonly summary?: string;
  readonly producedBy: string;
  readonly createdAt: number;
};

export type SwarmPendingDecision = {
  readonly id: string;
  readonly swarmId: string;
  readonly memberName: string;
  readonly kind: SwarmDecisionKind;
  readonly title: string;
  readonly summary?: string;
  readonly sessionId?: string;
  readonly answerId?: string;
  readonly requestId?: string;
  readonly createdAt: number;
  readonly resolvedAt?: number;
  readonly status: SwarmDecisionStatus;
  readonly outcome?: 'approved' | 'denied' | 'answered';
};

export type SwarmDecision = SwarmPendingDecision;

export type SwarmCaller =
  | { readonly role: 'user' | 'coordinator'; readonly sessionId: string }
  | {
      readonly role: 'worker';
      readonly sessionId: string;
      readonly parentSessionId: string;
      readonly swarmId: string;
      readonly memberName: string;
      readonly answerId?: string;
    };

export type SwarmDelegation = {
  readonly callId: string;
  readonly originId: string;
  readonly lastOriginId: string;
};

export type SwarmMember = {
  readonly name: string;
  readonly role: SwarmMemberRole;
  readonly status: SwarmMemberStatus;
  readonly statusNote?: string;
  readonly ownerName: string;
  readonly brief: string;
  readonly sliceTarget?: string;
  readonly contextMode: SwarmContextMode;
  readonly modelId?: string;
  readonly subagentSessionId?: string;
  readonly subagentAnswerId?: string;
  readonly delegation?: SwarmDelegation;
  readonly stoppedAtSeq?: number;
  readonly lastReadSeq: number;
  readonly lastPostedSeq: number;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly stoppedAt?: number;
};

export type SwarmBoardMessage = {
  readonly wakeTargets?: readonly string[];
  readonly roundCompleted?: boolean;
  readonly brief?: boolean;
  readonly seq: number;
  readonly swarmId: string;
  readonly author: string;
  readonly text: string;
  readonly mentions: readonly string[];
  readonly isBroadcast: boolean;
  readonly markers: readonly SwarmBoardMarker[];
  readonly artifacts: readonly SwarmArtifactRef[];
  readonly createdAt: number;
};

export type SwarmRun = {
  readonly id: string;
  readonly parentSessionId: string;
  readonly originMessageId?: string;
  readonly title: string;
  readonly goal: string;
  readonly templateId?: SwarmTemplateId;
  readonly status: SwarmRunStatus;
  readonly coordinatorModelId?: string;
  readonly maxBoardHistory: number;
  readonly nextSeq: number;
  readonly members: readonly SwarmMember[];
  readonly board: readonly SwarmBoardMessage[];
  readonly lifecycle?: readonly {
    readonly kind: 'resumed' | 'stopped' | 'failed';
    readonly seq: number;
    readonly timestamp: number;
    readonly reason?: string;
  }[];
  readonly artifacts: readonly SwarmArtifactRef[];
  readonly pendingDecisions: readonly SwarmPendingDecision[];
  readonly summary?: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly endedAt?: number;
};

export type CreateSwarmInput = {
  readonly id: string;
  readonly parentSessionId: string;
  readonly originMessageId?: string;
  readonly title: string;
  readonly goal: string;
  readonly templateId?: SwarmTemplateId;
  readonly coordinatorModelId?: string;
  readonly maxBoardHistory?: number;
  readonly now?: number;
};

export type SpawnWorkersInput = {
  readonly name: string;
  readonly brief: string;
  readonly ownerName?: string;
  readonly n?: number;
  readonly tasks?: readonly string[];
  readonly contextMode?: SwarmContextMode;
  readonly modelId?: string;
  readonly now?: number;
};

export type PostBoardMessageInput = {
  readonly suppressWake?: boolean;
  readonly executing?: ReadonlySet<string>;
  readonly author: string;
  readonly text: string;
  readonly artifacts?: readonly SwarmArtifactRef[];
  readonly now?: number;
};

export type ReadBoardQuery = {
  readonly since?: number;
  readonly seqs?: readonly number[];
  readonly limit?: number;
};

export type RegisterDecisionInput = {
  readonly id: string;
  readonly memberName: string;
  readonly kind: SwarmDecisionKind;
  readonly title: string;
  readonly summary?: string;
  readonly sessionId?: string;
  readonly answerId?: string;
  readonly requestId?: string;
  readonly now?: number;
};

export type ResolveDecisionInput = {
  readonly decisionId: string;
  readonly status: 'resolved' | 'cancelled';
  readonly outcome?: 'approved' | 'denied' | 'answered';
  readonly now?: number;
};

export type StopMemberInput = {
  readonly actor: SwarmCaller;
  readonly target: string;
  readonly reason?: string;
  readonly now?: number;
};

export type CompleteSwarmInput = {
  readonly summary: string;
  readonly artifacts?: readonly SwarmArtifactRef[];
  readonly now?: number;
};

export type StopSwarmInput = {
  readonly reason?: string;
  readonly status?: 'stopped' | 'failed';
  readonly now?: number;
};

export type ResumeSwarmInput = {
  readonly title?: string;
  readonly goal?: string;
  readonly templateId?: SwarmTemplateId;
  readonly originMessageId?: string;
  readonly now?: number;
};

export type SwarmErrorCode =
  | 'INVALID_WORKER_NAME'
  | 'DUPLICATE_MEMBER'
  | 'MEMBER_NOT_FOUND'
  | 'SWARM_NOT_ACTIVE'
  | 'MEMBER_ALREADY_STOPPED'
  | 'CYCLIC_OR_FORBIDDEN_STOP'
  | 'FORK_MODEL_OVERRIDE_FORBIDDEN'
  | 'INVALID_SPAWN_SPEC'
  | 'INVALID_TRANSITION'
  | 'DECISION_NOT_FOUND';

export class SwarmError extends Error {
  readonly code: SwarmErrorCode;

  constructor(code: SwarmErrorCode, message: string) {
    super(message);
    this.name = 'SwarmError';
    this.code = code;
  }
}
