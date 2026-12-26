import BotIcon from '@cherrystudio/app-icons/icons/bot';
import type { CherryIpState } from '@cherrystudio/cherry-avatar';
import { AvatarNamePill, Toolbar } from '@cherrystudio/ui/components';
import { useIsFocused, useLocalSearchParams, useNavigation } from 'expo-router';
import { useCallback, useLayoutEffect, useState } from 'react';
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
import { useI18n } from '@/frontend/i18n';
import type { Agent } from '@/shared/data/types/agent';

export function useMainHeaderAgent() {
  const navigation = useNavigation<{ setParams(params: ChatRouteParamsInput): void }>();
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
      navigation.setParams({
        ...params,
        composerHandoff: createChatComposerHandoff({ attachments: [], draft: '' }),
      });
      return;
    }

    void startNewChat();
  }, [agent, navigation, startNewChat]);

  return { agent, openNewSession };
}

export function MainHeaderAgentSwitch({ onPress }: { onPress: () => void }) {
  const { t } = useI18n();
  return (
    <Toolbar.Switcher
      icon={BotIcon}
      testID="main-header-agent-switch"
      accessibilityLabel={t('agent.actions.switch')}
      onPress={onPress}
    />
  );
}

function ActiveHeaderAvatarMotionObserver({
  onAnimatedChange,
}: {
  onAnimatedChange: (animated: boolean) => void;
}) {
  const isFocused = useIsFocused();
  const presence = useOptionalSidebarPresence();
  const animated = isFocused && presence !== 'open';
  useLayoutEffect(() => {
    onAnimatedChange(animated);
  }, [animated, onAnimatedChange]);
  return null;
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
  const { t } = useI18n();
  const recordGuideAction = useRecordGuideAction();
  const [canAnimateActive, setCanAnimateActive] = useState(true);
  const handlePress = onPress
    ? () => {
        recordGuideAction('chat.agent_header_opened');
        onPress();
      }
    : undefined;
  const label = agent.isCloud ? `${agent.name}, ${t('teamAgent.cloudExecution')}` : agent.name;
  const isActive = agentActivity !== 'idle';
  return (
    <FeatureGuideTarget targetId="chat.agent_header">
      {isActive ? (
        <ActiveHeaderAvatarMotionObserver onAnimatedChange={setCanAnimateActive} />
      ) : null}
      <AvatarNamePill.Stack
        avatar={
          <AgentAvatar
            accessibilityLabel={label}
            animated={isActive && canAnimateActive}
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
