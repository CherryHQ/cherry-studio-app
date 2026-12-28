import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createContext,
  type ComponentType,
  type PropsWithChildren,
  use,
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';

import { useBackendModule } from '@/frontend/data';
import type { SubagentActivity } from '@/shared/contracts/agent';

import { countPendingSubagentApprovals, pendingSubagent } from '../subagentStatus';

type SubagentContextValue = {
  tasks: readonly SubagentActivity[];
  waiting?: SubagentActivity;
  otherPendingApprovalCount?: number;
  open?: (task: SubagentActivity) => void;
};
const EMPTY: readonly SubagentActivity[] = [];
const Subagents = createContext<SubagentContextValue>({
  tasks: EMPTY,
  otherPendingApprovalCount: 0,
});
export function useSubagents() {
  return use(Subagents);
}

export type SubagentDetailProps = {
  task: SubagentActivity;
  onClose: () => void;
  onStop: () => Promise<void>;
};

export function SubagentProvider({
  sessionId,
  Detail,
  children,
}: PropsWithChildren<{
  sessionId?: string;
  Detail: ComponentType<SubagentDetailProps>;
}>) {
  const agent = useBackendModule('agent');
  const service = agent.subagents;
  const cache = useQueryClient();
  const [selected, setSelected] = useState<string>();
  const query = useQuery({
    queryKey: ['agent-subagents', sessionId],
    enabled: Boolean(sessionId && service),
    networkMode: 'always',
    gcTime: 0,
    queryFn: ({ signal }) =>
      service!.activity(sessionId!).then((tasks) => {
        signal.throwIfAborted();
        return tasks;
      }),
  });
  useEffect(() => {
    if (!service || !sessionId) return;
    return service.subscribe((parentId) => {
      if (parentId === sessionId)
        void cache.invalidateQueries({ queryKey: ['agent-subagents', sessionId] });
    });
  }, [cache, service, sessionId]);

  const tasks = query.data ?? EMPTY;
  const running = useMemo(() => tasks.filter((task) => task.state === 'running'), [tasks]);
  const subscribe = useCallback(
    (notify: () => void) => {
      const releases = [...new Set(running.map((task) => task.id))].map((id) =>
        agent.subscribeSessionStatus(id, notify),
      );
      return () => releases.forEach((release) => release());
    },
    [agent, running],
  );
  // Status changes never fetch every child's conversation. Only the decision owner is observed.
  const [currentAnswerId, setCurrentAnswerId] = useState<string>();
  const readWaiting = () =>
    pendingSubagent(running, currentAnswerId, (id) => agent.getSessionStatus(id)?.status);
  const waiting = useSyncExternalStore(subscribe, readWaiting, readWaiting);
  const readOtherPendingApprovals = () =>
    countPendingSubagentApprovals(running, (id) => agent.getSessionStatus(id), waiting?.id);
  const otherPendingApprovalCount = useSyncExternalStore(
    subscribe,
    readOtherPendingApprovals,
    readOtherPendingApprovals,
  );
  if (waiting?.answerId !== currentAnswerId) setCurrentAnswerId(waiting?.answerId);
  const value = useMemo<SubagentContextValue>(
    () => ({
      tasks,
      waiting,
      otherPendingApprovalCount,
      open: (task) => setSelected(task.answerId),
    }),
    [tasks, waiting, otherPendingApprovalCount],
  );
  const detail = selected ? tasks.find((task) => task.answerId === selected) : undefined;
  return (
    <Subagents value={value}>
      {children}
      {detail && sessionId && service ? (
        <Detail
          key={detail.answerId}
          task={detail}
          onClose={() => setSelected(undefined)}
          onStop={() => service.stopTask(sessionId, detail.id, detail.answerId)}
        />
      ) : null}
    </Subagents>
  );
}
