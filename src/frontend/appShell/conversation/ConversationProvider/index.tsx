import { useQueryClient } from '@tanstack/react-query';
import { createContext, type PropsWithChildren, use, useEffect, useRef, useState } from 'react';

import { queryKeys, useApiClient, useBackendModule } from '@/frontend/data';
import { cacheService } from '@/frontend/data/CacheService';
import { removeCardDrafts } from '@/frontend/data/cardDrafts';

import { subscribeCatalogDirectoryChanges } from '../conversationCatalogCache';
import { createConversationSources } from '../createConversationSources';
import { retainLocalCatalogSubscription } from '../localCatalogSubscription';

const ConversationContext = createContext<ReturnType<typeof createConversationSources> | null>(
  null,
);

/** Owns the catalog sources the sidebar, Agent picker and remote chat retain. */
export function ConversationProvider({ children }: PropsWithChildren) {
  const agent = useBackendModule('agent');
  const storage = useBackendModule('storage');
  const remoteAgent = useBackendModule('remoteAgent');
  const teamAgent = useBackendModule('teamAgent');
  const account = useBackendModule('account');
  const api = useApiClient();
  const queryClient = useQueryClient();
  const [sources] = useState(() =>
    createConversationSources({
      agent,
      remoteAgent,
      teamAgent,
      api,
      readMarks: {
        get: (id) => cacheService.get(`chat.last_seen_turn.${id}`),
        subscribe: (id, listener) => {
          const key = `chat.last_seen_turn.${id}` as const;
          cacheService.registerHook(key);
          const unsubscribe = cacheService.subscribe(key, listener);
          return () => {
            unsubscribe();
            cacheService.unregisterHook(key);
          };
        },
      },
      onSessionChanged: (sessionId, action) => {
        if (action === 'remove') void removeCardDrafts(storage, { sessionId });
        void queryClient.invalidateQueries({ queryKey: queryKeys.agentSessions.all() });
        void queryClient.invalidateQueries({ queryKey: queryKeys.agentSessions.detail(sessionId) });
      },
    }),
  );
  useEffect(() => subscribeCatalogDirectoryChanges(api, queryClient), [api, queryClient]);
  useEffect(() => {
    const local = sources.peek({ kind: 'local' });
    return local ? retainLocalCatalogSubscription(queryClient, local) : undefined;
  }, [queryClient, sources]);
  useEffect(() => {
    let key: string | undefined;
    let unsubscribeTeam: (() => void) | undefined;
    const clearTeamCatalog = () => {
      const filters = {
        predicate: (query: { queryKey: readonly unknown[] }) =>
          query.queryKey[0] === 'conversation-catalog' &&
          (query.queryKey[1] as { kind?: string })?.kind === 'team',
      };
      void queryClient.cancelQueries(filters);
      queryClient.removeQueries(filters);
    };
    const syncSubscription = (initial: boolean) => {
      if (!account.getState().isEnterprise) {
        unsubscribeTeam?.();
        unsubscribeTeam = undefined;
        if (key !== undefined) {
          key = undefined;
          clearTeamCatalog();
        }
        return;
      }
      const next = teamAgent.getState().context?.key;
      if (!initial && key !== next) clearTeamCatalog();
      key = next;
      unsubscribeTeam ??= teamAgent.subscribe(() => {
        const current = teamAgent.getState().context?.key;
        if (key === current) return;
        key = current;
        clearTeamCatalog();
      });
    };
    syncSubscription(true);
    const unsubscribeAccount = account.subscribe(() => syncSubscription(false));
    return () => {
      unsubscribeAccount();
      unsubscribeTeam?.();
    };
  }, [account, teamAgent, queryClient]);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      // Strict Mode replays setup synchronously; only the actual app-owner release disposes sources.
      queueMicrotask(() => {
        if (!mounted.current) sources.dispose();
      });
    };
  }, [sources]);
  return <ConversationContext value={sources}>{children}</ConversationContext>;
}
export function useConversationSources() {
  const sources = use(ConversationContext);
  if (!sources) throw new Error('Conversation consumers require ConversationProvider');
  return sources;
}
