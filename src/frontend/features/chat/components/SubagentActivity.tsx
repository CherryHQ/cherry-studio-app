import {
  Button,
  ContentState,
  MessagePart,
  NoticeLine,
  Typography,
} from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { type ComponentProps, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { AssistantMessage } from '@/frontend/components/Message';
import {
  type SubagentDetailProps,
  useSubagents,
  subagentStatus,
} from '@/frontend/components/Subagent';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';

import { useAgentAnswers, useAgentChatClient, useAgentSessionState } from '../runtime';
import { createLocalConversationProjector } from '../runtime/localConversationView';
import { SwarmDecisionBannerOverlay } from '../swarm';
import { ConversationInteractionHost } from './ConversationInteractionDock';

// Keep the parent composer mounted. Only the decision card switches session and responder.
export function LocalInteractionHost(props: ComponentProps<typeof ConversationInteractionHost>) {
  const { waiting, focusedDecision, otherPendingApprovalCount = 0 } = useSubagents();
  const { client, onSessionChanged } = useAgentChatClient();
  const [presentedAnswerId, setPresentedAnswerId] = useState<string>();
  const { freshness, interactions } = props.snapshot;
  const canShowChild =
    ((presentedAnswerId === waiting?.answerId || focusedDecision) &&
      freshness.state !== 'retired') ||
    (freshness.state === 'current' && !interactions.some((item) => item.state === 'pending'));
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
  const owner = decision?.interactions.some((item) => item.state === 'pending')
    ? waiting
    : undefined;
  if (owner?.answerId !== presentedAnswerId) setPresentedAnswerId(owner?.answerId);
  let snapshot = props.snapshot;
  if (owner && decision) {
    // Keep this keyed form mounted but read-only until both observations are current.
    const source = freshness.state === 'current' ? decision.freshness : freshness;
    const target =
      focusedDecision &&
      decision.interactions.find(
        (item) =>
          item.state === 'pending' &&
          item.id === focusedDecision.requestId &&
          item.kind === (focusedDecision.kind === 'question' ? 'question' : 'decision'),
      );
    snapshot = {
      interactions: target
        ? [target, ...decision.interactions.filter((item) => item !== target)]
        : decision.interactions,
      freshness: source.state === 'loading' ? { state: 'cached', reason: 'refreshing' } : source,
    };
  }
  return (
    <ConversationInteractionHost
      {...props}
      extraPendingCount={owner ? otherPendingApprovalCount : 0}
      overlayHeader={
        owner?.id ? (
          <SwarmDecisionBannerOverlay
            workerSessionId={owner.id}
            requestId={snapshot.interactions.find((item) => item.state === 'pending')?.id}
          />
        ) : undefined
      }
      sessionId={owner?.id ?? props.sessionId}
      snapshot={snapshot}
      sourceLabel={owner?.description}
    />
  );
}

// Read only this answer. Navigating to the private conversation would replace the user's draft.
export function SubagentDetail({ task, onClose, onStop }: SubagentDetailProps) {
  const { t } = useTranslation();
  const { waiting } = useSubagents();
  const ids = useMemo(() => [task.answerId], [task.answerId]);
  const { answers, isLoading, isError, refetch } = useAgentAnswers(
    task.hasAnswer ? task.id : undefined,
    ids,
  );
  const answer = answers.get(task.answerId);
  const status = subagentStatus(task, waiting);
  const { run, isRunning } = useAsyncAction();
  const [stopResult, setStopResult] = useState<'requested' | 'failed'>();
  const stopping = task.state === 'stopping' || isRunning || stopResult === 'requested';
  const needsResponse =
    task.state === 'running' && waiting?.answerId === task.answerId && !stopping;

  async function stop() {
    if (stopping || !status.active) return;
    const result = await run(onStop);
    if (result.status === 'completed') setStopResult('requested');
    if (result.status === 'failed') setStopResult('failed');
  }

  let footer;
  if (status.active) {
    footer = (
      <ContentStack gap="compact">
        {needsResponse ? (
          <Button onPress={onClose} testID="subagent-respond">
            {t('chat.subagent.respond')}
          </Button>
        ) : null}
        {stopResult === 'failed' && !stopping ? (
          <NoticeLine
            testID="subagent-stop-error"
            tone="danger"
            text={t('chat.subagent.stopFailed')}
          />
        ) : null}
        <Button
          disabled={stopping}
          loading={stopping}
          onPress={stop}
          testID="subagent-stop"
          variant="destructive"
        >
          {stopping ? t('chat.subagent.stopping') : t('chat.subagent.stopTask')}
        </Button>
      </ContentStack>
    );
  } else if (task.state === 'stopped' && answer) {
    footer = <Typography.Caption>{t('chat.message.stopped')}</Typography.Caption>;
  }
  return (
    <MessagePart.Detail
      title={task.description}
      onClose={onClose}
      testID="subagent-detail"
      footer={footer}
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
