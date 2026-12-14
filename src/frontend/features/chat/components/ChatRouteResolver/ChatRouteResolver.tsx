import { ContentState } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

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
        <View className="px-8">
          <ContentState.Error
            primaryAction={{
              children: t('agent.actions.retry'),
              onPress: retry,
            }}
            title={t('navigation.chatsLoadFailed')}
          />
        </View>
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
