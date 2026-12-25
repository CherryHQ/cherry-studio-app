import { ContentState } from '@cherrystudio/ui/components';
import { ContentStack, StateRegion } from '@cherrystudio/ui/layout';
import type { ReactNode } from 'react';

import type { useRestoreChatRoute } from '@/frontend/appShell/navigation/chat';
import { useI18n } from '@/frontend/i18n';

import { ChatEmptyState } from '../ChatWorkspace';

export function ChatRouteResolver({
  restoreState,
  retry,
}: Pick<ReturnType<typeof useRestoreChatRoute>, 'restoreState' | 'retry'>) {
  const { t } = useI18n();

  if (restoreState.status === 'loading' || restoreState.status === 'ready') {
    return (
      <ChatRouteResolverLayout>
        <ContentState.Loading title={t('session.list.loading')} />
      </ChatRouteResolverLayout>
    );
  }

  if (restoreState.status === 'error') {
    return (
      <ChatRouteResolverLayout>
        <StateRegion spacing="wide">
          <ContentState.Error
            primaryAction={{
              children: t('agent.actions.retry'),
              onPress: retry,
            }}
            title={t('navigation.chatsLoadFailed')}
          />
        </StateRegion>
      </ChatRouteResolverLayout>
    );
  }

  return (
    <ChatRouteResolverLayout>
      <ChatEmptyState />
    </ChatRouteResolverLayout>
  );
}

function ChatRouteResolverLayout({ children }: { children: ReactNode }) {
  return (
    <ContentStack justify="center" size="fill">
      {children}
    </ContentStack>
  );
}
