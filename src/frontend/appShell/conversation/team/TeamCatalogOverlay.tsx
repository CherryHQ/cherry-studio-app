import { createContext, type PropsWithChildren, type ReactNode, use, useMemo } from 'react';

import { useConversationTarget } from '@/frontend/appShell/navigation/chat';
import type { TeamAgent } from '@/shared/contracts/teamAgent';

import type { AgentSummary, ConversationSource, ConversationSummary } from '../contracts';
import {
  ConversationSourceBoundary,
  ConversationSourceScope,
  useConversationSource,
  useConversationSourceState,
} from '../ConversationSourceBoundary';
import { useConversationAgents, useConversationSessions } from '../useConversationCatalog';
import { useTeamAgentState } from './useTeamAgentState';

function renderPrimaryScopeFallback(primarySource: ConversationSource, children: ReactNode) {
  return <ConversationSourceScope value={primarySource}>{children}</ConversationSourceScope>;
}

export type TeamCatalogOverlay = {
  source: ConversationSource;
  agents: readonly AgentSummary[];
  sessions: readonly ConversationSummary[];
  selectedSessionId?: string;
  isAgentsLoading?: boolean;
  isAgentsError: boolean;
  refetchAgents(): void;
};

const TeamCatalogOverlayContext = createContext<TeamCatalogOverlay | null>(null);

/** Reads the phone's overlaid Team Agent catalog when mounted; returns null elsewhere. */
export function useOptionalTeamCatalogOverlay() {
  return use(TeamCatalogOverlayContext);
}

/**
 * Exposes the enterprise Team Agent catalog alongside the local conversation source without
 * shadowing `ConversationSourceBoundary` for its children.
 */
export function TeamCatalogOverlayProvider({
  enabled = true,
  loadSessions = false,
  children,
}: PropsWithChildren<{
  enabled?: boolean;
  loadSessions?: boolean;
}>) {
  const primarySource = useConversationSource();
  const { state } = useTeamAgentState();

  if (!state.context) {
    return children;
  }

  return (
    <ConversationSourceBoundary
      key={state.context.key}
      source={{ kind: 'team', bindingId: state.context.bindingId }}
      fallback={() => renderPrimaryScopeFallback(primarySource, children)}
    >
      <TeamCatalogOverlayReader
        directory={state.agents}
        enabled={enabled}
        loadSessions={loadSessions}
        primarySource={primarySource}
      >
        {children}
      </TeamCatalogOverlayReader>
    </ConversationSourceBoundary>
  );
}

function TeamCatalogOverlayReader({
  children,
  directory,
  enabled,
  loadSessions,
  primarySource,
}: PropsWithChildren<{
  enabled: boolean;
  directory: readonly TeamAgent[];
  loadSessions: boolean;
  primarySource: ConversationSource;
}>) {
  const source = useConversationSource();
  const { availability } = useConversationSourceState();
  const agentsQuery = useConversationAgents(enabled);
  const sessionsQuery = useConversationSessions(undefined, enabled && loadSessions);
  const target = useConversationTarget(source.ref);
  const { isError, isLoading, items, refetch } = agentsQuery;
  const agents = useMemo(() => {
    const portraits = new Map(directory.map((agent) => [agent.id, agent.avatarUri]));
    return items.map((agent) => {
      const avatarUri = portraits.get(agent.id);
      return agent.avatarUri === avatarUri ? agent : { ...agent, avatarUri };
    });
  }, [directory, items]);
  const isAgentsError = availability.state === 'enabled' && isError;
  const value = useMemo<TeamCatalogOverlay>(
    () => ({
      source,
      agents,
      sessions: sessionsQuery.items,
      selectedSessionId: target.sessionId,
      isAgentsLoading: isLoading,
      isAgentsError,
      refetchAgents: () => void refetch(),
    }),
    [source, agents, isLoading, isAgentsError, refetch, sessionsQuery.items, target.sessionId],
  );

  return (
    <TeamCatalogOverlayContext value={value}>
      <ConversationSourceScope value={primarySource}>{children}</ConversationSourceScope>
    </TeamCatalogOverlayContext>
  );
}
