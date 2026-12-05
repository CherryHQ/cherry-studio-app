import { ContentState } from '@cherrystudio/ui/components';
import { type ReactNode, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, Text, View } from 'react-native';

import { getBuiltInToolTitleKey } from '@/shared/data/types/builtInToolTitles';

import type { PendingToolApproval, ToolApprovalRespondInput } from '../ToolApprovalSheet';
import { summarizeToolApproval } from './dockPresentation';
import {
  DockActionPill,
  DockCardSurface,
  DockHeader,
  DockPreviewStrip,
} from './InteractionDockPrimitives';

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
  const preview = summarizeToolApproval(currentApproval, t);

  const submit = async (approved: boolean) => {
    const { approvalId } = currentApproval;
    if (!canDecide || (approved && !canApprove) || submitting.current.has(approvalId)) {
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

  const hasBody = Boolean(consentText || preview || isLoading || isError || children);

  return (
    <DockCardSurface
      avoidKeyboard={avoidKeyboard}
      footer={
        <View className="gap-2.5">
          <DockActionPill
            disabled={!canDecide || !canApprove}
            label={approveLabel}
            loading={response.isSubmitting}
            onPress={() => void submit(true)}
            testID="tool-approval-approve"
            tone="primary"
          />
          <DockActionPill
            disabled={!canDecide}
            label={denyLabel}
            onPress={() => void submit(false)}
            testID="tool-approval-deny"
            tone="secondary"
          />
        </View>
      }
      header={
        <DockHeader
          meta={
            pendingCount > 1
              ? t('chat.tool.approval.pendingCount', { count: pendingCount })
              : undefined
          }
          onCollapse={onCollapse}
          title={title}
        />
      }
      onHeightChange={onHeightChange}
      testID="tool-approval-dock"
    >
      {hasBody ? (
        <ScrollView
          className="min-h-0 shrink"
          contentContainerClassName="gap-3 px-5 pb-2"
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
          showsVerticalScrollIndicator={false}
        >
          {consentText ? (
            <Text className="text-muted-foreground text-sm" selectable>
              {consentText}
            </Text>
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
        </ScrollView>
      ) : null}
    </DockCardSurface>
  );
}
