import BotIcon from '@cherrystudio/app-icons/icons/bot';
import ChevronDownIcon from '@cherrystudio/app-icons/icons/chevron-down';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard, Pressable, Text, View } from 'react-native';

import {
  type ChatRouteParamsInput,
  createChatComposerHandoff,
  createNewConversationHref,
  parseChatRoute,
  useStartNewChat,
} from '@/frontend/appShell/navigation/chat';
import { AgentAvatar } from '@/frontend/components/Avatar';
import { CloudMark } from '@/frontend/components/CloudMark';
import { usePersistCache } from '@/frontend/data';
import { useAgentApiById, useAgentSession } from '@/frontend/hooks/agent';
import type { Agent } from '@/shared/data/types/agent';

export function useMainHeaderAgent() {
  const router = useRouter();
  const params = useLocalSearchParams<ChatRouteParamsInput>();
  const route = parseChatRoute(params);
  const [lastAgentId] = usePersistCache('chat.last_agent_id');
  const routeTarget = route.status === 'ready' ? route.target : undefined;
  const routeAgentId =
    routeTarget?.kind === 'draft'
      ? routeTarget.agentId
      : route.status === 'empty'
        ? (lastAgentId ?? undefined)
        : undefined;
  const sessionId = routeTarget?.kind === 'session' ? routeTarget.sessionId : undefined;
  const session = useAgentSession(sessionId);
  const currentAgentId = session.data?.agentId ?? routeAgentId;
  const { agent } = useAgentApiById(currentAgentId);
  const startNewChat = useStartNewChat();

  const openNewSession = useCallback(() => {
    Keyboard.dismiss();
    if (agent) {
      const { params } = createNewConversationHref({
        agentId: agent.id,
        source: { kind: 'local' },
      });
      router.setParams({
        ...params,
        composerHandoff: createChatComposerHandoff({ attachments: [], draft: '' }),
      });
      return;
    }

    void startNewChat();
  }, [agent, router, startNewChat]);

  return { agent, openNewSession };
}

export function MainHeaderAgentSwitch({ onPress }: { onPress: () => void }) {
  const { t } = useTranslation();
  return (
    <Pressable
      accessibilityLabel={t('agent.actions.switch')}
      accessibilityRole="button"
      className="size-10 shrink-0 flex-row items-center justify-center gap-0.5 rounded-full active:opacity-60"
      hitSlop={2}
      onPress={onPress}
      testID="main-header-agent-switch"
    >
      <BotIcon className="size-4.5 text-foreground" strokeWidth={1.8} />
      <ChevronDownIcon className="size-2.5 text-foreground" strokeWidth={1.8} />
    </Pressable>
  );
}

export function MainHeaderAgentLabel({
  agent,
  onPress,
}: {
  onPress?: () => void;
  agent: Pick<Agent, 'name'> &
    Partial<Pick<Agent, 'avatar' | 'avatarUri'>> & { emoji?: string; isCloud?: boolean };
}) {
  const { t } = useTranslation();
  const Container = onPress ? Pressable : View;
  return (
    <Container
      accessible
      accessibilityLabel={
        agent.isCloud ? `${agent.name}, ${t('teamAgent.cloudExecution')}` : agent.name
      }
      accessibilityRole={onPress ? 'button' : 'text'}
      onPress={onPress}
      hitSlop={onPress ? 8 : undefined}
      className={`min-h-10 max-w-56 min-w-0 shrink flex-row items-center gap-2 rounded-full px-3 py-1${onPress ? ' active:opacity-60' : ''}`}
      testID="current-agent-label"
    >
      <AgentAvatar
        avatar={agent.avatar}
        emoji={agent.emoji}
        name={agent.name}
        size={24}
        uri={agent.avatarUri}
      />
      <View className="min-w-0 shrink flex-row items-center gap-1.5">
        <Text
          className="min-w-0 shrink font-medium text-base text-foreground"
          ellipsizeMode="tail"
          maxFontSizeMultiplier={1.2}
          numberOfLines={1}
        >
          {agent.name}
        </Text>
        {agent.isCloud ? <CloudMark /> : null}
      </View>
    </Container>
  );
}
