import { createContext, type PropsWithChildren, use, useCallback, useMemo, useState } from 'react';

import { useSessionSwarms } from '@/frontend/hooks/swarm';
import type { SwarmRun } from '@/shared/swarm';

import type { SwarmCoordinatorIdentity } from './swarmAvatarPreset';
import { SwarmLaunchSheet } from './SwarmLaunchSheet';
import { SwarmWorkbenchSheet, type SwarmWorkbenchTab } from './SwarmWorkbenchSheet';

type SwarmContextValue = {
  readonly swarms: readonly SwarmRun[];
  readonly primarySwarm?: SwarmRun;
  readonly coordinator: SwarmCoordinatorIdentity;
  readonly canLaunch: boolean;
  readonly openWorkbench: (options?: { swarmId?: string; tab?: SwarmWorkbenchTab }) => void;
  readonly closeWorkbench: () => void;
  readonly openLauncher: (initialGoal?: string) => void;
  readonly closeLauncher: () => void;
  readonly stopSwarm: (swarmId: string, reason?: string) => Promise<SwarmRun | null>;
  readonly stopMember: (
    swarmId: string,
    memberName: string,
    reason?: string,
  ) => Promise<SwarmRun | null>;
  readonly postUserMessage: (swarmId: string, text: string) => Promise<SwarmRun | null>;
};

const EMPTY_SWARMS: readonly SwarmRun[] = [];
const NOOP = () => {};
const NOOP_ASYNC = async () => null;

const SwarmContext = createContext<SwarmContextValue>({
  swarms: EMPTY_SWARMS,
  coordinator: {},
  canLaunch: false,
  openWorkbench: NOOP,
  closeWorkbench: NOOP,
  openLauncher: NOOP,
  closeLauncher: NOOP,
  stopSwarm: NOOP_ASYNC,
  stopMember: NOOP_ASYNC,
  postUserMessage: NOOP_ASYNC,
});

export function useSwarm(): SwarmContextValue {
  return use(SwarmContext);
}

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
  const [workbenchTab, setWorkbenchTab] = useState<SwarmWorkbenchTab>('overview');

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

  const openLauncher = useCallback((initialGoal = '') => {
    setLauncherInitialGoal(initialGoal);
    setLauncherNonce((count) => count + 1);
    setLauncherOpen(true);
  }, []);

  const closeLauncher = useCallback(() => {
    setLauncherOpen(false);
  }, []);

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
      stopSwarm,
      stopMember,
      postUserMessage,
    }),
    [
      canLaunch,
      closeLauncher,
      closeWorkbench,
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
