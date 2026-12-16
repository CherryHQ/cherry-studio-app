import type { AgentMode, AgentToolApprovalMode } from '@/shared/data/types/agent';

export type AgentAutoConfigureCatalogItem = {
  id: string;
  name: string;
  description?: string | null;
};

export type AgentAutoConfigureCatalogs = {
  mcpServers: readonly AgentAutoConfigureCatalogItem[];
  skills: readonly AgentAutoConfigureCatalogItem[];
};

export type AgentAutoConfigureProgress = {
  prompt: string;
  promptDone: boolean;
  tools: {
    done: boolean;
    mcpServerIds: string[];
    mode?: AgentMode;
    toolApprovalMode?: AgentToolApprovalMode;
  };
  skills: {
    done: boolean;
    skillIds: string[];
  };
};

export type AgentAutoConfigureDraft = {
  description: string;
  instructions: string;
  mode: AgentMode;
  toolApprovalMode: AgentToolApprovalMode;
  mcpServerIds: string[];
  skillIds: string[];
};

export type AgentAutoConfigureFallbackReason =
  | 'model-unavailable'
  | 'timeout'
  | 'invalid-output'
  | 'failed';

export type AgentAutoConfigureResult =
  | { status: 'generated'; draft: AgentAutoConfigureDraft }
  | { status: 'fallback'; reason: AgentAutoConfigureFallbackReason };

export type AgentAutoConfigureInput = {
  name: string;
  purpose?: string;
  catalogs: AgentAutoConfigureCatalogs;
};

export type AgentAutoConfigureOptions = {
  signal?: AbortSignal;
  onProgress?: (progress: AgentAutoConfigureProgress) => void;
};

/**
 * Generates an Agent configuration (instructions, mode, approval, and tool/skill picks)
 * from a user-provided name and optional purpose using the global default model.
 */
export interface AgentAutoConfigureModule {
  /** Resolves to generated draft or silent fallback; rejects only when `options.signal` aborts. */
  generate(
    input: AgentAutoConfigureInput,
    options?: AgentAutoConfigureOptions,
  ): Promise<AgentAutoConfigureResult>;
}
