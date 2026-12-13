import FileTextIcon from '@cherrystudio/app-icons/icons/file-text';
import ImageIcon from '@cherrystudio/app-icons/icons/image';
import { BottomSheet, Button, Section, Typography } from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { type ReactNode, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, Text, View } from 'react-native';

import { MarkdownText } from '@/frontend/components/MarkdownText';
import { MessageDetailValue } from '@/frontend/components/MessageDetail';
import { getBuiltInToolTitleKey } from '@/shared/data/types/builtInToolTitles';
import {
  DESKTOP_DISPATCH_MAX_TEXT_LENGTH,
  type DesktopDispatchApprovalInput,
  DesktopDispatchApprovalInputSchema,
} from '@/shared/data/types/desktopDispatchTool';
import { CreateSkillInputSchema } from '@/shared/data/types/skill';

const ignoreClose = () => undefined;
const DESKTOP_BRIEF_PREVIEW_LENGTH = 800;

export type PendingToolApproval = {
  approvalId: string;
  input: unknown;
  displayName: string;
  toolName?: string;
};

export type ToolApprovalRespondInput = {
  approvalId: string;
  approved: boolean;
};

type ToolApprovalSheetProps = {
  approvals: readonly PendingToolApproval[];
  isOpen: boolean;
  canRespond?: boolean;
  canApprove?: boolean;
  children?: ReactNode;
  onRespond: (input: ToolApprovalRespondInput) => Promise<void>;
};

/** Shows one tool approval at a time, regardless of its source. */
export function ToolApprovalSheet({
  approvals,
  isOpen,
  canRespond = true,
  canApprove = true,
  children,
  onRespond,
}: ToolApprovalSheetProps) {
  const { t } = useTranslation();
  // Keep the last request mounted during the sheet's close animation.
  const [lastApproval, setLastApproval] = useState<PendingToolApproval | undefined>(approvals[0]);
  const [response, setResponse] = useState({
    approvalId: approvals[0]?.approvalId,
    isSubmitting: false,
  });
  const submitting = useRef(new Set<string>());
  if (approvals[0] && approvals[0] !== lastApproval) {
    setLastApproval(approvals[0]);
  }
  if (approvals[0] && approvals[0].approvalId !== response.approvalId) {
    setResponse({
      approvalId: approvals[0].approvalId,
      isSubmitting: false,
    });
  }
  const approval = approvals[0] ?? lastApproval;

  if (!approval) {
    return null;
  }

  const isCurrent = isOpen && approvals[0]?.approvalId === approval.approvalId;
  const canDecide = isCurrent && canRespond && !response.isSubmitting;
  const titleKey = getBuiltInToolTitleKey(approval.toolName ?? '');
  const isSkillApproval =
    approval.toolName === 'create_skill' || approval.toolName === 'install_skill';
  const isDesktopDispatch = approval.toolName === 'desktop_dispatch_task';
  const approveLabel =
    approval.toolName === 'create_skill'
      ? t('skills.create.name')
      : approval.toolName === 'install_skill'
        ? t('skills.candidate.install')
        : isDesktopDispatch
          ? t('desktopDispatch.approval.confirm')
          : t('chat.tool.approval.continue');
  const submit = async (approved: boolean) => {
    const { approvalId } = approval;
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

  return (
    <BottomSheet
      dismissible={false}
      footer={
        <ToolApprovalSheetActions
          canRespond={canDecide}
          canApprove={canApprove}
          isSubmitting={response.isSubmitting}
          approveLabel={approveLabel}
          denyLabel={t(isSkillApproval ? 'common.cancel' : 'chat.tool.approval.deny')}
          onRespond={(approved) => void submit(approved)}
        />
      }
      onClose={ignoreClose}
      headerAction={
        approvals.length > 1 ? (
          <Typography.Compact tone="subtle">
            {t('chat.tool.approval.pendingCount', { count: approvals.length })}
          </Typography.Compact>
        ) : undefined
      }
      open={isOpen}
      size={approval.toolName === 'create_skill' || isDesktopDispatch ? 'large' : 'medium'}
      title={titleKey ? t(titleKey) : approval.displayName}
    >
      <ScrollView
        key={approval.approvalId}
        className="min-h-0 flex-1"
        contentContainerClassName="gap-4 px-5 pt-2 pb-4"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <ToolApprovalContent approval={approval} />
        {children}
      </ScrollView>
    </BottomSheet>
  );
}

export function ToolApprovalContent({ approval }: { approval: PendingToolApproval }) {
  const { t } = useTranslation();
  if (approval.toolName === 'desktop_dispatch_task') {
    const dispatch = DesktopDispatchApprovalInputSchema.safeParse(approval.input);
    if (dispatch.success)
      return (
        <>
          <DesktopDispatchApproval input={dispatch.data} />
          <ToolApprovalArguments
            value={approval.input}
            showLabel={t('desktopDispatch.approval.showDetails')}
            hideLabel={t('desktopDispatch.approval.hideDetails')}
          />
        </>
      );
  }
  if (approval.toolName === 'create_skill') {
    const skill = CreateSkillInputSchema.safeParse(approval.input);
    if (skill.success)
      return (
        <>
          <Typography.Description>{t('skills.approval.createDescription')}</Typography.Description>
          <ContentStack gap="tight">
            <Typography.Body emphasis="medium" selectable>
              {skill.data.name}
            </Typography.Body>
            <Typography.Description selectable>{skill.data.description}</Typography.Description>
            {skill.data.compatibility ? (
              <Typography.Description selectable>{skill.data.compatibility}</Typography.Description>
            ) : null}
          </ContentStack>
          <MarkdownText markdown={skill.data.instructions} />
          <ToolApprovalArguments value={approval.input} />
        </>
      );
  }
  if (
    approval.toolName === 'install_skill' &&
    typeof approval.input === 'object' &&
    approval.input !== null &&
    'url' in approval.input &&
    typeof approval.input.url === 'string'
  )
    return (
      <>
        <Typography.Body>{t('skills.approval.installDescription')}</Typography.Body>
        <Typography.Description selectable>{approval.input.url}</Typography.Description>
        <ToolApprovalArguments value={approval.input} />
      </>
    );
  return <MessageDetailValue title={t('chat.tool.arguments')} value={approval.input} />;
}

function DesktopDispatchApproval({ input }: { input: DesktopDispatchApprovalInput }) {
  const { t } = useTranslation();
  const { connectionName, agentName, workspaceName, title, text, textCharLength, attachments } =
    input;
  const resolvedWorkspace =
    input.workspace.kind === 'system'
      ? t('desktopDispatch.workspace.systemDefault')
      : workspaceName;
  const targetSummary = [
    `${t('desktopDispatch.approval.desktop')}: ${connectionName}`,
    `${t('desktopDispatch.approval.agent')}: ${agentName}`,
    `${t('desktopDispatch.approval.workspace')}: ${resolvedWorkspace}`,
  ].join(', ');
  const preview =
    text.length > DESKTOP_BRIEF_PREVIEW_LENGTH
      ? `${text.slice(0, DESKTOP_BRIEF_PREVIEW_LENGTH)}…`
      : text;

  return (
    <>
      <Section>
        <View
          accessibilityLabel={targetSummary}
          accessible
          className="flex-row items-center gap-2 px-4 py-3"
        >
          <View className="size-1.5 shrink-0 rounded-full bg-primary" />
          <Inline gap="snug" size="remaining">
            <Typography.Compact emphasis="medium" fit="shrink" numberOfLines={1}>
              {connectionName}
            </Typography.Compact>
            <Typography.Compact fit="fixed" tone="subtle">
              ›
            </Typography.Compact>
            <Typography.Compact fit="shrink" numberOfLines={1}>
              {agentName}
            </Typography.Compact>
            <Typography.Compact fit="fixed" tone="subtle">
              ·
            </Typography.Compact>
            <Text className="min-w-0 shrink text-sm text-muted-foreground" numberOfLines={1}>
              {resolvedWorkspace}
            </Text>
          </Inline>
        </View>
      </Section>
      <Section>
        <View className="gap-3 p-4">
          <Inline align="start" gap="item" justify="between">
            <Typography.Body emphasis="strong" fit="remaining" selectable>
              {title}
            </Typography.Body>
            <Text className="shrink-0 pt-0.5 font-mono text-xs text-foreground-tertiary">
              {t('desktopDispatch.approval.characterCount', { count: textCharLength })}
            </Text>
          </Inline>
          <MarkdownText markdown={preview} />
          {textCharLength > DESKTOP_DISPATCH_MAX_TEXT_LENGTH ? (
            <Typography.Caption>
              {t('desktopDispatch.approval.spillHint', { extension: '.md' })}
            </Typography.Caption>
          ) : null}
          {attachments.length ? (
            <Inline
              accessibilityLabel={t('desktopDispatch.approval.attachments')}
              align="stretch"
              gap="compact"
              wrap
            >
              {attachments.map((file) => {
                const Icon = file.mediaType.toLowerCase().startsWith('image/')
                  ? ImageIcon
                  : FileTextIcon;
                return (
                  <View
                    key={file.fileEntryId}
                    className="flex-row items-center gap-1.5 rounded-lg bg-secondary px-2.5 py-1"
                  >
                    <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                    <Text className="max-w-48 text-xs text-foreground" numberOfLines={1}>
                      {file.name}
                    </Text>
                  </View>
                );
              })}
            </Inline>
          ) : null}
        </View>
      </Section>
    </>
  );
}

function ToolApprovalArguments({
  value,
  showLabel,
  hideLabel,
}: {
  value: unknown;
  showLabel?: string;
  hideLabel?: string;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  return (
    <ContentStack gap="compact">
      <View className="items-start px-1">
        <Button
          accessibilityState={{ expanded }}
          onPress={() => setExpanded((value) => !value)}
          size="inline"
          variant="ghost"
        >
          <Button.Label>
            {expanded
              ? (hideLabel ?? t('skills.approval.hideDetails'))
              : (showLabel ?? t('skills.approval.showDetails'))}
          </Button.Label>
        </Button>
      </View>
      {expanded ? <MessageDetailValue title={t('chat.tool.arguments')} value={value} /> : null}
    </ContentStack>
  );
}

function ToolApprovalSheetActions({
  canRespond,
  canApprove,
  isSubmitting,
  approveLabel,
  denyLabel,
  onRespond,
}: {
  canRespond: boolean;
  canApprove: boolean;
  isSubmitting: boolean;
  approveLabel: string;
  denyLabel: string;
  onRespond: (approved: boolean) => void;
}) {
  return (
    <Inline align="stretch" gap="item">
      <ContentStack size="fill">
        <Button disabled={!canRespond} onPress={() => onRespond(false)} variant="secondary">
          <Button.Label>{denyLabel}</Button.Label>
        </Button>
      </ContentStack>
      <ContentStack size="fill">
        <Button
          disabled={!canRespond || !canApprove}
          loading={isSubmitting}
          onPress={() => onRespond(true)}
          variant="default"
        >
          <Button.Label>{approveLabel}</Button.Label>
        </Button>
      </ContentStack>
    </Inline>
  );
}
