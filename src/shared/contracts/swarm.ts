import type { SwarmCaller, SwarmRun } from '@/shared/swarm';

export type SwarmPostUserMessageInput = {
  readonly sessionId: string;
  readonly swarmId: string;
  readonly text: string;
};

export interface SwarmModule {
  listBySession(parentSessionId: string): Promise<SwarmRun[]>;
  subscribe(parentSessionId: string, listener: () => void): () => void;
  stopSwarm(swarmId: string, caller: SwarmCaller, reason?: string): Promise<SwarmRun | null>;
  stopMember(
    swarmId: string,
    memberName: string,
    caller: SwarmCaller,
    reason?: string,
  ): Promise<SwarmRun | null>;
  postUserMessage(input: SwarmPostUserMessageInput): Promise<SwarmRun | null>;
}
