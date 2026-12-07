import { ContentState } from '@cherrystudio/ui/components';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';

import { useLockTabBarMinimize } from '@/frontend/appShell/navigationShell/state';
import { AgentProtocolError } from '@/shared/contracts/agent';

import { useAgentChatClient, useAgentRuntimeStatus } from '../runtime';

/** Transient engine state; it never rewrites a turn that can resume from durable storage. */
export const LocalRuntimeStatus = memo(function LocalRuntimeStatus({
  sessionId,
}: {
  sessionId: string;
}) {
  const { t } = useTranslation();
  const { client } = useAgentChatClient();
  const state = useAgentRuntimeStatus(sessionId);
  const failed = state.status === 'error';
  const error = state.error instanceof AgentProtocolError ? state.error.view : undefined;
  const recoveryFailed = error?.code === 'SESSION_RECOVERY_FAILED';
  const storageUnavailable = error?.code === 'EXECUTION_UNAVAILABLE' && error.retryable === false;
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
        <ContentState.Error
          title={t(
            recoveryFailed
              ? 'chat.runtime.sessionRecoveryFailed'
              : storageUnavailable
                ? 'chat.runtime.sessionUnavailable'
                : 'chat.runtime.failed',
          )}
          primaryAction={
            recoveryFailed || storageUnavailable
              ? undefined
              : {
                  children: t('common.retry'),
                  onPress: () => {
                    void client.refresh(sessionId).catch(() => {});
                  },
                }
          }
        />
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
