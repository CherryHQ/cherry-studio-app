import { Button, ContentState, MessagePart } from '@cherrystudio/ui/components';
import { type ComponentProps, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { AssistantMessage } from '@/frontend/components/Message';
import {
  type SubagentDetailProps,
  useSubagents,
  subagentStatus,
} from '@/frontend/components/Subagent';

import { useAgentAnswers, useAgentChatClient, useAgentSessionState } from '../runtime';
import { createLocalConversationProjector } from '../runtime/localConversationView';
import { ConversationInteractionHost } from './ConversationInteractionDock';

// Keep the parent composer mounted. Only the decision card switches session and responder.
export function LocalInteractionHost(props: ComponentProps<typeof ConversationInteractionHost>) {
  const { waiting } = useSubagents();
  const { client, onSessionChanged } = useAgentChatClient();
  const [presented, setPresented] = useState<string>();
  const canShowChild =
    props.snapshot.freshness.state === 'current' &&
    (presented === waiting?.id ||
      !props.snapshot.interactions.some((item) => item.state === 'pending'));
  const sessionId = canShowChild ? waiting?.id : undefined;
  const state = useAgentSessionState(sessionId);
  const projector = useMemo(
    () =>
      sessionId
        ? createLocalConversationProjector({ client, sessionId, onSessionChanged })
        : undefined,
    [client, sessionId, onSessionChanged],
  );
  const decision = projector?.snapshot(state, undefined);
  const showChild = decision?.interactions.some((item) => item.state === 'pending');
  const owner = showChild ? sessionId : undefined;
  if (owner !== presented) setPresented(owner);
  return (
    <ConversationInteractionHost
      {...props}
      sessionId={owner ?? props.sessionId}
      snapshot={showChild && decision ? decision : props.snapshot}
    />
  );
}

// Read only this answer. Navigating to the private conversation would replace the user's draft.
export function SubagentDetail({ task, onClose }: SubagentDetailProps) {
  const { t } = useTranslation();
  const { waiting } = useSubagents();
  const ids = useMemo(() => [task.answerId], [task.answerId]);
  const { answers, isLoading, isError, refetch } = useAgentAnswers(
    task.state === 'queued' ? undefined : task.id,
    ids,
  );
  const answer = answers.get(task.answerId);
  const status = subagentStatus(task, waiting);
  return (
    <MessagePart.Detail
      title={task.description}
      onClose={onClose}
      testID="subagent-detail"
      footer={
        waiting?.answerId === task.answerId ? (
          <Button onPress={onClose}>{t('chat.subagent.respond')}</Button>
        ) : undefined
      }
    >
      {answer ? (
        <AssistantMessage message={answer} />
      ) : isError ? (
        <ContentState.Error
          title={t('chat.tool.callError')}
          primaryAction={{ children: t('common.retry'), onPress: () => void refetch() }}
        />
      ) : isLoading ? (
        <ContentState.Loading />
      ) : status.active ? (
        <MessagePart.Placeholder label={t(status.label)} />
      ) : (
        <ContentState.Empty title={t(status.label)} />
      )}
    </MessagePart.Detail>
  );
}
