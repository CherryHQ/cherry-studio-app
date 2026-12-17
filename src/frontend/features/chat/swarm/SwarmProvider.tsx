import { type PropsWithChildren, useCallback, useMemo, useState } from 'react';

import { useSessionSwarms } from '@/frontend/hooks/swarm';
import { buildSwarmContinuationPrompt } from '@/shared/swarm';

import type { SwarmCoordinatorIdentity } from './swarmAvatarPreset';
import {
  SwarmContext,
  type SwarmContextValue,
  type SwarmWorkbenchTab,
  useSwarm,
} from './SwarmContext';
import { SwarmLaunchSheet } from './SwarmLaunchSheet';
import { SwarmWorkbenchSheet } from './SwarmWorkbenchSheet';

export { useSwarm };

export type SwarmProviderProps = PropsWithChildren<{
  readonly sessionId?: string;
  readonly canLaunch: boolean;
  readonly coordinator: SwarmCoordinatorIdentity;
  readonly onLaunchPrompt?: (prompt: string) => Promise<void>;
}>;

export function SwarmProvider({
  canLaunch,
  children,
  coordinator,
  onLaunchPrompt,
  sessionId,
}: SwarmProviderProps) {
  const { swarms, primarySwarm, stopSwarm, stopMember, postUserMessage } =
    useSessionSwarms(sessionId);

  const [workbenchOpen, setWorkbenchOpen] = useState(false);
  const [selectedSwarmId, setSelectedSwarmId] = useState<string>();
  const [workbenchTab, setWorkbenchTab] = useState<SwarmWorkbenchTab>('stage');

  const [launcherOpen, setLauncherOpen] = useState(false);
  const [launcherNonce, setLauncherNonce] = useState(0);
  const [launcherInitialGoal, setLauncherInitialGoal] = useState('');

  // Reset open sheets cleanly when switching sessions.
  const [prevSessionId, setPrevSessionId] = useState(sessionId);
  if (sessionId !== prevSessionId) {
    setPrevSessionId(sessionId);
    setWorkbenchOpen(false);
    setSelectedSwarmId(undefined);
    setLauncherOpen(false);
  }

  const openWorkbench = useCallback((options?: { swarmId?: string; tab?: SwarmWorkbenchTab }) => {
    if (options?.swarmId) setSelectedSwarmId(options.swarmId);
    if (options?.tab) setWorkbenchTab(options.tab);
    setWorkbenchOpen(true);
  }, []);

  const closeWorkbench = useCallback(() => {
    setWorkbenchOpen(false);
  }, []);

  const openLauncher = useCallback(
    (initialGoal = '') => {
      if (primarySwarm && !initialGoal.trim()) {
        setSelectedSwarmId(primarySwarm.id);
        setWorkbenchTab('stage');
        setWorkbenchOpen(true);
        return;
      }
      setLauncherInitialGoal(initialGoal);
      setLauncherNonce((count) => count + 1);
      setLauncherOpen(true);
    },
    [primarySwarm],
  );

  const closeLauncher = useCallback(() => {
    setLauncherOpen(false);
  }, []);

  const continueSwarm = useCallback(
    async (followUpGoal: string) => {
      if (!primarySwarm || !onLaunchPrompt) return;
      const trimmed = followUpGoal.trim();
      if (!trimmed) return;
      await onLaunchPrompt(buildSwarmContinuationPrompt(primarySwarm, trimmed));
    },
    [onLaunchPrompt, primarySwarm],
  );

  const activeWorkbenchSwarm =
    (selectedSwarmId ? swarms.find((item) => item.id === selectedSwarmId) : undefined) ??
    primarySwarm;

  const value = useMemo<SwarmContextValue>(
    () => ({
      swarms,
      primarySwarm,
      coordinator,
      canLaunch: canLaunch && Boolean(onLaunchPrompt),
      openWorkbench,
      closeWorkbench,
      openLauncher,
      closeLauncher,
      continueSwarm,
      stopSwarm,
      stopMember,
      postUserMessage,
    }),
    [
      canLaunch,
      closeLauncher,
      closeWorkbench,
      continueSwarm,
      coordinator,
      onLaunchPrompt,
      openLauncher,
      openWorkbench,
      postUserMessage,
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
          onPostMessage={postUserMessage}
          onStopMember={stopMember}
          onStopSwarm={stopSwarm}
          open={workbenchOpen}
          swarm={activeWorkbenchSwarm}
        />
      ) : null}
      {canLaunch && onLaunchPrompt ? (
        <SwarmLaunchSheet
          initialGoal={launcherInitialGoal}
          onClose={closeLauncher}
          onLaunch={onLaunchPrompt}
          open={launcherOpen}
          openNonce={launcherNonce}
        />
      ) : null}
    </SwarmContext>
  );
}
