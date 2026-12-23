import { TaskCard } from '@cherrystudio/ui/components';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { chatHref } from '@/frontend/appShell/navigation/chat';
import { destinations } from '@/frontend/appShell/navigation/destinations';
import { AgentAvatar } from '@/frontend/components/Avatar';
import { useAgentApiById } from '@/frontend/hooks/agent';
import { AgentMutationToolResultSchema } from '@/shared/data/types/agentManagementTool';
import { parseUniqueModelId } from '@/shared/data/types/model';
import { stripMarkdownFormatting } from '@/shared/utils/markdownFormatting';

import { GenericToolPart } from './GenericToolPart';
import type { ToolPartDetailProps } from './toolPartState';

type AgentMutationResult = ReturnType<typeof AgentMutationToolResultSchema.parse>;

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
  const openEdit = () => router.push(destinations.agentEditor({ agentId: agent.id }));
  const openChat = () => router.push(chatHref({ kind: 'draft', agentId: agent.id }));

  return (
    <TaskCard.Result
      testID="agent-tool-card"
      renderAvatar={(size) => (
        <AgentAvatar
          avatar={liveAgent?.avatar}
          name={agent.name}
          size={size}
          uri={liveAgent?.avatarUri}
        />
      )}
      title={agent.name}
      status={statusLabel}
      summary={summary}
      metadata={modelLabel}
      edit={{
        label: t(agent.model ? 'common.edit' : 'agent.edit.title'),
        onPress: openEdit,
        testID: 'agent-tool-edit-button',
      }}
      primary={
        agent.model
          ? {
              label: t('chat.agentTool.chat'),
              accessibilityLabel: t('chat.agentTool.chatWithAgent', { name: agent.name }),
              onPress: openChat,
              testID: 'agent-tool-chat-button',
            }
          : undefined
      }
    />
  );
}
