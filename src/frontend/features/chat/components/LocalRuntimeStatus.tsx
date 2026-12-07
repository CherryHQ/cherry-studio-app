import { ContentState } from '@cherrystudio/ui/components';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';

import { useFeedbackActions } from '@/frontend/appShell/feedback';
import { useStartNewChat } from '@/frontend/appShell/navigation/chat';
import { useLockTabBarMinimize } from '@/frontend/appShell/navigationShell/state';
import { AgentProtocolError } from '@/shared/contracts/agent';
import { diagnosticIdentifier } from '@/shared/utils/diagnosticIdentifier';

import { useAgentChatClient, useAgentRuntimeStatus } from '../runtime';

function LocalRuntimeErrorState({ error, sessionId }: { error: unknown; sessionId: string }) {
  const { t } = useTranslation();
  const { client } = useAgentChatClient();
  const startNewChat = useStartNewChat();
  const { openFeedback } = useFeedbackActions();
  const protocolError = error instanceof AgentProtocolError ? error.view : undefined;
  const recoveryFailed = protocolError?.code === 'SESSION_RECOVERY_FAILED';
  const storageUnavailable =
    protocolError?.code === 'EXECUTION_UNAVAILABLE' && protocolError.retryable === false;
  const retryAction = {
    children: t('common.retry'),
    onPress: () => {
      void client.refresh(sessionId).catch(() => {});
    },
  };
  const reportAction = {
    children: t('diagnosis.feedback'),
    onPress: () => {
      void openFeedback({
        executionSource: 'local',
        feature: 'chat',
        sessionId: diagnosticIdentifier(sessionId),
      });
    },
  };

  return (
    <ContentState.Error
      title={t(
        recoveryFailed
          ? 'chat.runtime.sessionRecoveryFailed'
          : storageUnavailable
            ? 'chat.runtime.sessionUnavailable'
            : 'chat.runtime.failed',
      )}
      primaryAction={
        recoveryFailed
          ? {
              children: t('navigation.newChat'),
              onPress: () => {
                void startNewChat();
              },
            }
          : retryAction
      }
      secondaryAction={recoveryFailed || storageUnavailable ? reportAction : undefined}
    />
  );
}

/** Transient engine state; it never rewrites a turn that can resume from durable storage. */
export const LocalRuntimeStatus = memo(function LocalRuntimeStatus({
  sessionId,
}: {
  sessionId: string;
}) {
  const { t } = useTranslation();
  const state = useAgentRuntimeStatus(sessionId);
  const failed = state.status === 'error';
  const notice = state.isPaused
    ? t('chat.runtime.paused')
    : state.contextStatus === 'compacting'
      ? t('chat.compaction.compacting')
      : state.isRetrying
        ? t('chat.runtime.retrying')
        : state.contextStatus === 'compaction-failed'
          ? t('chat.compaction.failed')
          : null;
  useLockTabBarMinimize(failed || Boolean(notice));
  if (!failed && !notice) return null;
  return (
    <View className="px-4 py-2">
      {failed ? (
        <LocalRuntimeErrorState error={state.error} sessionId={sessionId} />
      ) : (
        <Text
          accessibilityLiveRegion="polite"
          className="text-center text-xs text-muted-foreground"
        >
          {notice}
        </Text>
      )}
    </View>
  );
});
