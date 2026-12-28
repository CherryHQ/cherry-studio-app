import {
  BottomSheet,
  ContentState,
  OptionPickerBottomSheet,
  Profile,
  Section,
  Typography,
  useAlert,
  useToast,
} from '@cherrystudio/ui/components';
import { Inline, StateRegion, avatarMetrics } from '@cherrystudio/ui/layout';
import { useCallback, useMemo, useState } from 'react';
import { Keyboard } from 'react-native';

import type { AgentSummary } from '@/frontend/appShell/conversation';
import {
  isFullAccessPermissionMode,
  useRemoteAgentDetail,
} from '@/frontend/appShell/conversation/remote';
import { AgentAvatar } from '@/frontend/components/Avatar';
import { ModelPickerIcon } from '@/frontend/components/ModelPicker';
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
import { resolveRemoteModelAvatarProps } from '../remoteModelDisplay';
import { RemoteModelPicker } from '../RemoteModelPicker';

type ActiveSubSheet = 'model' | 'permission' | 'effort' | 'serviceTier' | null;

export type RemoteAgentDetailSheetProps = {
  agent: AgentSummary;
  agentAvatarUri?: string;
  sessionId?: string;
  open: boolean;
  onClose: () => void;
  onClosed?: () => void;
  onPrepareControls?: () => Promise<void>;
  onSwitchAgent?: () => void;
  isPreparingControls?: boolean;
};

/**
 * Read-only Agent profile sheet with editable Desktop Agent-level controls (default model,
 * approval policy, built-in reasoning effort, and service tier), aligned with Mobile's local
 * Agent detail/editor sheets and Desktop PR #30708.
 */
export function RemoteAgentDetailSheet({
  agent,
  agentAvatarUri,
  sessionId,
  open,
  onClose,
  onClosed,
  onPrepareControls,
  onSwitchAgent,
  isPreparingControls = false,
}: RemoteAgentDetailSheetProps) {
  const { t } = useI18n();
  const { alert } = useAlert();
  const { toast } = useToast();
  const [activeSubSheet, setActiveSubSheet] = useState<ActiveSubSheet>(null);
  if (!open && activeSubSheet !== null) {
    setActiveSubSheet(null);
  }

  const { detail, supported, canEdit, isLoading, isError, refetch, updateControls } =
    useRemoteAgentDetail(agent, sessionId, open);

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
      setActiveSubSheet(null);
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
        alert.confirm({
          confirmLabel: t('agent.toolApproval.autoConfirmLabel'),
          description: t('remoteAgent.permission.fullAccessConfirmDescription'),
          onConfirm: () => applyControlsUpdate({ ...patch, confirmedFullAccess: true }),
          role: 'destructive',
          title: t('remoteAgent.permission.fullAccessConfirmTitle'),
        });
        return;
      }
      void applyControlsUpdate(patch);
    },
    [alert, applyControlsUpdate, permission, permissionOptions, sessionId, t],
  );

  const currentReasoningEffort = detail?.reasoningEffort;
  const handleReasoningEffortSelect = useCallback(
    (value: RemoteReasoningEffortOption) => {
      if (!currentReasoningEffort || value === currentReasoningEffort) return;
      void applyControlsUpdate({
        reasoningEffort: value,
        ...(currentModelSelection ? { reasoningValidationModel: currentModelSelection } : {}),
      });
    },
    [applyControlsUpdate, currentModelSelection, currentReasoningEffort],
  );

  const currentServiceTier = detail?.serviceTier;
  const handleServiceTierSelect = useCallback(
    (tier: RemoteServiceTier) => {
      if (!currentServiceTier || tier === currentServiceTier) return;
      void applyControlsUpdate({ serviceTier: tier });
    },
    [applyControlsUpdate, currentServiceTier],
  );

  const handlePrepareControls = useCallback(async () => {
    if (!onPrepareControls || isPreparingControls) return;
    await onPrepareControls();
    await refetch();
  }, [isPreparingControls, onPrepareControls, refetch]);

  if (!detail) return null;

  const runtimeSubtitle = detail.localRuntime?.presetName?.trim() || undefined;
  const description = detail.description?.trim() || undefined;
  const instructions = detail.instructions?.trim() || undefined;
  const modelDisplayValue = currentModel
    ? currentModel.name
    : detail.modelDefaultKind === 'native-default'
      ? t('remoteAgent.detail.cliDefaultModel')
      : t('agent.model.none');
  const modelIcon = currentModel ? (
    <ModelPickerIcon
      {...resolveRemoteModelAvatarProps(currentModel, agentAvatarUri)}
      size={avatarMetrics.control}
    />
  ) : undefined;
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
  const currentEffortLabel = detail.reasoningEffort
    ? getRemoteReasoningEffortLabel(detail.reasoningEffort, t)
    : undefined;
  const currentServiceTierLabel = detail.serviceTier
    ? getRemoteServiceTierLabel(detail.serviceTier, t)
    : undefined;

  return (
    <>
      <BottomSheet
        active={activeSubSheet === null}
        onClose={onClose}
        onClosed={onClosed}
        open={open}
        presentation="overlay"
        size="content"
        testID="remote-agent-detail-sheet"
        title={t('teamAgent.details')}
      >
        <Profile.Details>
          <Profile.Header>
            <AgentAvatar
              emoji={detail.emoji}
              name={detail.name}
              size={Profile.avatarSize}
              uri={agentAvatarUri}
              variant="detail"
            />
            <Profile.Identity>
              <Profile.Title>{detail.name}</Profile.Title>
              <Profile.Subtitle group={runtimeSubtitle} description={description} />
            </Profile.Identity>
          </Profile.Header>

          {isLoading ? (
            <StateRegion spacing="status">
              <ContentState.Loading accessibilityLabel={t('remoteAgent.loading')} />
            </StateRegion>
          ) : isError ? (
            <StateRegion spacing="group">
              <ContentState.Error
                title={t('remoteAgent.loadFailed')}
                primaryAction={{
                  children: t('common.retry'),
                  onPress: () => void refetch(),
                }}
              />
            </StateRegion>
          ) : null}

          <Section
            footer={
              showPermissionRow && permission?.status === 'available'
                ? currentPermissionDescription
                : undefined
            }
          >
            {canEdit ? (
              <Section.SelectItem
                label={t('agent.form.model')}
                onPress={() => {
                  Keyboard.dismiss();
                  setActiveSubSheet('model');
                }}
                testID="remote-agent-detail-model"
                value={modelDisplayValue}
                valueLeading={modelIcon}
              />
            ) : (
              <Section.Item
                label={t('agent.form.model')}
                testID="remote-agent-detail-model"
                trailing={
                  <Inline align="center" gap="tight" justify="end" size="compress">
                    {modelIcon}
                    <Typography.Body align="right" fit="compress" numberOfLines={1}>
                      {modelDisplayValue}
                    </Typography.Body>
                  </Inline>
                }
              />
            )}

            {showPermissionRow && permission ? (
              permission.status === 'connecting' || isPreparingControls ? (
                <Section.Item
                  label={t('agent.toolApproval.title')}
                  testID="remote-agent-detail-permission"
                  trailing={
                    <Typography.Compact align="right" tone="muted">
                      {t('remoteAgent.loading')}
                    </Typography.Compact>
                  }
                />
              ) : permission.status === 'unavailable' ? (
                <Section.Item
                  description={supported ? t('remoteAgent.permission.unavailableHint') : undefined}
                  label={t('agent.toolApproval.title')}
                  onPress={
                    onPrepareControls && canEdit ? () => void handlePrepareControls() : undefined
                  }
                  showChevron={Boolean(onPrepareControls && canEdit)}
                  testID="remote-agent-detail-permission"
                  trailing={
                    <Typography.Compact align="right" tone="muted">
                      {onPrepareControls && canEdit
                        ? t('remoteAgent.permission.loadModes')
                        : currentPermissionLabel}
                    </Typography.Compact>
                  }
                />
              ) : canEdit && permissionOptions.length > 1 ? (
                <Section.SelectItem
                  accessibilityHint={currentPermissionDescription}
                  label={t('agent.toolApproval.title')}
                  onPress={() => {
                    Keyboard.dismiss();
                    setActiveSubSheet('permission');
                  }}
                  testID="remote-agent-detail-permission"
                  value={currentPermissionLabel}
                />
              ) : (
                <Section.Item
                  label={t('agent.toolApproval.title')}
                  testID="remote-agent-detail-permission"
                  trailing={
                    <Typography.Body align="right" fit="compress" numberOfLines={1}>
                      {currentPermissionLabel}
                    </Typography.Body>
                  }
                />
              )
            ) : null}

            {detail.reasoningEffort !== undefined ? (
              canEdit ? (
                <Section.SelectItem
                  label={t('chat.reasoning.title')}
                  onPress={() => {
                    Keyboard.dismiss();
                    setActiveSubSheet('effort');
                  }}
                  testID="remote-agent-detail-effort"
                  value={currentEffortLabel}
                />
              ) : (
                <Section.Item
                  label={t('chat.reasoning.title')}
                  testID="remote-agent-detail-effort"
                  trailing={
                    <Typography.Body align="right" fit="compress" numberOfLines={1}>
                      {currentEffortLabel}
                    </Typography.Body>
                  }
                />
              )
            ) : null}

            {detail.serviceTier !== undefined ? (
              canEdit ? (
                <Section.SelectItem
                  label={t('remoteAgent.serviceTier.title')}
                  onPress={() => {
                    Keyboard.dismiss();
                    setActiveSubSheet('serviceTier');
                  }}
                  testID="remote-agent-detail-service-tier"
                  value={currentServiceTierLabel}
                />
              ) : (
                <Section.Item
                  label={t('remoteAgent.serviceTier.title')}
                  testID="remote-agent-detail-service-tier"
                  trailing={
                    <Typography.Body align="right" fit="compress" numberOfLines={1}>
                      {currentServiceTierLabel}
                    </Typography.Body>
                  }
                />
              )
            ) : null}
          </Section>

          {onSwitchAgent ? (
            <Section>
              <Section.Item
                label={t('agent.actions.switch')}
                onPress={onSwitchAgent}
                showChevron
                testID="remote-agent-detail-switch"
              />
            </Section>
          ) : null}

          {instructions ? (
            <Section padded title={t('agent.form.instructions')}>
              <Typography.Description selectable>{instructions}</Typography.Description>
            </Section>
          ) : null}

          {detail.skills?.length ? (
            <Section title={t('skills.title')}>
              {detail.skills.map((skill) => (
                <Section.Item
                  key={skill.id}
                  label={skill.name}
                  trailing={
                    <Typography.Compact align="right" tone={skill.enabled ? 'default' : 'muted'}>
                      {t(skill.enabled ? 'teamAgent.enabled' : 'teamAgent.disabled')}
                    </Typography.Compact>
                  }
                />
              ))}
            </Section>
          ) : null}

          {detail.mcps?.length ? (
            <Section title="MCP">
              {detail.mcps.map((server) => (
                <Section.Item
                  key={server.id}
                  label={server.name}
                  trailing={
                    <Typography.Compact align="right" tone={server.enabled ? 'default' : 'muted'}>
                      {t(server.enabled ? 'teamAgent.enabled' : 'teamAgent.disabled')}
                    </Typography.Compact>
                  }
                />
              ))}
            </Section>
          ) : null}

          {detail.knowledgeBases?.length ? (
            <Section title={t('remoteAgent.detail.knowledgeBases')}>
              {detail.knowledgeBases.map((kb) => (
                <Section.Item
                  key={kb.id}
                  label={kb.name}
                  trailing={
                    <Typography.Compact align="right" tone={kb.enabled ? 'default' : 'muted'}>
                      {t(kb.enabled ? 'teamAgent.enabled' : 'teamAgent.disabled')}
                    </Typography.Compact>
                  }
                />
              ))}
            </Section>
          ) : null}

          <Profile.Note>
            {t(
              supported ? 'remoteAgent.detail.desktopScopeNote' : 'remoteAgent.detail.upgradeNote',
            )}
          </Profile.Note>
        </Profile.Details>
      </BottomSheet>

      {/* Sub-pickers stay siblings of BottomSheet so RemoteModelPicker remains inside ConversationSourceBoundary. */}
      {canEdit ? (
        <RemoteModelPicker
          agent={agent.ref}
          agentAvatarUri={agentAvatarUri}
          defaultModelIdentity={currentModelSelection}
          onClose={() => setActiveSubSheet(null)}
          onSelect={handleModelSelect}
          open={open && activeSubSheet === 'model'}
          selected={currentModelSelection}
        />
      ) : null}

      {showPermissionRow && permission && permissionOptions.length > 1 ? (
        <OptionPickerBottomSheet<RemoteAgentPermissionMode>
          onClose={() => setActiveSubSheet(null)}
          onValueChange={handlePermissionSelect}
          open={open && activeSubSheet === 'permission'}
          options={permissionOptions.map((option) => ({
            description: getRemotePermissionModeDescription(option.mode, t, option.description),
            label: getRemotePermissionModeLabel(option.mode, t, option.name),
            value: option.mode,
          }))}
          selectedValue={permission.currentMode ?? permissionOptions[0]!.mode}
          size="medium"
          testID="remote-agent-permission-picker"
          title={t('agent.toolApproval.title')}
        />
      ) : null}

      {detail.reasoningEffort !== undefined ? (
        <OptionPickerBottomSheet<RemoteReasoningEffortOption>
          onClose={() => setActiveSubSheet(null)}
          onValueChange={handleReasoningEffortSelect}
          open={open && activeSubSheet === 'effort'}
          options={reasoningEffortChoices}
          selectedValue={detail.reasoningEffort}
          size="medium"
          testID="remote-agent-effort-picker"
          title={t('chat.reasoning.title')}
        />
      ) : null}

      {detail.serviceTier !== undefined ? (
        <OptionPickerBottomSheet<RemoteServiceTier>
          onClose={() => setActiveSubSheet(null)}
          onValueChange={handleServiceTierSelect}
          open={open && activeSubSheet === 'serviceTier'}
          options={REMOTE_SERVICE_TIERS.map((tier) => ({
            label: getRemoteServiceTierLabel(tier, t),
            value: tier,
          }))}
          selectedValue={detail.serviceTier}
          size="compact"
          testID="remote-agent-service-tier-picker"
          title={t('remoteAgent.serviceTier.title')}
        />
      ) : null}
    </>
  );
}
