import CheckIcon from '@cherrystudio/app-icons/icons/check';
import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import { BackgroundPressExclusion, Button, Typography, Glyph } from '@cherrystudio/ui/components';
import { Inline } from '@cherrystudio/ui/layout';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import { chatHref } from '@/frontend/appShell/navigation/chat';
import { AgentAvatar } from '@/frontend/components/Avatar';
import { useAgentApiById } from '@/frontend/hooks/agent';
import { AgentMutationToolResultSchema } from '@/shared/data/types/agentManagementTool';
import { parseUniqueModelId } from '@/shared/data/types/model';
import { stripMarkdownFormatting } from '@/shared/utils/markdownFormatting';

import { GenericToolPart } from './GenericToolPart';
import type { ToolPartDetailProps } from './toolPartState';

type AgentMutationResult = ReturnType<typeof AgentMutationToolResultSchema.parse>;

const CARD_CLASS =
  'gap-2.5 overflow-hidden rounded-2xl border-continuous border border-border bg-card p-3.5';
const FOOTER_CLASS =
  'flex-row items-center justify-between gap-2.5 border-t border-border-subtle pt-2';

function summarizeInstructions(instructions: string): string {
  return stripMarkdownFormatting(instructions).replace(/\s+/g, ' ').trim();
}

/** A saved definition is a useful result, not a JSON dump in the execution log. */
export function AgentManagementToolPart(detailProps: ToolPartDetailProps) {
  const { part } = detailProps;
  const result =
    part.state === 'output-available'
      ? AgentMutationToolResultSchema.safeParse(part.output)
      : undefined;
  if (!result?.success) return <GenericToolPart {...detailProps} />;

  return <SavedAgentCard agent={result.data.agent} status={result.data.status} />;
}

function SavedAgentCard({ agent, status }: AgentMutationResult) {
  const { t } = useTranslation();
  const router = useRouter();
  const { agent: liveAgent } = useAgentApiById(agent.id, { retry: false });

  const statusKey = status === 'created' ? 'chat.agentTool.created' : 'chat.agentTool.updated';
  const statusLabel = t(statusKey);
  const summary = summarizeInstructions(agent.instructions);
  const modelLabel = agent.model
    ? agent.modelName?.trim() || parseUniqueModelId(agent.model).modelId
    : t('agent.model.none');
  const openEdit = () =>
    router.push({ pathname: '/agents/[agentId]/edit', params: { agentId: agent.id } });
  const openChat = () => router.push(chatHref({ kind: 'draft', agentId: agent.id }));

  return (
    <BackgroundPressExclusion>
      <View className={CARD_CLASS} testID="agent-tool-card">
        <Inline gap="control">
          <AgentAvatar
            avatar={liveAgent?.avatar}
            name={agent.name}
            size={36}
            uri={liveAgent?.avatarUri}
          />
          <Typography.Body emphasis="strong" fit="remaining" numberOfLines={1} selectable>
            {agent.name}
          </Typography.Body>
          <Inline gap="tight" size="fixed">
            <Glyph icon={CheckIcon} size="caption" tone="success" fixed />
            <Typography.Caption numberOfLines={1}>{statusLabel}</Typography.Caption>
          </Inline>
        </Inline>
        {summary ? (
          <Typography.Caption numberOfLines={2} selectable>
            {summary}
          </Typography.Caption>
        ) : null}
        <View className={FOOTER_CLASS}>
          <Typography.Caption fit="remaining" tone="subtle" numberOfLines={1}>
            {modelLabel}
          </Typography.Caption>
          <Inline gap="snug" size="fixed">
            {agent.model ? (
              <>
                <Button
                  haptic="light"
                  onPress={openEdit}
                  shape="pill"
                  size="sm"
                  testID="agent-tool-edit-button"
                  variant="ghost"
                >
                  <Button.Label numberOfLines={1}>{t('common.edit')}</Button.Label>
                </Button>
                <Button
                  accessibilityLabel={t('chat.agentTool.chatWithAgent', { name: agent.name })}
                  haptic="light"
                  onPress={openChat}
                  shape="pill"
                  size="sm"
                  testID="agent-tool-chat-button"
                  variant="default"
                >
                  <Button.Label numberOfLines={1}>{t('chat.agentTool.chat')}</Button.Label>
                </Button>
              </>
            ) : (
              <Button
                haptic="light"
                onPress={openEdit}
                shape="pill"
                size="sm"
                testID="agent-tool-edit-button"
                variant="outline"
              >
                <Button.Label numberOfLines={1}>{t('agent.edit.title')}</Button.Label>
                <Glyph icon={ChevronRightIcon} size="caption" fixed />
              </Button>
            )}
          </Inline>
        </View>
      </View>
    </BackgroundPressExclusion>
  );
}
