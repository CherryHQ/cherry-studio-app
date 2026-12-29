export type AgentMemorySource =
  | {
      readonly kind: 'session';
      readonly sessionId: string;
      readonly sessionTitle: string | null;
    }
  | {
      readonly kind: 'manual';
    };

export type AgentMemoryEntry = {
  readonly id: string;
  readonly content: string;
  readonly source: AgentMemorySource;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly sensitive: boolean;
};

export type AgentMemorySummary = {
  readonly agentId: string;
  readonly enabled: boolean;
  readonly entryCount: number;
};

export type CreateAgentMemoryEntryInput = {
  readonly content: string;
  readonly source?: AgentMemorySource;
};

export type UpdateAgentMemoryEntryInput = {
  readonly content: string;
};

export type AgentMemoryErrorCode =
  | 'invalid-agent-id'
  | 'agent-not-found'
  | 'entry-not-found'
  | 'invalid-content';

export class AgentMemoryError extends Error {
  readonly code: AgentMemoryErrorCode;

  constructor(code: AgentMemoryErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'AgentMemoryError';
    this.code = code;
  }
}

export function isAgentMemoryError(error: unknown): error is AgentMemoryError {
  return error instanceof AgentMemoryError;
}

export const AGENT_MEMORY_LIMITS = {
  maxEntryChars: 4_000,
  maxEntriesPerAgent: 500,
  promptMaxBytes: 16 * 1024,
} as const;

export interface AgentMemoryModule {
  getSummary(agentId: string): Promise<AgentMemorySummary>;
  listEntries(agentId: string): Promise<readonly AgentMemoryEntry[]>;
  getEntry(agentId: string, entryId: string): Promise<AgentMemoryEntry | null>;
  createEntry(agentId: string, input: CreateAgentMemoryEntryInput): Promise<AgentMemoryEntry>;
  updateEntry(
    agentId: string,
    entryId: string,
    input: UpdateAgentMemoryEntryInput,
  ): Promise<AgentMemoryEntry>;
  deleteEntry(agentId: string, entryId: string): Promise<{ deleted: boolean }>;
  clearEntries(agentId: string): Promise<{ deletedCount: number }>;
  subscribe(listener: (agentId: string) => void): () => void;
}
