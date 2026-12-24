import type { SwarmBoardMessage, SwarmRun } from '@/shared/swarm';

export type SwarmWorkerContextMatch = {
  readonly swarmId: string;
  readonly parentSessionId: string;
  readonly memberName: string;
};

export interface SwarmStore {
  get(swarmId: string): Promise<SwarmRun | null>;
  listBySession(parentSessionId: string): Promise<SwarmRun[]>;
  listActive(): Promise<SwarmRun[]>;
  findWorkerContext(workerSessionId: string): Promise<SwarmWorkerContextMatch | null>;
  saveRun(run: SwarmRun, newMessages?: readonly SwarmBoardMessage[]): Promise<void>;
  deleteBySession?(parentSessionId: string): Promise<void>;
}

/** In-memory store for deterministic unit testing and host-less environments. */
export class MemorySwarmStore implements SwarmStore {
  private readonly runs = new Map<string, SwarmRun>();

  async get(swarmId: string): Promise<SwarmRun | null> {
    return this.runs.get(swarmId) ?? null;
  }

  async listBySession(parentSessionId: string): Promise<SwarmRun[]> {
    return [...this.runs.values()]
      .filter((run) => run.parentSessionId === parentSessionId)
      .sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt);
  }

  async listActive(): Promise<SwarmRun[]> {
    return [...this.runs.values()].filter((run) => run.status === 'active');
  }

  async findWorkerContext(workerSessionId: string): Promise<SwarmWorkerContextMatch | null> {
    for (const run of this.runs.values()) {
      if (run.status !== 'active') continue;
      const member = run.members.find((item) => item.subagentSessionId === workerSessionId);
      if (member) {
        return {
          swarmId: run.id,
          parentSessionId: run.parentSessionId,
          memberName: member.name,
        };
      }
    }
    return null;
  }

  async saveRun(run: SwarmRun): Promise<void> {
    this.runs.set(run.id, run);
  }

  async deleteBySession(parentSessionId: string): Promise<void> {
    for (const [id, run] of this.runs.entries()) {
      if (run.parentSessionId === parentSessionId) {
        this.runs.delete(id);
      }
    }
  }
}
