import { InteractionCard, ContentState, Typography } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { type ReactNode, useRef, useState } from 'react';

import { ApplicationToolDetails } from '@/frontend/components/ApplicationToolDetails';
import { useBackendModule } from '@/frontend/data';
import { useI18n } from '@/frontend/i18n';
import {
  approvalRows,
  isApplicationTool,
  toolRecord,
} from '@/frontend/utils/applicationToolPresentation';

import {
  ToolApprovalContent,
  parseLocalApprovalPresentation,
  type PendingToolApproval,
  type ToolApprovalRespondInput,
} from '../../ToolApprovalContent';
import {
  formatToolApprovalTitle,
  summarizeToolApproval,
  workspaceApprovalName,
} from '../dockPresentation';
import { DockActionRow, DockHeader, DockPreviewStrip } from '../InteractionDockContent';

type ApprovalChoice = 'once' | 'session' | 'deny';

export type LocalApprovalDockProps = {
  approval?: PendingToolApproval;
  avoidKeyboard?: boolean;
  canApprove?: boolean;
  canRespond?: boolean;
  children?: ReactNode;
  collapsed: boolean;
  consentText?: string;
  isError?: boolean;
  isLoading?: boolean;
  isOpen: boolean;
  onCollapse: () => void;
  onHeightChange?: (height: number) => void;
  onRespond: (input: ToolApprovalRespondInput) => Promise<void>;
  onRetry?: () => void;
  pendingCount?: number;
  subtitle?: string;
};

export function LocalApprovalDock({
  approval,
  avoidKeyboard = true,
  canApprove = true,
  canRespond = true,
  children,
  collapsed,
  consentText,
  isError = false,
  isLoading = false,
  isOpen,
  onCollapse,
  onHeightChange,
  onRespond,
  onRetry,
  pendingCount = 0,
  subtitle,
}: LocalApprovalDockProps) {
  const { t, format } = useI18n();
  const runtime = useBackendModule('runtimePlugins');
  const [lastApproval, setLastApproval] = useState<PendingToolApproval | undefined>(approval);
  const [response, setResponse] = useState<{ approvalId?: string; choice: ApprovalChoice | null }>({
    approvalId: approval?.approvalId,
    choice: null,
  });
  const submitting = useRef(new Set<string>());

  if (approval && approval !== lastApproval) {
    setLastApproval(approval);
  }
  if (approval && approval.approvalId !== response.approvalId) {
    setResponse({
      approvalId: approval.approvalId,
      choice: null,
    });
  }

  const currentApproval = approval ?? lastApproval;
  if (!isOpen || collapsed || !currentApproval) return null;

  const isCurrent = isOpen && approval?.approvalId === currentApproval.approvalId;
  const canDecide = isCurrent && canRespond && !response.choice;
  const title = formatToolApprovalTitle(currentApproval, t);

  const isSkillApproval =
    currentApproval.toolName === 'create_skill' || currentApproval.toolName === 'install_skill';
  const isDesktopDispatch = currentApproval.toolName === 'desktop_dispatch_task';
  const workspaceInput =
    currentApproval.toolName === 'run_workspace' ? currentApproval.input : undefined;
  const operation = workspaceInput && typeof workspaceInput === 'object' ? workspaceInput : null;
  const availability = operation ? runtime.availability() : undefined;
  const shared = availability?.status === 'supported' && availability.sharedLinux;
  const action = operation && 'action' in operation ? operation.action : undefined;
  const projectName = workspaceApprovalName(currentApproval);
  const attachments =
    operation && 'attachments' in operation && Array.isArray(operation.attachments)
      ? operation.attachments.filter((name) => typeof name === 'string').join(', ')
      : undefined;
  const workspaceAction =
    currentApproval.canRemember && (action === 'run' || action === 'npm' || action === 'pip')
      ? action
      : undefined;
  const writesProject =
    action === 'run' &&
    operation &&
    'projectMounted' in operation &&
    operation.projectMounted === true;
  const approveLabel =
    currentApproval.toolName === 'create_skill'
      ? t('skills.create.name')
      : currentApproval.toolName === 'install_skill'
        ? t('skills.candidate.install')
        : isDesktopDispatch
          ? t('desktopDispatch.approval.confirm')
          : t('chat.tool.approval.continue');
  const denyLabel = t(isSkillApproval ? 'common.cancel' : 'chat.tool.approval.deny');
  const presentation = parseLocalApprovalPresentation(currentApproval);
  const desktopDispatchInvalid = presentation.kind === 'invalidDesktopDispatch';
  const effectiveCanApprove = canApprove && !desktopDispatchInvalid;
  const input = toolRecord(currentApproval.input);
  const application =
    !currentApproval.mcp && isApplicationTool(currentApproval.toolName) && input
      ? approvalRows(currentApproval.toolName, input, t, format)
      : undefined;
  const preview =
    desktopDispatchInvalid || application ? undefined : summarizeToolApproval(currentApproval, t);

  const submit = async (choice: ApprovalChoice) => {
    const approved = choice !== 'deny';
    const { approvalId } = currentApproval;
    if (!canDecide || (approved && !effectiveCanApprove) || submitting.current.has(approvalId)) {
      return;
    }
    submitting.current.add(approvalId);
    setResponse({ approvalId, choice });
    try {
      await onRespond({
        approvalId,
        approved,
        ...(choice === 'session' ? { rememberForSession: true } : {}),
      });
    } finally {
      submitting.current.delete(approvalId);
      setResponse((current) =>
        current.approvalId === approvalId ? { ...current, choice: null } : current,
      );
    }
  };

  let scopeHint = consentText;
  if (shared) {
    const hints = [t('chat.tool.approval.linuxHint')];
    if (action === 'npm' || action === 'pip') hints.push(t('chat.tool.approval.installHint'));
    else if (writesProject) hints.push(t('chat.tool.approval.writeProjectHint'));
    scopeHint = hints.join(' ');
  } else if (workspaceAction) {
    scopeHint =
      workspaceAction === 'run'
        ? t('chat.tool.approval.offlineHint')
        : t('chat.tool.approval.installHint');
  }
  const hasBody = Boolean(
    scopeHint ||
    desktopDispatchInvalid ||
    application ||
    preview ||
    isLoading ||
    isError ||
    children,
  );

  const approve = (
    <InteractionCard.Action
      disabled={!canDecide || !effectiveCanApprove}
      label={workspaceAction ? t('chat.tool.approval.once') : approveLabel}
      loading={response.choice === 'once'}
      onPress={() => void submit('once')}
      testID="tool-approval-approve"
      tone="primary"
    />
  );
  const deny = (
    <InteractionCard.Action
      disabled={!canDecide}
      label={denyLabel}
      loading={response.choice === 'deny'}
      onPress={() => void submit('deny')}
      testID="tool-approval-deny"
      tone="secondary"
    />
  );
  return (
    <InteractionCard
      avoidKeyboard={avoidKeyboard}
      footer={
        currentApproval.mcp || isApplicationTool(currentApproval.toolName) ? (
          <DockActionRow action={approve} dismiss={deny} />
        ) : (
          <ContentStack gap="control">
            {approve}
            {workspaceAction ? (
              <InteractionCard.Action
                disabled={!canDecide || !effectiveCanApprove}
                label={
                  workspaceAction === 'run'
                    ? t('chat.tool.approval.sessionRun')
                    : t('chat.tool.approval.sessionInstall', { manager: workspaceAction })
                }
                loading={response.choice === 'session'}
                onPress={() => void submit('session')}
                testID="tool-approval-session"
                tone="secondary"
              />
            ) : null}
            {deny}
          </ContentStack>
        )
      }
      header={
        <DockHeader
          meta={
            pendingCount > 1
              ? t('chat.tool.approval.pendingCount', { count: pendingCount })
              : undefined
          }
          onCollapse={onCollapse}
          subtitle={[projectName, attachments, subtitle].filter(Boolean).join(' · ') || undefined}
          title={title}
        />
      }
      onHeightChange={onHeightChange}
      testID="tool-approval-dock"
    >
      {hasBody ? (
        <InteractionCard.Body layout={application ? 'approval' : 'static'}>
          {scopeHint ? (
            <Typography.Description selectable>{scopeHint}</Typography.Description>
          ) : null}
          {desktopDispatchInvalid ? (
            <Typography.Description>
              {t('remoteAgent.interactionUnavailable')}
            </Typography.Description>
          ) : null}
          {application ? (
            <ContentStack
              key={currentApproval.approvalId}
              gap="control"
              testID="tool-approval-preview"
            >
              <ApplicationToolDetails rows={application.rows} note={application.note} />
              {application.instructions || application.details ? (
                <InteractionCard.Details
                  showLabel={t(
                    application.instructions
                      ? 'chat.application.viewInstructions'
                      : 'chat.interaction.viewDetails',
                  )}
                  hideLabel={t('chat.interaction.collapse')}
                >
                  {application.instructions ? (
                    <Typography.Body selectable>{application.instructions}</Typography.Body>
                  ) : (
                    <ToolApprovalContent approval={currentApproval} />
                  )}
                </InteractionCard.Details>
              ) : null}
            </ContentStack>
          ) : null}
          {preview ? (
            <DockPreviewStrip
              detail={
                preview.hasDetails
                  ? { approval: currentApproval, kind: 'tool-approval', title }
                  : undefined
              }
              detailKey={currentApproval.approvalId}
              preview={preview}
              testID="tool-approval-preview"
            />
          ) : null}
          {isLoading ? <ContentState.Loading title={t('remoteAgent.loading')} /> : null}
          {isError ? (
            <ContentState.Error
              primaryAction={
                onRetry ? { children: t('common.retry'), onPress: onRetry } : undefined
              }
              title={t('remoteAgent.interactionUnavailable')}
            />
          ) : null}
          {children}
        </InteractionCard.Body>
      ) : null}
    </InteractionCard>
  );
}
