import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, type PropsWithChildren, use, useEffect } from 'react';

import { useBackendModule } from '@/frontend/data';
import type { SubagentProtocol, SubagentSummary } from '@/shared/contracts/agent';

type Workspace = { tasks: SubagentSummary[]; current?: SubagentSummary };
const EMPTY: Workspace = { tasks: [] };
const Subagents = createContext<Workspace>(EMPTY);
export function useSubagents() {
  return use(Subagents);
}

export function SubagentProvider({
  sessionId,
  children,
}: PropsWithChildren<{ sessionId?: string }>) {
  const agent = useBackendModule('agent');
  if (!agent.subagents) return children;
  return (
    <SessionTasks sessionId={sessionId ?? ''} service={agent.subagents}>
      {children}
    </SessionTasks>
  );
}

// One subscription for the chat, including tool rows rendered inside its detail overlays.
function SessionTasks({
  sessionId,
  service,
  children,
}: PropsWithChildren<{ sessionId: string; service: SubagentProtocol }>) {
  const agent = useBackendModule('agent');
  const cache = useQueryClient();
  const query = useQuery({
    queryKey: ['agent-subagents', sessionId],
    enabled: !!sessionId,
    networkMode: 'always',
    gcTime: 0,
    queryFn: async (): Promise<Workspace> => {
      const child = await service.get(sessionId);
      const tasks = await service.list(child?.parentId ?? sessionId);
      return { tasks, current: child ? tasks.find((task) => task.id === child.id) : undefined };
    },
  });
  useEffect(() => {
    if (!sessionId) return;
    const refresh = () => {
      void cache.invalidateQueries({ queryKey: ['agent-subagents', sessionId] });
    };
    const unsubscribe = service.subscribe(refresh);
    const unsubscribeStatus = agent.subscribeSessionStatuses(refresh);
    return () => {
      unsubscribe();
      unsubscribeStatus();
    };
  }, [agent, cache, service, sessionId]);
  return <Subagents value={query.data ?? EMPTY}>{children}</Subagents>;
}
