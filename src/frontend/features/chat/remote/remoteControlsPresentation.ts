import type { AgentSummary } from '@/frontend/appShell/conversation';
import {
  type ConversationDraft,
  getRemoteAgentControlCapabilities,
  type RemoteConversationSnapshot,
  normalizeRemoteEffortOptions,
  resolveRemoteEffortSelection,
} from '@/frontend/appShell/conversation/remote';
import type { ModelPickerBadge } from '@/frontend/components/ModelPicker';
import type { TextKey, Translate } from '@/frontend/i18n';
import {
  REMOTE_REASONING_EFFORT_OPTIONS,
  type RemoteAgentPermissionMode,
  type RemoteEffortCatalog,
  type RemoteEffortOption,
  type RemoteModelCapability,
  type RemoteModelOption,
  type RemoteModelSelection,
  type RemotePermissionOption,
  type RemoteReasoningEffortOption,
  type RemoteServiceTier,
  type RemoteSessionControls,
} from '@/shared/contracts/remoteAgent';

import type { RemoteModelDisplayIdentity } from './remoteModelDisplay';

const EFFORT_LABEL_KEYS: Readonly<Record<string, TextKey>> = {
  default: 'chat.reasoning.default',
  none: 'chat.reasoning.off',
  off: 'chat.reasoning.off',
  minimal: 'chat.reasoning.minimal',
  low: 'chat.reasoning.low',
  medium: 'chat.reasoning.medium',
  high: 'chat.reasoning.high',
  xhigh: 'chat.reasoning.xhigh',
  max: 'chat.reasoning.max',
  ultra: 'chat.reasoning.ultra',
  auto: 'chat.reasoning.auto',
};

const PERMISSION_MODE_LABEL_KEYS: Record<RemoteAgentPermissionMode, TextKey> = {
  default: 'remoteAgent.permission.mode.default.label',
  plan: 'remoteAgent.permission.mode.plan.label',
  acceptEdits: 'remoteAgent.permission.mode.acceptEdits.label',
  auto: 'remoteAgent.permission.mode.auto.label',
  bypassPermissions: 'remoteAgent.permission.mode.bypassPermissions.label',
};

const PERMISSION_MODE_DESCRIPTION_KEYS: Record<RemoteAgentPermissionMode, TextKey> = {
  default: 'remoteAgent.permission.mode.default.description',
  plan: 'remoteAgent.permission.mode.plan.description',
  acceptEdits: 'remoteAgent.permission.mode.acceptEdits.description',
  auto: 'remoteAgent.permission.mode.auto.description',
  bypassPermissions: 'remoteAgent.permission.mode.bypassPermissions.description',
};

const SERVICE_TIER_LABEL_KEYS: Record<RemoteServiceTier, TextKey> = {
  standard: 'remoteAgent.serviceTier.standard',
  auto: 'remoteAgent.serviceTier.auto',
  fast: 'remoteAgent.serviceTier.fast',
  flex: 'remoteAgent.serviceTier.flex',
};

export function getRemoteEffortLabel(
  option: Pick<RemoteEffortOption, 'value'> & { name?: string },
  t: Translate,
): string {
  const key = EFFORT_LABEL_KEYS[option.value.trim().toLowerCase()];
  if (key) return t(key);
  return option.name?.trim() || option.value;
}

export function getRemoteReasoningEffortLabel(
  effort: RemoteReasoningEffortOption,
  t: Translate,
): string {
  return getRemoteEffortLabel({ value: effort }, t);
}

export function getRemoteReasoningEffortChoices(t: Translate) {
  return REMOTE_REASONING_EFFORT_OPTIONS.map((value) => ({
    label: getRemoteReasoningEffortLabel(value, t),
    value,
  }));
}

export function getRemotePermissionModeLabel(
  mode: RemoteAgentPermissionMode,
  t: Translate,
  override?: string,
): string {
  const trimmed = override?.trim();
  if (trimmed) return trimmed;
  return t(PERMISSION_MODE_LABEL_KEYS[mode]);
}

export function getRemotePermissionModeDescription(
  mode: RemoteAgentPermissionMode,
  t: Translate,
  override?: string,
): string {
  const trimmed = override?.trim();
  if (trimmed) return trimmed;
  return t(PERMISSION_MODE_DESCRIPTION_KEYS[mode]);
}

export function getRemoteServiceTierLabel(tier: RemoteServiceTier, t: Translate): string {
  return t(SERVICE_TIER_LABEL_KEYS[tier]);
}

export function getRemoteModelPickerBadges(
  capabilities: readonly RemoteModelCapability[] | undefined,
): ModelPickerBadge[] | undefined {
  if (!capabilities?.length) return undefined;
  const badges: ModelPickerBadge[] = [];
  if (capabilities.includes('image-recognition')) badges.push('vision');
  return badges.length ? badges : undefined;
}

export type RemoteCanonicalPermissionOption = RemotePermissionOption & {
  mode: RemoteAgentPermissionMode;
};

/**
 * Collapses permission options by canonical mode so the single-choice sheet has unique keys even
 * when an ACP adapter advertises multiple native aliases for the same canonical mode.
 */
export function dedupeRemotePermissionOptions(
  options: readonly RemotePermissionOption[],
  currentValue?: string,
): readonly RemoteCanonicalPermissionOption[] {
  const byMode = new Map<RemoteAgentPermissionMode, RemoteCanonicalPermissionOption>();
  for (const option of options) {
    if (!option.mode) continue;
    const typed: RemoteCanonicalPermissionOption = { ...option, mode: option.mode };
    const existing = byMode.get(typed.mode);
    if (!existing || (currentValue && typed.value === currentValue)) {
      byMode.set(typed.mode, typed);
    }
  }
  return Array.from(byMode.values());
}

export type RemoteComposerModelState = {
  canSelect: boolean;
  disabled: boolean;
  identity?: RemoteModelSelection;
  name?: string;
  displayModel?: RemoteModelDisplayIdentity;
};

export function resolveRemoteComposerModelState({
  existing,
  agent,
  selectedModel,
  boundTargetModel,
  hasBoundTarget,
  draftCanSelect,
  draftDisabled,
  controls,
  setSessionModel,
  isUpdatingModel,
}: {
  existing: boolean;
  agent?: AgentSummary;
  selectedModel?: RemoteModelOption;
  boundTargetModel?: RemoteModelSelection;
  hasBoundTarget: boolean;
  draftCanSelect: boolean;
  draftDisabled: boolean;
  controls?: RemoteSessionControls;
  setSessionModel?: RemoteConversationSnapshot['actions']['setModel'];
  isUpdatingModel: boolean;
}): RemoteComposerModelState {
  if (existing) {
    const current = controls?.model ?? undefined;
    const identity = current
      ? { providerId: current.providerId, modelId: current.modelId }
      : agent?.modelIdentity;
    const name = current?.name ?? agent?.modelName ?? undefined;
    const displayModel: RemoteModelDisplayIdentity | undefined = current
      ? {
          providerId: current.providerId,
          modelId: current.modelId,
          name: current.name,
          ...(current.source ? { source: current.source } : {}),
          ...(current.iconModelId ? { iconModelId: current.iconModelId } : {}),
          ...(current.providerIconHint ? { providerIconHint: current.providerIconHint } : {}),
        }
      : identity && name
        ? {
            ...identity,
            name,
            ...(agent?.modelSource ? { source: agent.modelSource } : {}),
            ...(agent?.modelIconId ? { iconModelId: agent.modelIconId } : {}),
            ...(agent?.modelProviderIconHint
              ? { providerIconHint: agent.modelProviderIconHint }
              : {}),
          }
        : undefined;
    const canSelect =
      Boolean(setSessionModel) &&
      Boolean(controls) &&
      controls?.localState !== 'unavailable' &&
      (controls?.modelSelection === undefined || controls.modelSelection === 'selectable');
    const disabled =
      !setSessionModel || setSessionModel.availability.state !== 'enabled' || isUpdatingModel;
    return { canSelect, disabled, identity, name, displayModel };
  }

  const identity = (hasBoundTarget ? boundTargetModel : selectedModel) ?? agent?.modelIdentity;
  const name =
    hasBoundTarget && boundTargetModel
      ? boundTargetModel.modelId === selectedModel?.modelId &&
        boundTargetModel.providerId === selectedModel?.providerId
        ? selectedModel.name
        : boundTargetModel.modelId
      : hasBoundTarget
        ? (agent?.modelName ?? undefined)
        : (selectedModel?.name ?? agent?.modelName ?? undefined);
  const matchesSelected = Boolean(
    identity &&
    selectedModel &&
    selectedModel.providerId === identity.providerId &&
    selectedModel.modelId === identity.modelId,
  );
  const matchesAgent = Boolean(
    identity &&
    agent?.modelIdentity &&
    agent.modelIdentity.providerId === identity.providerId &&
    agent.modelIdentity.modelId === identity.modelId,
  );
  const displayModel: RemoteModelDisplayIdentity | undefined =
    identity && name
      ? {
          providerId: identity.providerId,
          modelId: identity.modelId,
          name,
          ...(matchesSelected && selectedModel?.source
            ? { source: selectedModel.source }
            : matchesAgent && agent?.modelSource
              ? { source: agent.modelSource }
              : {}),
          ...(matchesSelected && selectedModel?.iconModelId
            ? { iconModelId: selectedModel.iconModelId }
            : matchesAgent && agent?.modelIconId
              ? { iconModelId: agent.modelIconId }
              : {}),
          ...(matchesSelected && selectedModel?.providerIconHint
            ? { providerIconHint: selectedModel.providerIconHint }
            : matchesAgent && agent?.modelProviderIconHint
              ? { providerIconHint: agent.modelProviderIconHint }
              : {}),
        }
      : undefined;

  return {
    canSelect: draftCanSelect,
    disabled: draftDisabled,
    identity,
    name,
    displayModel,
  };
}

export type RemoteComposerEffortState = {
  options: readonly RemoteEffortOption[];
  value: string;
  enabled: boolean;
  selectionScope: string;
};

export function resolveRemoteComposerEffortState({
  existing,
  agentId,
  agentType,
  sessionScopeKey,
  selectedModel,
  draftState,
  draftEffortCatalog,
  draftEffortValue,
  draftDisabled,
  controls,
  setSessionEffort,
  pendingEffort,
}: {
  existing: boolean;
  agentId?: string;
  agentType?: AgentSummary['agentType'];
  sessionScopeKey: string;
  selectedModel?: RemoteModelOption;
  draftState?: ReturnType<ConversationDraft['state']['getSnapshot']>;
  draftEffortCatalog?: RemoteEffortCatalog;
  draftEffortValue?: string;
  draftDisabled: boolean;
  controls?: RemoteSessionControls;
  setSessionEffort?: RemoteConversationSnapshot['actions']['setEffort'];
  pendingEffort?: { controlId: string; value: string };
}): RemoteComposerEffortState | undefined {
  if (existing) {
    const effort = controls?.effort;
    const options = normalizeRemoteEffortOptions(effort?.options ?? []);
    if (!effort || options.length <= 1) return undefined;
    const candidate =
      pendingEffort && pendingEffort.controlId === effort.controlId
        ? pendingEffort.value
        : effort.currentValue;
    const value = options.some((option) => option.value === candidate)
      ? candidate
      : options[0]!.value;
    const runtimeBlocked =
      controls?.localState === 'connecting' || controls?.localState === 'unavailable';
    const enabled =
      Boolean(setSessionEffort) &&
      setSessionEffort!.availability.state === 'enabled' &&
      !runtimeBlocked &&
      !pendingEffort;
    return {
      options,
      value,
      enabled,
      selectionScope: JSON.stringify([
        'session',
        sessionScopeKey,
        effort.controlId,
        effort.modelId ?? '',
      ]),
    };
  }

  if (
    !getRemoteAgentControlCapabilities(agentType).supportsDraftEffort ||
    draftState?.agentControls === false ||
    !draftEffortCatalog
  ) {
    return undefined;
  }
  const options = normalizeRemoteEffortOptions(draftEffortCatalog.options);
  if (options.length <= 1) return undefined;
  const value =
    resolveRemoteEffortSelection({ ...draftEffortCatalog, options }, draftEffortValue) ??
    options[0]!.value;
  return {
    options,
    value,
    enabled: !draftDisabled,
    selectionScope: JSON.stringify([
      'draft',
      agentId ?? '',
      selectedModel?.providerId ?? '',
      selectedModel?.modelId ?? '',
    ]),
  };
}
