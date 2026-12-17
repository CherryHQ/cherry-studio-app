import type { BuiltInSkillName } from '@cherrystudio/mobile-skills';
import { useToast } from '@cherrystudio/ui/components';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  chatHref,
  createChatComposerHandoff,
  createNewConversationHref,
  parseChatRoute,
  type ChatRouteParamsInput,
} from '@/frontend/appShell/navigation/chat';
import { useApiClient, usePersistCache } from '@/frontend/data';
import { useAgentApiById, useAgentSession, useAgentsApi } from '@/frontend/hooks/agent';
import { loggerService } from '@/shared/core/logger/LoggerService';
import type { SkillAction } from '@/shared/data/types/skill';

const logger = loggerService.withContext('StartSkillChat');

/**
 * Open a fresh editable draft; preparing or installing starts only after the user sends.
 * Installation in chat belongs to standard Agents: a minimal current Agent has no such entry.
 */
export function useStartSkillChat() {
  const router = useRouter();
  const api = useApiClient();
  const route = parseChatRoute(useLocalSearchParams<ChatRouteParamsInput>());
  const target = route.status === 'ready' ? route.target : undefined;
  const session = useAgentSession(target?.kind === 'session' ? target.sessionId : undefined);
  const currentAgentId = target?.kind === 'draft' ? target.agentId : session.data?.agentId;
  const currentAgent = useAgentApiById(currentAgentId).agent;
  // A session still loading has a current Agent whose mode is unknown, never a free choice.
  const isAvailable = target ? currentAgent?.mode === 'standard' : true;
  const [lastAgentId] = usePersistCache('chat.last_agent_id');
  const agents = useAgentsApi({ enabled: false });
  const { t } = useTranslation();
  const { toast } = useToast();
  const opening = useRef(false);
  const [isOpening, setIsOpening] = useState(false);

  async function open(
    action: SkillAction | { skillName: BuiltInSkillName; draft: string } = 'find-and-install',
  ) {
    if (opening.current || !isAvailable) return;
    opening.current = true;
    setIsOpening(true);
    try {
      const result = await agents.refetch();
      if (result.error) throw result.error;
      const available = (result.data?.items ?? agents.agents).filter(
        (agent) => agent.mode === 'standard',
      );
      // A report opened from Home has no route Agent. Prefer the last local chat if still eligible.
      const lastAgent =
        typeof action === 'string'
          ? undefined
          : available.find((agent) => agent.id === lastAgentId);
      const agentId = target
        ? available.find((agent) => agent.id === currentAgentId)?.id
        : (lastAgent ?? available[0])?.id;
      if (!agentId) {
        if (target) return;
        toast.show({ label: t('skills.chatRequiresStandardAgent'), variant: 'danger' });
        router.push('/agents');
        return;
      }
      // Only attach an explicit mention if the composer itself can select this package.
      // Otherwise the named request goes through the normal built-in offer and consent flow.
      let composerHandoff: string;
      if (typeof action === 'string') {
        composerHandoff = createChatComposerHandoff({
          attachments: [],
          draft: '',
          skillAction: action,
        });
      } else {
        const { items } = await api.get('/skills', {
          query: { agentId, scope: 'composer', search: action.skillName },
        });
        const installed = items.find(
          (item) =>
            item.source === 'builtin' && item.name === action.skillName && !item.isPackageMissing,
        );
        composerHandoff = createChatComposerHandoff({
          attachments: [],
          draft: action.draft,
          ...(installed ? { skill: { id: installed.id, name: installed.name } } : {}),
        });
      }
      const href =
        typeof action === 'string'
          ? chatHref({ agentId, composerHandoff, kind: 'draft' })
          : {
              pathname: '/' as const,
              params: {
                ...createNewConversationHref({ agentId, source: { kind: 'local' } }).params,
                composerHandoff,
              },
            };
      if (router.canDismiss()) router.dismissTo(href);
      else router.replace(href);
    } catch (error) {
      logger.warn('Failed to open Skill conversation', error as Error);
      toast.show({ label: t('skills.loadFailed'), variant: 'danger' });
    } finally {
      opening.current = false;
      setIsOpening(false);
    }
  }

  return { isAvailable, isOpening, open };
}
