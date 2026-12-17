import type { SwarmRun } from '@/shared/swarm';

export type SwarmPostUserMessageInput = {
  readonly swarmId: string;
  readonly text: string;
};

export type SwarmResolveDecisionInput = {
  readonly swarmId: string;
  readonly decisionId: string;
  readonly status: 'resolved' | 'cancelled';
};

export interface SwarmModule {
  listBySession(parentSessionId: string): Promise<SwarmRun[]>;
  get(swarmId: string): Promise<SwarmRun | null>;
  subscribe(parentSessionId: string, listener: () => void): () => void;
  stopSwarm(swarmId: string, reason?: string): Promise<SwarmRun | null>;
  stopMember(swarmId: string, memberName: string, reason?: string): Promise<SwarmRun | null>;
  postUserMessage(input: SwarmPostUserMessageInput): Promise<SwarmRun | null>;
  resolveDecision(input: SwarmResolveDecisionInput): Promise<SwarmRun | null>;
}
