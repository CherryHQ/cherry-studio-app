import FileTextIcon from '@cherrystudio/app-icons/icons/file-text';
import ImageIcon from '@cherrystudio/app-icons/icons/image';
import { Button, Section, Typography, InteractionCard } from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { MarkdownText } from '@/frontend/components/MarkdownText';
import { MessageDetailValue } from '@/frontend/components/MessageDetail';
import {
  DESKTOP_DISPATCH_MAX_TEXT_LENGTH,
  type DesktopDispatchApprovalInput,
  DesktopDispatchApprovalInputSchema,
} from '@/shared/data/types/desktopDispatchTool';
import { CreateSkillInputSchema } from '@/shared/data/types/skill';
import { readableDesktopTargetName } from '@/shared/utils/desktopTaskPipModel';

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

export function ToolApprovalContent({ approval }: { approval: PendingToolApproval }) {
  const { t } = useTranslation();
  if (approval.toolName === 'desktop_dispatch_task') {
    const dispatch = DesktopDispatchApprovalInputSchema.safeParse(approval.input);
    if (dispatch.success) return <DesktopDispatchApproval input={dispatch.data} />;
    return (
      <Typography.Description>{t('remoteAgent.interactionUnavailable')}</Typography.Description>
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
  const [expandedBrief, setExpandedBrief] = useState(false);
  const {
    connectionId,
    connectionName,
    agentId,
    agentName,
    workspaceName,
    title,
    text,
    textCharLength,
    attachments,
  } = input;
  const resolvedConnection =
    readableDesktopTargetName(connectionName, connectionId) ??
    t('desktopDispatch.approval.unverifiedTarget', { id: connectionId });
  const resolvedAgent =
    readableDesktopTargetName(agentName, agentId) ??
    t('desktopDispatch.approval.unverifiedTarget', { id: agentId });
  const resolvedWorkspace =
    input.workspace.kind === 'system'
      ? t('desktopDispatch.workspace.systemDefault')
      : (readableDesktopTargetName(workspaceName, input.workspace.id) ??
        t('desktopDispatch.approval.unverifiedTarget', { id: input.workspace.id }));
  const targetSummary = [
    `${t('desktopDispatch.approval.desktop')}: ${resolvedConnection}`,
    `${t('desktopDispatch.approval.agent')}: ${resolvedAgent}`,
    `${t('desktopDispatch.approval.workspace')}: ${resolvedWorkspace}`,
  ].join(', ');
  const isTruncated = text.length > DESKTOP_BRIEF_PREVIEW_LENGTH;
  const shownText =
    isTruncated && !expandedBrief ? `${text.slice(0, DESKTOP_BRIEF_PREVIEW_LENGTH)}…` : text;
  const isOverflowing = textCharLength > DESKTOP_DISPATCH_MAX_TEXT_LENGTH;

  return (
    <>
      <Section>
        <InteractionCard.Path
          accessibilityLabel={targetSummary}
          detail={resolvedWorkspace}
          source={resolvedConnection}
          target={resolvedAgent}
        />
      </Section>
      <Section>
        <InteractionCard.Summary
          count={
            isOverflowing
              ? t('desktopDispatch.approval.characterCount', { count: textCharLength })
              : undefined
          }
          title={title}
        >
          {shownText ? <MarkdownText markdown={shownText} /> : null}
          {isTruncated ? (
            <Inline align="start">
              <Button
                accessibilityState={{ expanded: expandedBrief }}
                onPress={() => setExpandedBrief((current) => !current)}
                size="inline"
                variant="ghost"
              >
                <Button.Label>
                  {expandedBrief
                    ? t('desktopDispatch.approval.hideDetails')
                    : t('desktopDispatch.approval.showDetails')}
                </Button.Label>
              </Button>
            </Inline>
          ) : null}
          {isOverflowing ? (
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
                  <InteractionCard.Attachment
                    key={file.fileEntryId}
                    icon={Icon}
                    label={file.name}
                  />
                );
              })}
            </Inline>
          ) : null}
        </InteractionCard.Summary>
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
  return (
    <InteractionCard.Details
      showLabel={showLabel ?? t('skills.approval.showDetails')}
      hideLabel={hideLabel ?? t('skills.approval.hideDetails')}
    >
      <MessageDetailValue title={t('chat.tool.arguments')} value={value} />
    </InteractionCard.Details>
  );
}
