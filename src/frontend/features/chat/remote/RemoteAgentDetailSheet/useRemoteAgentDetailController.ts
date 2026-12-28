import { useToast } from '@cherrystudio/ui/components';
import { useCallback, useMemo, useState } from 'react';
import { Keyboard } from 'react-native';

import type { AgentSummary } from '@/frontend/appShell/conversation';
import {
  getRemoteAgentControlCapabilities,
  isFullAccessPermissionMode,
  useRemoteAgentDetail,
} from '@/frontend/appShell/conversation/remote';
import { useI18n } from '@/frontend/i18n';
import {
  REMOTE_SERVICE_TIERS,
  type RemoteAgentControlsPatch,
  type RemoteAgentPermissionMode,
  type RemoteModelOption,
  type RemoteReasoningEffortOption,
  type RemoteServiceTier,
} from '@/shared/contracts/remoteAgent';

import {
  dedupeRemotePermissionOptions,
  getRemotePermissionModeDescription,
  getRemotePermissionModeLabel,
  getRemoteReasoningEffortChoices,
  getRemoteReasoningEffortLabel,
  getRemoteServiceTierLabel,
} from '../remoteControlsPresentation';
import { useConfirmRemoteRiskAction } from '../useConfirmRemoteRiskAction';

export type RemoteAgentDetailSubSheet = 'model' | 'permission' | 'effort' | 'serviceTier' | null;

/**
 * Co-located controller hook for `RemoteAgentDetailSheet`: owns sub-sheet state, mutation
 * orchestration, destructive permission confirmation, and derived presentation metadata.
 */
export function useRemoteAgentDetailController({
  agent,
  sessionId,
  open,
  onPrepareControls,
  isPreparingControls,
}: {
  agent: AgentSummary;
  sessionId?: string;
  open: boolean;
  onPrepareControls?: () => Promise<void>;
  isPreparingControls: boolean;
}) {
  const { t } = useI18n();
  const { toast } = useToast();
  const confirmRisk = useConfirmRemoteRiskAction();
  const [rawSubSheet, setRawSubSheet] = useState<RemoteAgentDetailSubSheet>(null);
  const activeSubSheet = open ? rawSubSheet : null;

  const { detail, supported, canEdit, isLoading, isError, refetch, updateControls } =
    useRemoteAgentDetail(agent, sessionId, open);

  const capabilities = getRemoteAgentControlCapabilities(detail?.agentType);
  const currentModel = detail?.model ?? null;
  const currentModelSelection = useMemo(
    () =>
      currentModel
        ? { providerId: currentModel.providerId, modelId: currentModel.modelId }
        : undefined,
    [currentModel],
  );
  const permission = detail?.permission;
  const permissionOptions = useMemo(
    () =>
      permission ? dedupeRemotePermissionOptions(permission.options, permission.currentValue) : [],
    [permission],
  );
  const currentPermissionOption = useMemo(
    () =>
      permission
        ? (permissionOptions.find(
            (option) =>
              (permission.currentValue && option.value === permission.currentValue) ||
              (permission.currentMode && option.mode === permission.currentMode),
          ) ??
          (permission.currentMode
            ? permissionOptions.find((option) => option.mode === permission.currentMode)
            : undefined))
        : undefined,
    [permission, permissionOptions],
  );
  const reasoningEffortChoices = useMemo(() => getRemoteReasoningEffortChoices(t), [t]);
  const serviceTierChoices = useMemo(
    () =>
      REMOTE_SERVICE_TIERS.map((tier) => ({
        label: getRemoteServiceTierLabel(tier, t),
        value: tier,
      })),
    [t],
  );
  const permissionPickerOptions = useMemo(
    () =>
      permissionOptions.map((option) => ({
        description: getRemotePermissionModeDescription(option.mode, t, option.description),
        label: getRemotePermissionModeLabel(option.mode, t, option.name),
        value: option.mode,
      })),
    [permissionOptions, t],
  );

  const openSubSheet = useCallback((sheet: Exclude<RemoteAgentDetailSubSheet, null>) => {
    Keyboard.dismiss();
    setRawSubSheet(sheet);
  }, []);

  const closeSubSheet = useCallback(() => {
    setRawSubSheet(null);
  }, []);

  const applyControlsUpdate = useCallback(
    async (patch: Omit<RemoteAgentControlsPatch, 'agentId'>) => {
      try {
        await updateControls(patch);
      } catch {
        toast.show({ label: t('remoteAgent.controls.updateFailed'), variant: 'danger' });
      }
    },
    [t, toast, updateControls],
  );

  const handleModelSelect = useCallback(
    (model: RemoteModelOption) => {
      setRawSubSheet(null);
      if (
        currentModel &&
        currentModel.providerId === model.providerId &&
        currentModel.modelId === model.modelId
      ) {
        return;
      }
      void applyControlsUpdate({
        model: { providerId: model.providerId, modelId: model.modelId },
      });
    },
    [applyControlsUpdate, currentModel],
  );

  const handleResetToCliDefault = useCallback(() => {
    void applyControlsUpdate({ model: null });
  }, [applyControlsUpdate]);

  const handlePermissionSelect = useCallback(
    (mode: RemoteAgentPermissionMode) => {
      if (!permission || mode === permission.currentMode) return;
      const option = permissionOptions.find((item) => item.mode === mode);
      const needsConfirmation =
        option?.requiresConfirmation === true || isFullAccessPermissionMode(mode);
      const patch: Omit<RemoteAgentControlsPatch, 'agentId'> = {
        permissionMode: mode,
        ...(sessionId ? { sessionId } : {}),
      };
      if (needsConfirmation) {
        confirmRisk({
          description: t('remoteAgent.permission.fullAccessConfirmDescription'),
          onConfirm: () => applyControlsUpdate({ ...patch, confirmedFullAccess: true }),
          title: t('remoteAgent.permission.fullAccessConfirmTitle'),
        });
        return;
      }
      void applyControlsUpdate(patch);
    },
    [applyControlsUpdate, confirmRisk, permission, permissionOptions, sessionId, t],
  );

  const effectiveReasoningEffort: RemoteReasoningEffortOption =
    detail?.reasoningEffort ?? 'default';
  const handleReasoningEffortSelect = useCallback(
    (value: RemoteReasoningEffortOption) => {
      if (!capabilities.supportsAgentLevelEffort || value === effectiveReasoningEffort) return;
      void applyControlsUpdate({
        reasoningEffort: value,
        ...(currentModelSelection ? { reasoningValidationModel: currentModelSelection } : {}),
      });
    },
    [
      applyControlsUpdate,
      capabilities.supportsAgentLevelEffort,
      currentModelSelection,
      effectiveReasoningEffort,
    ],
  );

  const currentServiceTier = detail?.serviceTier;
  const handleServiceTierSelect = useCallback(
    (tier: RemoteServiceTier) => {
      if (
        !capabilities.supportsAgentServiceTier ||
        !currentServiceTier ||
        tier === currentServiceTier
      ) {
        return;
      }
      void applyControlsUpdate({ serviceTier: tier });
    },
    [applyControlsUpdate, capabilities.supportsAgentServiceTier, currentServiceTier],
  );

  const handlePrepareControls = useCallback(async () => {
    if (!onPrepareControls || isPreparingControls) return;
    await onPrepareControls();
    await refetch();
  }, [isPreparingControls, onPrepareControls, refetch]);

  const showPermissionRow = Boolean(
    permission && (supported || permission.currentMode !== undefined),
  );
  const currentPermissionMode = permission?.currentMode;
  const currentPermissionLabel = currentPermissionMode
    ? getRemotePermissionModeLabel(currentPermissionMode, t, currentPermissionOption?.name)
    : (currentPermissionOption?.name ?? permission?.currentValue);
  const currentPermissionDescription = currentPermissionMode
    ? getRemotePermissionModeDescription(
        currentPermissionMode,
        t,
        currentPermissionOption?.description,
      )
    : currentPermissionOption?.description;

  const showResetToCliDefault = Boolean(
    canEdit && capabilities.supportsResetToCliDefault && currentModel !== null,
  );
  const showReasoningEffortRow = Boolean(
    capabilities.supportsAgentLevelEffort && (supported || detail?.reasoningEffort !== undefined),
  );
  const showServiceTierRow = Boolean(
    capabilities.supportsAgentServiceTier && detail?.serviceTier !== undefined,
  );

  const modelDisplayValue = currentModel
    ? currentModel.name
    : detail?.modelDefaultKind === 'native-default'
      ? t('remoteAgent.detail.cliDefaultModel')
      : t('agent.model.none');
  const currentEffortLabel = showReasoningEffortRow
    ? getRemoteReasoningEffortLabel(effectiveReasoningEffort, t)
    : undefined;
  const currentServiceTierLabel = showServiceTierRow
    ? getRemoteServiceTierLabel(detail!.serviceTier!, t)
    : undefined;

  return {
    activeSubSheet,
    canEdit,
    closeSubSheet,
    currentEffortLabel,
    currentModel,
    currentModelSelection,
    currentPermissionDescription,
    currentPermissionLabel,
    currentServiceTierLabel,
    detail,
    effectiveReasoningEffort,
    handleModelSelect,
    handlePermissionSelect,
    handlePrepareControls,
    handleReasoningEffortSelect,
    handleResetToCliDefault,
    handleServiceTierSelect,
    isError,
    isLoading,
    modelDisplayValue,
    openSubSheet,
    permission,
    permissionOptions,
    permissionPickerOptions,
    reasoningEffortChoices,
    refetch,
    serviceTierChoices,
    showPermissionRow,
    showReasoningEffortRow,
    showResetToCliDefault,
    showServiceTierRow,
    supported,
  };
}
