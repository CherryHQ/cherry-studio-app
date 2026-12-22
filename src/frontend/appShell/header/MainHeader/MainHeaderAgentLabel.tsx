import BotIcon from '@cherrystudio/app-icons/icons/bot';
import type { CherryIpState } from '@cherrystudio/cherry-avatar';
import { AvatarNamePill, Toolbar } from '@cherrystudio/ui/components';
import { useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard } from 'react-native';

import { FeatureGuideTarget, useRecordGuideAction } from '@/frontend/appShell/featureGuide';
import {
  type ChatRouteParamsInput,
  createChatComposerHandoff,
  createNewConversationHref,
  parseChatRoute,
  useStartNewChat,
} from '@/frontend/appShell/navigation/chat';
import { useOptionalSidebarPresence } from '@/frontend/appShell/sidebar';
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
    <Toolbar.Switcher
      icon={BotIcon}
      testID="main-header-agent-switch"
      accessibilityLabel={t('agent.actions.switch')}
      onPress={onPress}
    />
  );
}

type HeaderAgentAvatarProps = {
  accessibilityLabel: string;
  agent: Pick<Agent, 'name'> &
    Partial<Pick<Agent, 'avatar' | 'avatarUri'>> & { emoji?: string; isCloud?: boolean };
  agentActivity: CherryIpState;
  onPress?: () => void;
};

function ActiveHeaderAgentAvatar({
  accessibilityLabel,
  agent,
  agentActivity,
  onPress,
}: HeaderAgentAvatarProps) {
  const isFocused = useIsFocused();
  const presence = useOptionalSidebarPresence();
  return (
    <AgentAvatar
      accessibilityLabel={accessibilityLabel}
      animated={isFocused && presence !== 'open'}
      avatar={agent.avatar}
      badge={agent.isCloud ? <CloudMark /> : undefined}
      cherryState={agentActivity}
      emoji={agent.emoji}
      name={agent.name}
      onPress={onPress}
      testID="current-agent-label"
      uri={agent.avatarUri}
      variant="mirror"
    />
  );
}

export function MainHeaderAgentLabel({
  agent,
  agentActivity = 'idle',
  onPress,
  pressed = false,
}: {
  agent: Pick<Agent, 'name'> &
    Partial<Pick<Agent, 'avatar' | 'avatarUri'>> & { emoji?: string; isCloud?: boolean };
  agentActivity?: CherryIpState;
  onPress?: () => void;
  pressed?: boolean;
}) {
  const { t } = useTranslation();
  const recordGuideAction = useRecordGuideAction();
  const handlePress = onPress
    ? () => {
        recordGuideAction('chat.agent_header_opened');
        onPress();
      }
    : undefined;
  const label = agent.isCloud ? `${agent.name}, ${t('teamAgent.cloudExecution')}` : agent.name;
  return (
    <FeatureGuideTarget targetId="chat.agent_header">
      <AvatarNamePill.Stack
        avatar={
          agentActivity === 'idle' ? (
            <AgentAvatar
              accessibilityLabel={label}
              animated={false}
              avatar={agent.avatar}
              badge={agent.isCloud ? <CloudMark /> : undefined}
              cherryState={agentActivity}
              emoji={agent.emoji}
              name={agent.name}
              onPress={handlePress}
              testID="current-agent-label"
              uri={agent.avatarUri}
              variant="mirror"
            />
          ) : (
            <ActiveHeaderAgentAvatar
              accessibilityLabel={label}
              agent={agent}
              agentActivity={agentActivity}
              onPress={handlePress}
            />
          )
        }
        pressed={pressed}
      >
        <AvatarNamePill
          accessibilityLabel={label}
          name={agent.name}
          onPress={handlePress}
          testID="current-agent-name-pill"
        />
      </AvatarNamePill.Stack>
    </FeatureGuideTarget>
  );
}
