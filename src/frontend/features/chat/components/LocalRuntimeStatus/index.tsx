import { ContentState, Typography } from '@cherrystudio/ui/components';
import { StateRegion } from '@cherrystudio/ui/layout';
import { memo } from 'react';

import { useFeedbackActions } from '@/frontend/appShell/feedback';
import { useStartNewChat } from '@/frontend/appShell/navigation/chat';
import { useI18n } from '@/frontend/i18n';
import { AgentProtocolError } from '@/shared/contracts/agent';
import { diagnosticIdentifier } from '@/shared/utils/diagnosticIdentifier';

import { useAgentChatClient, useAgentRuntimeStatus } from '../../runtime';

function LocalRuntimeErrorState({
  agentId,
  error,
  sessionId,
}: {
  agentId?: string;
  error: unknown;
  sessionId: string;
}) {
  const { t } = useI18n();
  const { client } = useAgentChatClient();
  const startNewChat = useStartNewChat();
  const { openFeedback } = useFeedbackActions();
  const protocolError = error instanceof AgentProtocolError ? error.view : undefined;
  const recoveryFailed = protocolError?.code === 'SESSION_RECOVERY_FAILED';
  const safeAgentId = diagnosticIdentifier(agentId);
  const safeErrorCode = diagnosticIdentifier(protocolError?.code);
  const reportAction = {
    children: t('diagnosis.feedback'),
    onPress: () => {
      void openFeedback({
        executionSource: 'local',
        feature: 'chat',
        sessionId: diagnosticIdentifier(sessionId),
        ...(safeAgentId ? { agentId: safeAgentId } : {}),
        ...(safeErrorCode ? { error: { code: safeErrorCode } } : {}),
      });
    },
  };

  if (protocolError?.code === 'EXECUTION_UNAVAILABLE' && !protocolError.retryable) {
    return (
      <ContentState.Error
        title={t('chat.runtime.sessionUnavailable')}
        primaryAction={reportAction}
      />
    );
  }

  return (
    <ContentState.Error
      title={t(recoveryFailed ? 'chat.runtime.sessionRecoveryFailed' : 'chat.runtime.failed')}
      primaryAction={
        recoveryFailed
          ? {
              children: t('navigation.newChat'),
              onPress: () => {
                void startNewChat();
              },
            }
          : {
              children: t('common.retry'),
              onPress: () => {
                void client.refresh(sessionId).catch(() => {});
              },
            }
      }
      secondaryAction={recoveryFailed ? reportAction : undefined}
    />
  );
}

/** Transient engine state; it never rewrites a turn that can resume from durable storage. */
export const LocalRuntimeStatus = memo(function LocalRuntimeStatus({
  agentId,
  sessionId,
}: {
  agentId?: string;
  sessionId: string;
}) {
  const { t } = useI18n();
  const state = useAgentRuntimeStatus(sessionId);
  const failed =
    state.status === 'error' &&
    !(state.error instanceof AgentProtocolError && state.error.view.code === 'AGENT_NOT_FOUND');
  const notice = state.isPaused
    ? t('chat.runtime.paused')
    : state.contextStatus === 'compacting'
      ? t('chat.compaction.compacting')
      : state.isRetrying
        ? t('chat.runtime.retrying')
        : state.contextStatus === 'compaction-failed'
          ? t('chat.compaction.failed')
          : null;
  if (!failed && !notice) return null;
  return (
    <StateRegion spacing="strip">
      {failed ? (
        <LocalRuntimeErrorState agentId={agentId} error={state.error} sessionId={sessionId} />
      ) : (
        <Typography.Caption accessibilityLiveRegion="polite" align="center">
          {notice}
        </Typography.Caption>
      )}
    </StateRegion>
  );
});
