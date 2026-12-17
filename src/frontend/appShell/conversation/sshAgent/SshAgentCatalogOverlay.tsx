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

import type { AgentSummary, ConversationSource, ConversationSummary } from '../contracts';
import { ConversationSourceBoundary, useConversationSource } from '../ConversationSourceBoundary';
import { useConversationAgents, useConversationSessions } from '../useConversationCatalog';
import { useSshCodingAgentHosts } from './useSshCodingAgent';

function renderNothing() {
  return null;
}

type HostCatalogEntry = {
  profileId: string;
  source: ConversationSource;
  agents: readonly AgentSummary[];
  sessions: readonly ConversationSummary[];
  selectedSessionId?: string;
};

export type SshAgentCatalogOverlay = {
  sourcesByProfileId: ReadonlyMap<string, ConversationSource>;
  agents: readonly AgentSummary[];
  sessions: readonly ConversationSummary[];
  selectedSessionIdsByProfileId: ReadonlyMap<string, string | undefined>;
};

const SshAgentCatalogOverlayContext = createContext<SshAgentCatalogOverlay | null>(null);

/** Reads overlaid SSH host coding-agent catalogs when mounted; returns null elsewhere. */
export function useOptionalSshAgentCatalogOverlay() {
  return use(SshAgentCatalogOverlayContext);
}

/**
 * Exposes probed/active SSH host coding agents alongside local and Team entries in the sidebar
 * without shadowing the primary `ConversationSourceBoundary`.
 */
export function SshAgentCatalogOverlayProvider({
  enabled = true,
  loadSessions = false,
  children,
}: PropsWithChildren<{
  enabled?: boolean;
  loadSessions?: boolean;
}>) {
  const hosts = useSshCodingAgentHosts();
  const [entries, setEntries] = useState<Readonly<Record<string, HostCatalogEntry>>>({});

  const activeProfileIds = useMemo(() => new Set(hosts.map((host) => host.profileId)), [hosts]);

  const value = useMemo<SshAgentCatalogOverlay | null>(() => {
    const activeEntries = hosts
      .map((host) => entries[host.profileId])
      .filter((entry): entry is HostCatalogEntry => Boolean(entry));
    if (activeEntries.length === 0) return null;
    const sourcesByProfileId = new Map<string, ConversationSource>();
    const selectedSessionIdsByProfileId = new Map<string, string | undefined>();
    const agents: AgentSummary[] = [];
    const sessions: ConversationSummary[] = [];
    for (const entry of activeEntries) {
      if (!activeProfileIds.has(entry.profileId)) continue;
      sourcesByProfileId.set(entry.profileId, entry.source);
      selectedSessionIdsByProfileId.set(entry.profileId, entry.selectedSessionId);
      agents.push(...entry.agents);
      sessions.push(...entry.sessions);
    }
    return {
      sourcesByProfileId,
      agents,
      sessions,
      selectedSessionIdsByProfileId,
    };
  }, [activeProfileIds, entries, hosts]);

  return (
    <>
      {hosts.map((host) => (
        <ConversationSourceBoundary
          key={`${host.profileId}:${host.profileRevision}`}
          source={{ kind: 'ssh-agent', profileId: host.profileId }}
          fallback={renderNothing}
        >
          <SshAgentHostOverlayBridge
            profileId={host.profileId}
            enabled={enabled}
            loadSessions={loadSessions}
            onChange={setEntries}
          />
        </ConversationSourceBoundary>
      ))}
      <SshAgentCatalogOverlayContext value={value}>{children}</SshAgentCatalogOverlayContext>
    </>
  );
}

function SshAgentHostOverlayBridge({
  profileId,
  enabled,
  loadSessions,
  onChange,
}: {
  profileId: string;
  enabled: boolean;
  loadSessions: boolean;
  onChange: Dispatch<SetStateAction<Readonly<Record<string, HostCatalogEntry>>>>;
}) {
  const source = useConversationSource();
  const agentsQuery = useConversationAgents(enabled);
  const sessionsQuery = useConversationSessions(undefined, enabled && loadSessions);
  const target = useConversationTarget(source.ref);

  const entry = useMemo<HostCatalogEntry>(
    () => ({
      profileId,
      source,
      agents: agentsQuery.items,
      sessions: sessionsQuery.items,
      selectedSessionId: target.sessionId,
    }),
    [agentsQuery.items, profileId, sessionsQuery.items, source, target.sessionId],
  );

  useLayoutEffect(() => {
    onChange((current) =>
      current[profileId] === entry ? current : { ...current, [profileId]: entry },
    );
  }, [entry, onChange, profileId]);

  useLayoutEffect(
    () => () => {
      onChange((current) => {
        if (!(profileId in current)) return current;
        const { [profileId]: _removed, ...rest } = current;
        return rest;
      });
    },
    [onChange, profileId],
  );

  return null;
}
