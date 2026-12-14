import { ContentState } from '@cherrystudio/ui/components';
import { ContentStack, StateRegion } from '@cherrystudio/ui/layout';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import type { useRestoreChatRoute } from '@/frontend/appShell/navigation/chat';

import { ChatEmptyState } from '../ChatWorkspace';

export function ChatRouteResolver({
  restoreState,
  retry,
}: Pick<ReturnType<typeof useRestoreChatRoute>, 'restoreState' | 'retry'>) {
  const { t } = useTranslation();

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
      <ChatEmptyState contentBottomInset={12} />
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
