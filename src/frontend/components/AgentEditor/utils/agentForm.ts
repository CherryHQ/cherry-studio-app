import type { AvatarFrameStyle } from '@cherrystudio/avatar-motion/schema';

import type { CreateAgentDto } from '@/shared/data/api/schemas/agents';
import {
  type Agent,
  AgentCherryIpAvatarSchema,
  AgentEmojiAvatarSchema,
  type AgentMode,
  DEEPSEEK_AGENT_AVATAR,
  DEFAULT_AGENT_MODE,
  DEFAULT_AGENT_TOOL_APPROVAL_MODE,
  type AgentToolApprovalMode,
} from '@/shared/data/types/agent';
import type { AgentTemplate } from '@/shared/data/types/agentTemplate';
import type { UniqueModelId } from '@/shared/data/types/model';

export type AgentFormState = {
  /** Persisted preset/emoji avatar value; managed image uploads go through `avatarUri`. */
  avatar: string | null;
  /**
   * Draft avatar image URI. Seeded from the record's resolved `avatarUri`, so a
   * value that still equals the seed means "unchanged" and needs no file write.
   * Never part of the DTO: the avatar has its own endpoint.
   */
  avatarUri: string | null;
  /** Draft `.cavatar` motion avatar archive URI (persisted via `PUT /agents/:id/avatar`). */
  avatarMotionUri: string | null;
  /** Frame style projected from the `.cavatar` manifest for flicker-free previews. */
  avatarMotionFrameStyle: AvatarFrameStyle | null;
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

function isCreateAvatarLiteral(value: string | null): value is string {
  if (!value) return false;
  return (
    value === DEEPSEEK_AGENT_AVATAR ||
    AgentCherryIpAvatarSchema.safeParse(value).success ||
    AgentEmojiAvatarSchema.safeParse(value).success
  );
}

export type AgentFormInitialDraft = Partial<
  Pick<
    AgentFormState,
    | 'avatar'
    | 'avatarUri'
    | 'avatarMotionUri'
    | 'avatarMotionFrameStyle'
    | 'instructions'
    | 'model'
    | 'name'
  >
>;

export function createAgentFormState(
  agent?: Agent,
  template?: Pick<AgentTemplate, 'name' | 'prompt'> & { emoji?: string },
  initialDraft?: AgentFormInitialDraft,
): AgentFormState {
  return {
    avatar: agent?.avatar ?? template?.emoji ?? initialDraft?.avatar ?? null,
    avatarUri: agent?.avatarUri ?? initialDraft?.avatarUri ?? null,
    avatarMotionUri: agent?.avatarMotionUri ?? initialDraft?.avatarMotionUri ?? null,
    avatarMotionFrameStyle:
      agent?.avatarMotionFrameStyle ?? initialDraft?.avatarMotionFrameStyle ?? null,
    defaultSshProfileId: agent?.defaultSshProfileId ?? null,
    defaultWorkspaceFolderId: agent?.defaultWorkspaceFolderId ?? null,
    instructions: agent?.instructions ?? template?.prompt ?? initialDraft?.instructions ?? '',
    mode: agent?.mode ?? DEFAULT_AGENT_MODE,
    model: agent?.model ?? initialDraft?.model ?? null,
    name: agent?.name ?? template?.name ?? initialDraft?.name ?? '',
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
      ...(isCreateAvatarLiteral(form.avatar) ? { avatar: form.avatar } : {}),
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
