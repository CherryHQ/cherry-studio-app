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
  DEFAULT_AGENT_MODE,
  DEFAULT_AGENT_TOOL_APPROVAL_MODE,
} from '@/shared/data/types/agent';
import { isCreateAgentAvatarLiteral } from '@/shared/data/types/agentAvatar';
import type { McpServer } from '@/shared/data/types/mcpServer';
import type { Model, UniqueModelId } from '@/shared/data/types/model';
import type { SkillListItem } from '@/shared/data/types/skill';
import { isAgentModelCompatible } from '@/shared/utils/modelPurpose';

import { useAgentMutations } from './useAgents';
import { useAgentToolBindingMutations } from './useAgentToolBindings';

const logger = loggerService.withContext('useAgentAutoCreate');
const DEFAULT_CELEBRATION_HOLD_MS = 3500;

export type AgentCreateDraft = {
  avatar: string | null;
  avatarUri: string | null;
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
  avatar: string | null;
  avatarUri: string | null;
  description: string;
  instructionsState: 'generated' | 'filled' | 'empty';
  model: UniqueModelId | null;
  mode: AgentMode;
  toolApprovalMode: AgentToolApprovalMode;
  /** null indicates a failed write. Empty arrays mean no bindings were selected. */
  mcpServerNames: string[] | null;
  skillNames: string[] | null;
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
  return progress.tools.done && hasAvailableSkills ? 'skills' : 'tools';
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
  const activeRun = useRef<{ controller: AbortController; saving: boolean } | null>(null);

  useEffect(() => {
    return () => {
      activeRun.current?.controller.abort();
      activeRun.current = null;
    };
  }, []);

  const cancel = useCallback(() => {
    const run = activeRun.current;
    // Only generation is abortable. Once the create request starts it may already have written.
    if (!run || run.saving) return false;
    activeRun.current = null;
    run.controller.abort();
    setProgress((current) => ({ ...current, phase: 'idle' }));
    return true;
  }, []);

  const start = useCallback(
    async (
      draft: Omit<AgentCreateDraft, 'model'> & { model: Model | null },
    ): Promise<AgentAutoCreateResult> => {
      const trimmedName = draft.name.trim();
      const trimmedPurpose = draft.purpose.trim();
      if (!trimmedName) {
        return { status: 'save-failed' };
      }

      if (activeRun.current) return { status: 'cancelled' };
      const run = { controller: new AbortController(), saving: false };
      activeRun.current = run;

      setProgress(createInitialProgress(hasAvailableSkills));

      const catalogs = {
        mcpServers: bindableServers.map(({ id, name }) => ({ id, name })),
        skills: bindableSkills.map(({ id, name, description }) => ({ id, name, description })),
      };

      // The user chose the model. An automatically suggested mode must work with it.
      const compatibleMode = (mode: AgentMode) =>
        draft.model && !isAgentModelCompatible(mode, draft.model) ? DEFAULT_AGENT_MODE : mode;
      const applyStreamProgress = (streamProgress: AgentAutoConfigureProgress) => {
        if (activeRun.current !== run || run.saving) return;
        const toolNames = resolveNames(catalogs.mcpServers, streamProgress.tools.mcpServerIds);
        const mode = streamProgress.tools.mode && compatibleMode(streamProgress.tools.mode);
        const modeLabel = mode && formatModeLabel ? formatModeLabel(mode) : mode;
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
            signal: run.controller.signal,
            onProgress: applyStreamProgress,
          },
        );
      } catch (error) {
        if (activeRun.current !== run) return { status: 'cancelled' };
        logger.warn('Auto-configure module threw unexpectedly, using fallback defaults', { error });
        generatedResult = { status: 'fallback', reason: 'failed' };
      }

      if (activeRun.current !== run) return { status: 'cancelled' };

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

      const mode = compatibleMode(resolved.mode);
      const modeLabel = formatModeLabel ? formatModeLabel(mode) : mode;
      const approvalLabel = formatApprovalLabel
        ? formatApprovalLabel(resolved.toolApprovalMode)
        : resolved.toolApprovalMode;

      run.saving = true;
      setProgress((current) => ({
        ...current,
        phase: 'saving',
        prompt: resolved.instructions,
        promptDone: true,
        toolsDone: true,
        toolPicks: [
          ...resolveNames(catalogs.mcpServers, resolved.mcpServerIds),
          ...(modeLabel ? [modeLabel] : []),
          ...(approvalLabel ? [approvalLabel] : []),
        ],
        skillsDone: true,
        skillPicks: resolveNames(catalogs.skills, resolved.skillIds),
        savingDone: false,
      }));

      let created;
      try {
        created = await createAgent({
          ...(!draft.avatarUri && isCreateAgentAvatarLiteral(draft.avatar)
            ? { avatar: draft.avatar }
            : {}),
          instructions: resolved.instructions,
          mode,
          ...(draft.model ? { model: draft.model.id } : {}),
          name: trimmedName,
          toolApprovalMode: resolved.toolApprovalMode,
        });
      } catch (error) {
        logger.error('Failed to persist auto-created agent', error as Error);
        if (activeRun.current !== run) return { status: 'cancelled' };
        activeRun.current = null;
        setProgress((current) => ({ ...current, phase: 'idle' }));
        return { status: 'save-failed' };
      }

      if (draft.avatarUri) {
        try {
          created = await setAgentAvatar(created.id, draft.avatarUri);
        } catch (error) {
          logger.warn('Failed to upload avatar for auto-created agent', {
            agentId: created.id,
            error,
          });
          if (activeRun.current === run) onAvatarSaveFailed?.();
        }
      }

      let mcpServerNames: string[] | null = [];
      if (resolved.mcpServerIds.length > 0) {
        try {
          const { items } = await replaceAgentToolBindings(
            created.id,
            resolved.mcpServerIds.map((serverId) => ({
              approval: 'ask',
              enabled: true,
              serverId,
              source: 'mcp',
            })),
          );
          mcpServerNames = resolveNames(
            catalogs.mcpServers,
            items.filter((item) => item.enabled).map((item) => item.serverId),
          );
        } catch (error) {
          mcpServerNames = null;
          logger.warn('Failed to bind MCP servers for auto-created agent', {
            agentId: created.id,
            error,
          });
        }
      }

      let skillNames: string[] | null = [];
      if (resolved.skillIds.length > 0) {
        try {
          const { items } = await replaceAgentSkills(
            created.id,
            resolved.skillIds.map((skillId) => ({
              isEnabled: true,
              skillId,
            })),
          );
          skillNames = resolveNames(
            catalogs.skills,
            items.filter((item) => item.isEnabled).map((item) => item.skillId),
          );
        } catch (error) {
          skillNames = null;
          logger.warn('Failed to bind skills for auto-created agent', {
            agentId: created.id,
            error,
          });
        }
      }

      if (activeRun.current !== run) return { status: 'cancelled' };
      activeRun.current = null;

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
          avatar: created.avatar,
          avatarUri: created.avatarUri,
          description: resolved.description,
          instructionsState,
          model: created.model,
          mode: created.mode,
          toolApprovalMode: created.toolApprovalMode,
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
