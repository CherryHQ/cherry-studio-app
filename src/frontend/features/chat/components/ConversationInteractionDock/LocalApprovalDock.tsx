import { InteractionCard, ContentState, Typography } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { type ReactNode, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { getBuiltInToolTitleKey } from '@/shared/data/types/builtInToolTitles';
import { DesktopDispatchApprovalInputSchema } from '@/shared/data/types/desktopDispatchTool';

import {
  DesktopDispatchApproval,
  type PendingToolApproval,
  type ToolApprovalRespondInput,
} from '../ToolApprovalSheet';
import { summarizeToolApproval } from './dockPresentation';
import { DockHeader, DockPreviewStrip } from './InteractionDockContent';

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
  const { t } = useTranslation();
  const [lastApproval, setLastApproval] = useState<PendingToolApproval | undefined>(approval);
  const [response, setResponse] = useState({
    approvalId: approval?.approvalId,
    isSubmitting: false,
  });
  const submitting = useRef(new Set<string>());

  if (approval && approval !== lastApproval) {
    setLastApproval(approval);
  }
  if (approval && approval.approvalId !== response.approvalId) {
    setResponse({
      approvalId: approval.approvalId,
      isSubmitting: false,
    });
  }

  const currentApproval = approval ?? lastApproval;
  if (!isOpen || collapsed || !currentApproval) return null;

  const isCurrent = isOpen && approval?.approvalId === currentApproval.approvalId;
  const canDecide = isCurrent && canRespond && !response.isSubmitting;
  const titleKey = getBuiltInToolTitleKey(currentApproval.toolName ?? '');
  const title = titleKey ? t(titleKey) : currentApproval.displayName;

  const isSkillApproval =
    currentApproval.toolName === 'create_skill' || currentApproval.toolName === 'install_skill';
  const isDesktopDispatch = currentApproval.toolName === 'desktop_dispatch_task';
  const approveLabel =
    currentApproval.toolName === 'create_skill'
      ? t('skills.create.name')
      : currentApproval.toolName === 'install_skill'
        ? t('skills.candidate.install')
        : isDesktopDispatch
          ? t('desktopDispatch.approval.confirm')
          : t('chat.tool.approval.continue');
  const denyLabel = t(isSkillApproval ? 'common.cancel' : 'chat.tool.approval.deny');
  const desktopDispatch = isDesktopDispatch
    ? DesktopDispatchApprovalInputSchema.safeParse(currentApproval.input).data
    : undefined;
  const desktopDispatchInvalid = isDesktopDispatch && !desktopDispatch;
  const effectiveCanApprove = canApprove && !desktopDispatchInvalid;
  const preview = isDesktopDispatch ? undefined : summarizeToolApproval(currentApproval, t);

  const submit = async (approved: boolean) => {
    const { approvalId } = currentApproval;
    if (!canDecide || (approved && !effectiveCanApprove) || submitting.current.has(approvalId)) {
      return;
    }
    submitting.current.add(approvalId);
    setResponse((current) => ({ ...current, isSubmitting: true }));
    try {
      await onRespond({ approvalId, approved });
    } finally {
      submitting.current.delete(approvalId);
      setResponse((current) =>
        current.approvalId === approvalId ? { ...current, isSubmitting: false } : current,
      );
    }
  };

  const hasBody = Boolean(
    consentText ||
    desktopDispatch ||
    desktopDispatchInvalid ||
    preview ||
    isLoading ||
    isError ||
    children,
  );

  return (
    <InteractionCard
      avoidKeyboard={avoidKeyboard}
      footer={
        <ContentStack gap="control">
          <InteractionCard.Action
            disabled={!canDecide || !effectiveCanApprove}
            label={approveLabel}
            loading={response.isSubmitting}
            onPress={() => void submit(true)}
            testID="tool-approval-approve"
            tone="primary"
          />
          <InteractionCard.Action
            disabled={!canDecide}
            label={denyLabel}
            onPress={() => void submit(false)}
            testID="tool-approval-deny"
            tone="secondary"
          />
        </ContentStack>
      }
      header={
        <DockHeader
          meta={
            pendingCount > 1
              ? t('chat.tool.approval.pendingCount', { count: pendingCount })
              : undefined
          }
          onCollapse={onCollapse}
          subtitle={subtitle}
          title={title}
        />
      }
      onHeightChange={onHeightChange}
      testID="tool-approval-dock"
    >
      {hasBody ? (
        <InteractionCard.Body layout="static">
          {consentText ? (
            <Typography.Description selectable>{consentText}</Typography.Description>
          ) : null}
          {desktopDispatch ? (
            <DesktopDispatchApproval
              key={currentApproval.approvalId}
              input={desktopDispatch}
              scrollable
            />
          ) : desktopDispatchInvalid ? (
            <Typography.Description>
              {t('remoteAgent.interactionUnavailable')}
            </Typography.Description>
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
