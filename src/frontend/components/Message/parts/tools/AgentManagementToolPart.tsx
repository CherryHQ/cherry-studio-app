import CheckIcon from '@cherrystudio/app-icons/icons/check';
import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import {
  BackgroundPressExclusion,
  Button,
  ContextMenuExclusion,
} from '@cherrystudio/ui/components';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';

import { chatHref } from '@/frontend/appShell/navigation/chat';
import { AgentAvatar } from '@/frontend/components/Avatar';
import { useAgentApiById } from '@/frontend/hooks/agent';
import { AgentMutationToolResultSchema } from '@/shared/data/types/agentManagementTool';
import { parseUniqueModelId } from '@/shared/data/types/model';
import { stripMarkdownFormatting } from '@/shared/utils/markdownFormatting';

import { GenericToolPart } from './GenericToolPart';
import type { ToolPartDetailProps } from './toolPartState';

type AgentMutationResult = ReturnType<typeof AgentMutationToolResultSchema.parse>;

const CARD_STYLE = { borderCurve: 'continuous' } as const;
const CARD_CLASS = 'gap-2.5 overflow-hidden rounded-2xl border border-border bg-card p-3.5';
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
      <ContextMenuExclusion>
        <View className={CARD_CLASS} style={CARD_STYLE} testID="agent-tool-card">
          <View className="flex-row items-center gap-2.5">
            <AgentAvatar
              avatar={liveAgent?.avatar}
              name={agent.name}
              size={36}
              uri={liveAgent?.avatarUri}
            />
            <Text
              className="min-w-0 flex-1 font-semibold text-base text-foreground"
              numberOfLines={1}
              selectable
            >
              {agent.name}
            </Text>
            <View className="shrink-0 flex-row items-center gap-1">
              <CheckIcon className="size-3.5 shrink-0 text-success" />
              <Text className="text-muted-foreground text-xs" numberOfLines={1}>
                {statusLabel}
              </Text>
            </View>
          </View>

          {summary ? (
            <Text className="text-muted-foreground text-xs" numberOfLines={2} selectable>
              {summary}
            </Text>
          ) : null}

          <View className={FOOTER_CLASS}>
            <Text className="min-w-0 flex-1 text-foreground-tertiary text-xs" numberOfLines={1}>
              {modelLabel}
            </Text>
            <View className="shrink-0 flex-row items-center gap-1.5">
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
                  <ChevronRightIcon className="size-3.5 shrink-0 text-foreground" />
                </Button>
              )}
            </View>
          </View>
        </View>
      </ContextMenuExclusion>
    </BackgroundPressExclusion>
  );
}
