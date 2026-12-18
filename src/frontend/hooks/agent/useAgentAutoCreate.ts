import type { AvatarFrameStyle } from '@cherrystudio/avatar-motion/schema';
import { haptics } from '@cherrystudio/ui/haptics';
import { loggerService } from '@logger';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useBackendModule } from '@/frontend/data';
import { useSkillMutations } from '@/frontend/hooks/skill';
import type {
  AgentAutoConfigureDraft,
  AgentAutoConfigureProgress,
  AgentAutoConfigureResult,
} from '@/shared/contracts/agentAutoConfigure';
import {
  type AgentMode,
  type AgentToolApprovalMode,
  AgentCherryIpAvatarSchema,
  AgentEmojiAvatarSchema,
  DEEPSEEK_AGENT_AVATAR,
  DEFAULT_AGENT_MODE,
  DEFAULT_AGENT_TOOL_APPROVAL_MODE,
} from '@/shared/data/types/agent';
import type { McpServer } from '@/shared/data/types/mcpServer';
import type { UniqueModelId } from '@/shared/data/types/model';
import type { SkillListItem } from '@/shared/data/types/skill';

import { useAgentMutations } from './useAgents';
import { useAgentToolBindingMutations } from './useAgentToolBindings';

const logger = loggerService.withContext('useAgentAutoCreate');
const DEFAULT_CELEBRATION_HOLD_MS = 3500;

export type AgentCreateDraft = {
  avatar: string;
  avatarUri: string | null;
  avatarMotionUri?: string | null;
  avatarMotionFrameStyle?: AvatarFrameStyle | null;
  name: string;
  purpose: string;
  model: UniqueModelId | null;
};

export type AgentAutoCreatePhase =
  | 'idle'
  | 'instructions'
  | 'tools'
  | 'skills'
  | 'saving'
  | 'ready';

export type AgentAutoCreateProgressView = {
  phase: AgentAutoCreatePhase;
  prompt: string;
  promptDone: boolean;
  toolsDone: boolean;
  toolPicks: string[];
  skillsDone: boolean;
  skillPicks: string[];
  hasAvailableSkills: boolean;
  savingDone: boolean;
};

export type CreatedAgentSummary = {
  id: string;
  name: string;
  avatar: string;
  avatarUri: string | null;
  avatarMotionUri?: string | null;
  avatarMotionFrameStyle?: AvatarFrameStyle | null;
  description: string;
  instructionsState: 'generated' | 'filled' | 'empty';
  model: UniqueModelId | null;
  mode: AgentMode;
  toolApprovalMode: AgentToolApprovalMode;
  mcpServerNames: string[];
  skillNames: string[];
  usedFallback: boolean;
};

export type AgentAutoCreateResult =
  | { status: 'created'; summary: CreatedAgentSummary }
  | { status: 'cancelled' }
  | { status: 'save-failed' };

type UseAgentAutoCreateOptions = {
  servers: readonly McpServer[];
  skills: readonly SkillListItem[];
  formatModeLabel?: (mode: AgentMode) => string;
  formatApprovalLabel?: (mode: AgentToolApprovalMode) => string;
  onAvatarSaveFailed?: () => void;
};

function isBindableMcpServer(server: Pick<McpServer, 'endpointUrl' | 'origin' | 'isEnabled'>) {
  return (
    server.isEnabled &&
    server.origin !== 'builtin' &&
    /^https?:\/\//i.test(server.endpointUrl ?? '')
  );
}

function isCreateAvatarLiteral(value: string): boolean {
  return (
    value === DEEPSEEK_AGENT_AVATAR ||
    AgentCherryIpAvatarSchema.safeParse(value).success ||
    AgentEmojiAvatarSchema.safeParse(value).success
  );
}

function createInitialProgress(hasAvailableSkills: boolean): AgentAutoCreateProgressView {
  return {
    phase: 'instructions',
    prompt: '',
    promptDone: false,
    toolsDone: false,
    toolPicks: [],
    skillsDone: false,
    skillPicks: [],
    hasAvailableSkills,
    savingDone: false,
  };
}

function resolveNames(
  catalog: readonly { id: string; name: string }[],
  ids: readonly string[],
): string[] {
  const byId = new Map(catalog.map((item) => [item.id, item.name]));
  return ids.flatMap((id) => {
    const name = byId.get(id);
    return name ? [name] : [];
  });
}

function derivePhase(
  progress: AgentAutoConfigureProgress,
  hasAvailableSkills: boolean,
): AgentAutoCreatePhase {
  if (!progress.promptDone) return 'instructions';
  if (!progress.tools.done) return 'tools';
  if (hasAvailableSkills && !progress.skills.done) return 'skills';
  return 'saving';
}

/**
 * Orchestrates silent Agent auto-configuration via the backend utility module,
 * live progress projection, graceful default fallback, and Agent + binding writes.
 */
export function useAgentAutoCreate({
  servers,
  skills,
  formatModeLabel,
  formatApprovalLabel,
  onAvatarSaveFailed,
}: UseAgentAutoCreateOptions) {
  const agentAutoConfigure = useBackendModule('agentAutoConfigure');
  const { createAgent, setAgentAvatar } = useAgentMutations();
  const { replaceAgentToolBindings } = useAgentToolBindingMutations();
  const { replaceAgentSkills } = useSkillMutations();

  const bindableServers = useMemo(() => servers.filter(isBindableMcpServer), [servers]);
  const bindableSkills = useMemo(
    () => skills.filter((skill) => skill.isEnabled && !skill.isPackageMissing),
    [skills],
  );
  const hasAvailableSkills = bindableSkills.length > 0;

  const [progress, setProgress] = useState<AgentAutoCreateProgressView>(() => ({
    ...createInitialProgress(false),
    phase: 'idle',
  }));
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  const cancel = useCallback(() => {
    const controller = abortRef.current;
    abortRef.current = null;
    controller?.abort();
    setProgress((current) => ({ ...current, phase: 'idle' }));
  }, []);

  const start = useCallback(
    async (draft: AgentCreateDraft): Promise<AgentAutoCreateResult> => {
      const trimmedName = draft.name.trim();
      const trimmedPurpose = draft.purpose.trim();
      if (!trimmedName) {
        return { status: 'save-failed' };
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setProgress(createInitialProgress(hasAvailableSkills));

      const catalogs = {
        mcpServers: bindableServers.map(({ id, name }) => ({ id, name })),
        skills: bindableSkills.map(({ id, name, description }) => ({ id, name, description })),
      };

      const applyStreamProgress = (streamProgress: AgentAutoConfigureProgress) => {
        if (controller.signal.aborted || abortRef.current !== controller) return;
        const toolNames = resolveNames(catalogs.mcpServers, streamProgress.tools.mcpServerIds);
        const modeLabel =
          streamProgress.tools.mode && formatModeLabel
            ? formatModeLabel(streamProgress.tools.mode)
            : streamProgress.tools.mode;
        const approvalLabel =
          streamProgress.tools.toolApprovalMode && formatApprovalLabel
            ? formatApprovalLabel(streamProgress.tools.toolApprovalMode)
            : streamProgress.tools.toolApprovalMode;

        const toolPicks = [
          ...toolNames,
          ...(modeLabel ? [modeLabel] : []),
          ...(approvalLabel ? [approvalLabel] : []),
        ];
        const skillPicks = resolveNames(catalogs.skills, streamProgress.skills.skillIds);

        setProgress({
          phase: derivePhase(streamProgress, hasAvailableSkills),
          prompt: streamProgress.prompt,
          promptDone: streamProgress.promptDone,
          toolsDone: streamProgress.tools.done,
          toolPicks,
          skillsDone: streamProgress.skills.done,
          skillPicks,
          hasAvailableSkills,
          savingDone: false,
        });
      };

      let generatedResult: AgentAutoConfigureResult;
      try {
        generatedResult = await agentAutoConfigure.generate(
          {
            name: trimmedName,
            purpose: trimmedPurpose,
            catalogs,
          },
          {
            signal: controller.signal,
            onProgress: applyStreamProgress,
          },
        );
      } catch (error) {
        if (controller.signal.aborted) {
          if (abortRef.current === controller) {
            abortRef.current = null;
            setProgress((current) => ({ ...current, phase: 'idle' }));
          }
          return { status: 'cancelled' };
        }
        logger.warn('Auto-configure module threw unexpectedly, using fallback defaults', { error });
        generatedResult = { status: 'fallback', reason: 'failed' };
      }

      if (controller.signal.aborted || abortRef.current !== controller) {
        return { status: 'cancelled' };
      }

      const resolved: AgentAutoConfigureDraft =
        generatedResult.status === 'generated'
          ? generatedResult.draft
          : {
              description: trimmedPurpose,
              instructions: trimmedPurpose,
              mode: DEFAULT_AGENT_MODE,
              toolApprovalMode: DEFAULT_AGENT_TOOL_APPROVAL_MODE,
              mcpServerIds: [],
              skillIds: [],
            };
      const usedFallback = generatedResult.status !== 'generated';

      const mcpServerNames = resolveNames(catalogs.mcpServers, resolved.mcpServerIds);
      const skillNames = resolveNames(catalogs.skills, resolved.skillIds);
      const modeLabel = formatModeLabel ? formatModeLabel(resolved.mode) : resolved.mode;
      const approvalLabel = formatApprovalLabel
        ? formatApprovalLabel(resolved.toolApprovalMode)
        : resolved.toolApprovalMode;

      setProgress((current) => ({
        ...current,
        phase: 'saving',
        prompt: resolved.instructions,
        promptDone: true,
        toolsDone: true,
        toolPicks: [
          ...mcpServerNames,
          ...(modeLabel ? [modeLabel] : []),
          ...(approvalLabel ? [approvalLabel] : []),
        ],
        skillsDone: true,
        skillPicks: skillNames,
        savingDone: false,
      }));

      let created;
      try {
        created = await createAgent({
          ...(!draft.avatarUri && !draft.avatarMotionUri && isCreateAvatarLiteral(draft.avatar)
            ? { avatar: draft.avatar }
            : {}),
          instructions: resolved.instructions,
          mode: resolved.mode,
          ...(draft.model ? { model: draft.model } : {}),
          name: trimmedName,
          toolApprovalMode: resolved.toolApprovalMode,
        });
      } catch (error) {
        logger.error('Failed to persist auto-created agent', error as Error);
        if (abortRef.current === controller) {
          abortRef.current = null;
          setProgress((current) => ({ ...current, phase: 'idle' }));
        }
        return { status: 'save-failed' };
      }

      if (draft.avatarMotionUri) {
        try {
          created = await setAgentAvatar(created.id, { motionSourceUri: draft.avatarMotionUri });
        } catch (error) {
          logger.warn('Failed to store motion avatar for auto-created agent', {
            agentId: created.id,
            error,
          });
          onAvatarSaveFailed?.();
        }
      } else if (draft.avatarUri) {
        try {
          await setAgentAvatar(created.id, draft.avatarUri);
        } catch (error) {
          logger.warn('Failed to upload avatar for auto-created agent', {
            agentId: created.id,
            error,
          });
          onAvatarSaveFailed?.();
        }
      }

      if (resolved.mcpServerIds.length > 0) {
        try {
          await replaceAgentToolBindings(
            created.id,
            resolved.mcpServerIds.map((serverId) => ({
              approval: 'ask',
              enabled: true,
              serverId,
              source: 'mcp',
            })),
          );
        } catch (error) {
          logger.warn('Failed to bind MCP servers for auto-created agent', {
            agentId: created.id,
            error,
          });
        }
      }

      if (resolved.skillIds.length > 0) {
        try {
          await replaceAgentSkills(
            created.id,
            resolved.skillIds.map((skillId) => ({
              isEnabled: true,
              skillId,
            })),
          );
        } catch (error) {
          logger.warn('Failed to bind skills for auto-created agent', {
            agentId: created.id,
            error,
          });
        }
      }

      if (abortRef.current === controller) {
        abortRef.current = null;
      }

      haptics.success();
      setProgress((current) => ({
        ...current,
        phase: 'ready',
        savingDone: true,
      }));

      const instructionsState = usedFallback ? (trimmedPurpose ? 'filled' : 'empty') : 'generated';

      return {
        status: 'created',
        summary: {
          id: created.id,
          name: created.name,
          avatar: created.avatar ?? draft.avatar,
          avatarUri: created.avatarUri ?? draft.avatarUri,
          avatarMotionUri: created.avatarMotionUri ?? draft.avatarMotionUri ?? null,
          avatarMotionFrameStyle:
            created.avatarMotionFrameStyle ?? draft.avatarMotionFrameStyle ?? null,
          description: resolved.description,
          instructionsState,
          model: created.model ?? draft.model,
          mode: resolved.mode,
          toolApprovalMode: resolved.toolApprovalMode,
          mcpServerNames,
          skillNames,
          usedFallback,
        },
      };
    },
    [
      agentAutoConfigure,
      bindableServers,
      bindableSkills,
      createAgent,
      formatApprovalLabel,
      formatModeLabel,
      hasAvailableSkills,
      onAvatarSaveFailed,
      replaceAgentSkills,
      replaceAgentToolBindings,
      setAgentAvatar,
    ],
  );

  return {
    cancel,
    progress,
    start,
  };
}

/**
 * Holds `true` when `active` enters `true` and settles back to `false` after
 * `durationMs`, keeping animation completion timers out of feature screen files.
 */
export function useCelebrationHold(
  active: boolean,
  durationMs = DEFAULT_CELEBRATION_HOLD_MS,
): boolean {
  const [hold, setHold] = useState(() => ({
    wasActive: active,
    isCelebrating: active,
  }));

  if (active && !hold.wasActive) {
    setHold({ wasActive: true, isCelebrating: true });
  } else if (!active && hold.wasActive) {
    setHold({ wasActive: false, isCelebrating: false });
  }

  useEffect(() => {
    if (!hold.isCelebrating) return;
    const timer = setTimeout(() => {
      setHold((current) =>
        current.isCelebrating ? { ...current, isCelebrating: false } : current,
      );
    }, durationMs);
    return () => clearTimeout(timer);
  }, [durationMs, hold.isCelebrating]);

  return hold.isCelebrating;
}
