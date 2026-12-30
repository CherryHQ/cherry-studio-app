import { nearestThinkingOption } from '@cherrystudio/universal/ai/reasoning';
import type { ReasoningEffortOption } from '@cherrystudio/universal/types/aiSdk';

import {
  REMOTE_REASONING_EFFORT_OPTIONS,
  type RemoteAgentDetail,
  type RemoteAgentPermissionMode,
  type RemoteAgentType,
  type RemoteEffortCatalog,
  type RemoteEffortOption,
  type RemoteEffortSelection,
} from '@/shared/contracts/remoteAgent';

import type { AgentSummary } from '../contracts';

export type RemoteAgentControlCapabilities = {
  supportsDraftEffort: boolean;
  supportsAgentLevelEffort: boolean;
  supportsAgentServiceTier: boolean;
  supportsResetToCliDefault: boolean;
};

/**
 * Single authoritative capability matrix for built-in vs local remote agents, matching Desktop
 * `#30708` (`agent.sessions.create` and `agent.agents.updateControls` validation rules).
 */
export function getRemoteAgentControlCapabilities(
  agentType: RemoteAgentType | undefined,
): RemoteAgentControlCapabilities {
  const isLocal = agentType === 'local';
  const isBuiltin = agentType !== undefined && !isLocal;
  return {
    supportsDraftEffort: isLocal,
    supportsAgentLevelEffort: isBuiltin,
    supportsAgentServiceTier: isBuiltin,
    supportsResetToCliDefault: isLocal,
  };
}

export function isFullAccessPermissionMode(
  mode: RemoteAgentPermissionMode | string | undefined,
): boolean {
  return mode === 'bypassPermissions';
}

/**
 * Resolves a valid effort value against a model's advertised effort catalog, preserving exact
 * matches and clamping to the nearest standard thinking level when switching models.
 */
export function resolveRemoteEffortSelection(
  catalog: RemoteEffortCatalog | undefined,
  preferred?: string,
): string | undefined {
  if (!catalog || catalog.options.length === 0) return undefined;
  const values = catalog.options.map((option) => option.value);
  if (preferred && values.includes(preferred)) return preferred;

  if (preferred) {
    const canonicalizeEffort = (token: string) => {
      const lower = token.trim().toLowerCase();
      return lower === 'off' ? 'none' : lower;
    };
    const normalized = preferred.trim().toLowerCase();
    const caseMatch = values.find((value) => value.trim().toLowerCase() === normalized);
    if (caseMatch) return caseMatch;
    const canonical = canonicalizeEffort(preferred);
    const canonicalMatch = values.find((value) => canonicalizeEffort(value) === canonical);
    if (canonicalMatch) return canonicalMatch;
    if ((REMOTE_REASONING_EFFORT_OPTIONS as readonly string[]).includes(canonical)) {
      const canonicalToOriginal = new Map<ReasoningEffortOption, string>();
      for (const value of values) {
        const mapped = canonicalizeEffort(value);
        if (
          (REMOTE_REASONING_EFFORT_OPTIONS as readonly string[]).includes(mapped) &&
          !canonicalToOriginal.has(mapped as ReasoningEffortOption)
        ) {
          canonicalToOriginal.set(mapped as ReasoningEffortOption, value);
        }
      }
      const nearest = nearestThinkingOption(canonical as ReasoningEffortOption, [
        ...canonicalToOriginal.keys(),
      ]);
      if (nearest) {
        const matched = canonicalToOriginal.get(nearest);
        if (matched) return matched;
      }
    }
  }

  if (catalog.defaultValue && values.includes(catalog.defaultValue)) return catalog.defaultValue;
  return values.includes('default') ? 'default' : values[0];
}

export function buildDraftEffortSelection(
  catalog: RemoteEffortCatalog | undefined,
  value: string | undefined,
  modelId?: string,
): RemoteEffortSelection | undefined {
  if (!catalog || catalog.options.length <= 1) return undefined;
  const resolved = resolveRemoteEffortSelection(catalog, value);
  if (!resolved) return undefined;
  return {
    ...(catalog.controlId ? { controlId: catalog.controlId } : {}),
    value: resolved,
    ...(modelId ? { modelId } : {}),
  };
}

export function normalizeRemoteEffortOptions(
  options: readonly RemoteEffortOption[],
): readonly RemoteEffortOption[] {
  const seen = new Set<string>();
  return options.filter((option) => {
    const key = option.value.trim();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Builds a read-only `RemoteAgentDetail` projection from a cached `AgentSummary` when connected
 * to a desktop that does not support `agent.agents.get`.
 */
export function buildFallbackRemoteAgentDetail(agent: AgentSummary): RemoteAgentDetail {
  const model =
    agent.modelIdentity && agent.modelName
      ? {
          providerId: agent.modelIdentity.providerId,
          modelId: agent.modelIdentity.modelId,
          name: agent.modelName,
          ...(agent.modelSource ? { source: agent.modelSource } : {}),
          ...(agent.modelIconId ? { iconModelId: agent.modelIconId } : {}),
          ...(agent.modelProviderIconHint ? { providerIconHint: agent.modelProviderIconHint } : {}),
        }
      : null;

  return {
    id: agent.id,
    agentType: agent.agentType ?? 'local',
    name: agent.name,
    ...(agent.emoji ? { emoji: agent.emoji } : {}),
    ...(agent.remoteAvatar ? { avatar: agent.remoteAvatar } : {}),
    ...(agent.presetId ? { presetId: agent.presetId } : {}),
    model,
    modelDefaultKind: agent.modelDefaultKind ?? (model ? 'explicit' : 'unconfigured'),
    permission: {
      status: 'unavailable',
      ...(agent.permissionMode ? { currentMode: agent.permissionMode } : {}),
      options: [],
    },
  };
}
