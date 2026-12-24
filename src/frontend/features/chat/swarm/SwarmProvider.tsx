import { type PropsWithChildren, useCallback, useMemo, useState } from 'react';

import { useSessionSwarms } from '@/frontend/hooks/swarm';

import type { SwarmCoordinatorIdentity } from './swarmAvatarPreset';
import {
  SwarmContext,
  type SwarmContextValue,
  type SwarmWorkbenchTab,
  useSwarm,
} from './SwarmContext';
import { SwarmWorkbenchSheet } from './SwarmWorkbenchSheet';

export { useSwarm };

export type SwarmProviderProps = PropsWithChildren<{
  readonly sessionId?: string;
  readonly canLaunch: boolean;
  readonly coordinator: SwarmCoordinatorIdentity;
}>;

export function SwarmProvider({ canLaunch, children, coordinator, sessionId }: SwarmProviderProps) {
  const { swarms, primarySwarm, stopSwarm, stopMember, postUserMessage } =
    useSessionSwarms(sessionId);

  const [workbenchOpen, setWorkbenchOpen] = useState(false);
  const [selectedSwarmId, setSelectedSwarmId] = useState<string>();
  const [workbenchTab, setWorkbenchTab] = useState<SwarmWorkbenchTab>('stage');

  // Reset open sheets cleanly when switching sessions.
  const [prevSessionId, setPrevSessionId] = useState(sessionId);
  if (sessionId !== prevSessionId) {
    setPrevSessionId(sessionId);
    setWorkbenchOpen(false);
    setSelectedSwarmId(undefined);
  }

  const openWorkbench = useCallback((options?: { swarmId?: string; tab?: SwarmWorkbenchTab }) => {
    if (options?.swarmId) setSelectedSwarmId(options.swarmId);
    if (options?.tab) setWorkbenchTab(options.tab);
    setWorkbenchOpen(true);
  }, []);

  const closeWorkbench = useCallback(() => {
    setWorkbenchOpen(false);
  }, []);

  const activeWorkbenchSwarm =
    (selectedSwarmId ? swarms.find((item) => item.id === selectedSwarmId) : undefined) ??
    primarySwarm;

  const value = useMemo<SwarmContextValue>(
    () => ({
      swarms,
      primarySwarm,
      coordinator,
      canLaunch,
      openWorkbench,
      closeWorkbench,
      stopSwarm,
      stopMember,
    }),
    [
      canLaunch,
      closeWorkbench,
      coordinator,
      openWorkbench,
      primarySwarm,
      stopMember,
      stopSwarm,
      swarms,
    ],
  );

  return (
    <SwarmContext value={value}>
      {children}
      {activeWorkbenchSwarm ? (
        <SwarmWorkbenchSheet
          activeTab={workbenchTab}
          coordinator={coordinator}
          onChangeTab={setWorkbenchTab}
          onClose={closeWorkbench}
          onPostMessage={canLaunch ? postUserMessage : undefined}
          onStopMember={stopMember}
          onStopSwarm={stopSwarm}
          open={workbenchOpen}
          swarm={activeWorkbenchSwarm}
        />
      ) : null}
    </SwarmContext>
  );
}
