import {
  createContext,
  type Dispatch,
  type PropsWithChildren,
  type SetStateAction,
  use,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';

import { useConversationTarget } from '@/frontend/appShell/navigation/chat';
import type { TeamAgent } from '@/shared/contracts/teamAgent';

import type { AgentSummary, ConversationSource, ConversationSummary } from '../../contracts';
import {
  ConversationSourceBoundary,
  useConversationSource,
  useConversationSourceState,
} from '../../ConversationSourceBoundary';
import { useConversationAgents, useConversationSessions } from '../../useConversationCatalog';
import { useTeamAgentState } from '../useTeamAgentState';

type ScopedTeamCatalogOverlay = {
  contextKey: string;
  value: TeamCatalogOverlay;
};

function renderNothing() {
  return null;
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
  const { state } = useTeamAgentState();
  const [overlay, setOverlay] = useState<ScopedTeamCatalogOverlay | null>(null);
  const contextKey = state.context?.key;
  const activeOverlay = contextKey && overlay?.contextKey === contextKey ? overlay.value : null;

  return (
    <>
      {state.context ? (
        <ConversationSourceBoundary
          key={state.context.key}
          source={{ kind: 'team', bindingId: state.context.bindingId }}
          fallback={renderNothing}
        >
          <TeamCatalogOverlayBridge
            contextKey={state.context.key}
            directory={state.agents}
            enabled={enabled}
            loadSessions={loadSessions}
            onChange={setOverlay}
          />
        </ConversationSourceBoundary>
      ) : null}
      <TeamCatalogOverlayContext value={activeOverlay}>{children}</TeamCatalogOverlayContext>
    </>
  );
}

function TeamCatalogOverlayBridge({
  contextKey,
  directory,
  enabled,
  loadSessions,
  onChange,
}: {
  contextKey: string;
  enabled: boolean;
  directory: readonly TeamAgent[];
  loadSessions: boolean;
  onChange: Dispatch<SetStateAction<ScopedTeamCatalogOverlay | null>>;
}) {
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

  useLayoutEffect(() => {
    onChange((current) =>
      current?.contextKey === contextKey && current.value === value
        ? current
        : { contextKey, value },
    );
  }, [contextKey, onChange, value]);

  useLayoutEffect(
    () => () => {
      onChange((current) => (current?.contextKey === contextKey ? null : current));
    },
    [contextKey, onChange],
  );

  return null;
}
