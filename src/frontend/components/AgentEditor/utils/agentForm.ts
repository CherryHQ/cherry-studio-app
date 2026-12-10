import type { CreateAgentDto } from '@/shared/data/api/schemas/agents';
import {
  type Agent,
  type AgentMode,
  DEFAULT_AGENT_MODE,
  DEFAULT_AGENT_TOOL_APPROVAL_MODE,
  type AgentToolApprovalMode,
} from '@/shared/data/types/agent';
import type { AgentTemplate } from '@/shared/data/types/agentTemplate';
import type { UniqueModelId } from '@/shared/data/types/model';

export type AgentFormState = {
  /**
   * Draft avatar image URI. Seeded from the record's resolved `avatarUri`, so a
   * value that still equals the seed means "unchanged" and needs no file write.
   * Never part of the DTO: the avatar has its own endpoint.
   */
  avatarUri: string | null;
  defaultSshProfileId: string | null;
  defaultWorkspaceFolderId: string | null;
  instructions: string;
  mode: AgentMode;
  model: UniqueModelId | null;
  name: string;
  toolApprovalMode: AgentToolApprovalMode;
};

type BuildAgentDtoOptions = {
  /** Omit model on create so AgentService resolves the current default model. */
  inheritDefaultModel?: boolean;
};

export function createAgentFormState(
  agent?: Agent,
  template?: Pick<AgentTemplate, 'name' | 'prompt'>,
): AgentFormState {
  return {
    avatarUri: agent?.avatarUri ?? null,
    defaultSshProfileId: agent?.defaultSshProfileId ?? null,
    defaultWorkspaceFolderId: agent?.defaultWorkspaceFolderId ?? null,
    instructions: agent?.instructions ?? template?.prompt ?? '',
    mode: agent?.mode ?? DEFAULT_AGENT_MODE,
    model: agent?.model ?? null,
    name: agent?.name ?? template?.name ?? '',
    toolApprovalMode: agent?.toolApprovalMode ?? DEFAULT_AGENT_TOOL_APPROVAL_MODE,
  };
}

export function buildAgentDto(
  form: AgentFormState,
  options: BuildAgentDtoOptions = {},
): { ok: true; value: CreateAgentDto } | { errorKey: string; ok: false } {
  const name = form.name.trim();

  if (!name) {
    return { ok: false, errorKey: 'agent.form.nameRequired' };
  }

  return {
    ok: true,
    value: {
      ...(form.mode === 'standard' && form.defaultSshProfileId
        ? { defaultSshProfileId: form.defaultSshProfileId }
        : {}),
      ...(form.mode === 'standard'
        ? { defaultWorkspaceFolderId: form.defaultWorkspaceFolderId }
        : {}),
      instructions: form.instructions,
      mode: form.mode,
      ...(options.inheritDefaultModel ? {} : { model: form.model }),
      name,
      toolApprovalMode: form.toolApprovalMode,
    },
  };
}
