import {
  BottomSheet,
  ContentState,
  OptionPickerBottomSheet,
  Profile,
  Section,
  Typography,
} from '@cherrystudio/ui/components';
import { Inline, StateRegion, avatarMetrics } from '@cherrystudio/ui/layout';

import type { AgentSummary } from '@/frontend/appShell/conversation';
import { AgentAvatar } from '@/frontend/components/Avatar';
import { ModelPickerIcon } from '@/frontend/components/ModelPicker';
import { useI18n } from '@/frontend/i18n';
import type {
  RemoteAgentPermissionMode,
  RemoteReasoningEffortOption,
  RemoteServiceTier,
} from '@/shared/contracts/remoteAgent';

import { resolveRemoteModelAvatarProps } from '../remoteModelDisplay';
import { RemoteModelPicker } from '../RemoteModelPicker';
import { useRemoteAgentDetailController } from './useRemoteAgentDetailController';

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
  const controller = useRemoteAgentDetailController({
    agent,
    isPreparingControls,
    onPrepareControls,
    open,
    sessionId,
  });

  const { detail } = controller;
  if (!detail) return null;

  const runtimeSubtitle = detail.localRuntime?.presetName?.trim() || undefined;
  const description = detail.description?.trim() || undefined;
  const instructions = detail.instructions?.trim() || undefined;
  const modelIcon = controller.currentModel ? (
    <ModelPickerIcon
      {...resolveRemoteModelAvatarProps(controller.currentModel, agentAvatarUri)}
      size={avatarMetrics.control}
    />
  ) : undefined;

  return (
    <>
      <BottomSheet
        active={controller.activeSubSheet === null}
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

          {controller.isLoading ? (
            <StateRegion spacing="status">
              <ContentState.Loading accessibilityLabel={t('remoteAgent.loading')} />
            </StateRegion>
          ) : controller.isError ? (
            <StateRegion spacing="group">
              <ContentState.Error
                title={t('remoteAgent.loadFailed')}
                primaryAction={{
                  children: t('common.retry'),
                  onPress: () => void controller.refetch(),
                }}
              />
            </StateRegion>
          ) : null}

          <Section
            footer={
              controller.showPermissionRow && controller.permission?.status === 'available'
                ? controller.currentPermissionDescription
                : undefined
            }
          >
            {controller.canEdit ? (
              <Section.SelectItem
                label={t('agent.form.model')}
                onPress={() => controller.openSubSheet('model')}
                testID="remote-agent-detail-model"
                value={controller.modelDisplayValue}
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
                      {controller.modelDisplayValue}
                    </Typography.Body>
                  </Inline>
                }
              />
            )}

            {controller.showResetToCliDefault ? (
              <Section.Item
                label={t('remoteAgent.detail.resetToCliDefault')}
                onPress={controller.handleResetToCliDefault}
                testID="remote-agent-detail-reset-model"
              />
            ) : null}

            {controller.showPermissionRow && controller.permission ? (
              controller.permission.status === 'connecting' || isPreparingControls ? (
                <Section.Item
                  label={t('agent.toolApproval.title')}
                  testID="remote-agent-detail-permission"
                  trailing={
                    <Typography.Compact align="right" tone="muted">
                      {t('remoteAgent.loading')}
                    </Typography.Compact>
                  }
                />
              ) : controller.permission.status === 'unavailable' ? (
                <Section.Item
                  description={
                    controller.supported ? t('remoteAgent.permission.unavailableHint') : undefined
                  }
                  label={t('agent.toolApproval.title')}
                  onPress={
                    onPrepareControls && controller.canEdit
                      ? () => void controller.handlePrepareControls()
                      : undefined
                  }
                  showChevron={Boolean(onPrepareControls && controller.canEdit)}
                  testID="remote-agent-detail-permission"
                  trailing={
                    <Typography.Compact align="right" tone="muted">
                      {onPrepareControls && controller.canEdit
                        ? t('remoteAgent.permission.loadModes')
                        : controller.currentPermissionLabel}
                    </Typography.Compact>
                  }
                />
              ) : controller.canEdit && controller.permissionOptions.length > 1 ? (
                <Section.SelectItem
                  accessibilityHint={controller.currentPermissionDescription}
                  label={t('agent.toolApproval.title')}
                  onPress={() => controller.openSubSheet('permission')}
                  testID="remote-agent-detail-permission"
                  value={controller.currentPermissionLabel}
                />
              ) : (
                <Section.Item
                  label={t('agent.toolApproval.title')}
                  testID="remote-agent-detail-permission"
                  trailing={
                    <Typography.Body align="right" fit="compress" numberOfLines={1}>
                      {controller.currentPermissionLabel}
                    </Typography.Body>
                  }
                />
              )
            ) : null}

            {controller.showReasoningEffortRow ? (
              controller.canEdit ? (
                <Section.SelectItem
                  label={t('chat.reasoning.title')}
                  onPress={() => controller.openSubSheet('effort')}
                  testID="remote-agent-detail-effort"
                  value={controller.currentEffortLabel}
                />
              ) : (
                <Section.Item
                  label={t('chat.reasoning.title')}
                  testID="remote-agent-detail-effort"
                  trailing={
                    <Typography.Body align="right" fit="compress" numberOfLines={1}>
                      {controller.currentEffortLabel}
                    </Typography.Body>
                  }
                />
              )
            ) : null}

            {controller.showServiceTierRow ? (
              controller.canEdit ? (
                <Section.SelectItem
                  label={t('remoteAgent.serviceTier.title')}
                  onPress={() => controller.openSubSheet('serviceTier')}
                  testID="remote-agent-detail-service-tier"
                  value={controller.currentServiceTierLabel}
                />
              ) : (
                <Section.Item
                  label={t('remoteAgent.serviceTier.title')}
                  testID="remote-agent-detail-service-tier"
                  trailing={
                    <Typography.Body align="right" fit="compress" numberOfLines={1}>
                      {controller.currentServiceTierLabel}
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
              controller.supported
                ? 'remoteAgent.detail.desktopScopeNote'
                : 'remoteAgent.detail.upgradeNote',
            )}
          </Profile.Note>
        </Profile.Details>
      </BottomSheet>

      {/* Sub-pickers stay siblings of BottomSheet so RemoteModelPicker remains inside ConversationSourceBoundary. */}
      {controller.canEdit ? (
        <RemoteModelPicker
          agent={agent.ref}
          agentAvatarUri={agentAvatarUri}
          defaultModelIdentity={controller.currentModelSelection}
          onClose={controller.closeSubSheet}
          onSelect={controller.handleModelSelect}
          open={open && controller.activeSubSheet === 'model'}
          selected={controller.currentModelSelection}
        />
      ) : null}

      {controller.showPermissionRow &&
      controller.permission &&
      controller.permissionOptions.length > 1 ? (
        <OptionPickerBottomSheet<RemoteAgentPermissionMode>
          onClose={controller.closeSubSheet}
          onValueChange={controller.handlePermissionSelect}
          open={open && controller.activeSubSheet === 'permission'}
          options={controller.permissionPickerOptions}
          selectedValue={controller.permission.currentMode ?? controller.permissionOptions[0]!.mode}
          size="medium"
          testID="remote-agent-permission-picker"
          title={t('agent.toolApproval.title')}
        />
      ) : null}

      {controller.showReasoningEffortRow ? (
        <OptionPickerBottomSheet<RemoteReasoningEffortOption>
          onClose={controller.closeSubSheet}
          onValueChange={controller.handleReasoningEffortSelect}
          open={open && controller.activeSubSheet === 'effort'}
          options={controller.reasoningEffortChoices}
          selectedValue={controller.effectiveReasoningEffort}
          size="medium"
          testID="remote-agent-effort-picker"
          title={t('chat.reasoning.title')}
        />
      ) : null}

      {controller.showServiceTierRow && detail.serviceTier !== undefined ? (
        <OptionPickerBottomSheet<RemoteServiceTier>
          onClose={controller.closeSubSheet}
          onValueChange={controller.handleServiceTierSelect}
          open={open && controller.activeSubSheet === 'serviceTier'}
          options={controller.serviceTierChoices}
          selectedValue={detail.serviceTier}
          size="compact"
          testID="remote-agent-service-tier-picker"
          title={t('remoteAgent.serviceTier.title')}
        />
      ) : null}
    </>
  );
}
