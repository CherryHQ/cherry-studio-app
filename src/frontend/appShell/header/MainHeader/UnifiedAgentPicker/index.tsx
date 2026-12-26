import { useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { useMemo } from 'react';

import {
  ConversationSourceBoundary,
  useConversationAgents,
} from '@/frontend/appShell/conversation';
import {
  TeamCatalogErrorNotice,
  TeamCatalogOverlayProvider,
  useOptionalTeamCatalogOverlay,
} from '@/frontend/appShell/conversation/team';
import {
  type ChatRouteNavigation,
  type ChatRouteParamsInput,
  chatHref,
  chatRouteParams,
  parseChatRoute,
  teamChatHref,
  useOptionalChatSource,
} from '@/frontend/appShell/navigation/chat';
import { destinations } from '@/frontend/appShell/navigation/destinations';
import { AgentPickerSheet } from '@/frontend/components/AgentPicker';

export function UnifiedAgentPicker({
  currentAgentId,
  currentAgentSource,
  open,
  onClose,
  onClosed,
}: {
  currentAgentId?: string;
  currentAgentSource: 'local' | 'team';
  open: boolean;
  onClose(): void;
  onClosed?(): void;
}) {
  return (
    <ConversationSourceBoundary source={{ kind: 'local' }} fallback={() => null}>
      <TeamCatalogOverlayProvider enabled={open}>
        <UnifiedAgentPickerContent
          currentAgentId={currentAgentId}
          currentAgentSource={currentAgentSource}
          open={open}
          onClose={onClose}
          onClosed={onClosed}
        />
      </TeamCatalogOverlayProvider>
    </ConversationSourceBoundary>
  );
}

function UnifiedAgentPickerContent({
  currentAgentId,
  currentAgentSource,
  open,
  onClose,
  onClosed,
}: {
  currentAgentId?: string;
  currentAgentSource: 'local' | 'team';
  open: boolean;
  onClose(): void;
  onClosed?(): void;
}) {
  const localCatalog = useConversationAgents(open);
  const teamOverlay = useOptionalTeamCatalogOverlay();
  const chatSource = useOptionalChatSource();
  const navigation = useNavigation<ChatRouteNavigation>();
  const router = useRouter();
  const route = parseChatRoute(useLocalSearchParams<ChatRouteParamsInput>());
  const workspaceDraftId =
    currentAgentSource === 'local' && route.status === 'ready' && route.target.kind === 'draft'
      ? route.target.workspaceDraftId
      : undefined;

  const items = useMemo(
    () => [...localCatalog.items, ...(teamOverlay?.agents ?? [])],
    [localCatalog.items, teamOverlay?.agents],
  );

  const catalog = useMemo(
    () => ({
      ...localCatalog,
      items,
      isLoading:
        localCatalog.isLoading || (items.length === 0 && Boolean(teamOverlay?.isAgentsLoading)),
      isError: localCatalog.isError && items.length === 0,
    }),
    [items, localCatalog, teamOverlay?.isAgentsLoading],
  );

  return (
    <AgentPickerSheet
      testID="main-header-agent-picker"
      catalog={catalog}
      currentAgentId={currentAgentId}
      currentAgentSource={currentAgentSource}
      notice={
        teamOverlay?.isAgentsError ? (
          <TeamCatalogErrorNotice onRetry={teamOverlay.refetchAgents} />
        ) : undefined
      }
      searchable={Boolean(teamOverlay?.agents.length)}
      open={open}
      onClose={onClose}
      onClosed={onClosed}
      onEdit={(agentId) => router.push(destinations.agentEditor({ agentId }))}
      onCreate={() => router.push(destinations.createAgent({ startChat: true }))}
      onSelect={(agentId, agent) => {
        if (agent.source?.kind === 'team') {
          const target = { bindingId: agent.source.bindingId, agentId };
          if (chatSource) chatSource.openTeam(target);
          else router.replace(teamChatHref(target));
          return;
        }

        const target = {
          agentId,
          kind: 'draft' as const,
          workspaceDraftId,
        };
        if (chatSource) chatSource.openLocal(target);
        else if (currentAgentSource === 'local') navigation.setParams(chatRouteParams(target));
        else router.replace(chatHref(target));
      }}
    />
  );
}
