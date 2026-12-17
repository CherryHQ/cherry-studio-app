import { createContext, use } from 'react';

import type { SwarmRun } from '@/shared/swarm';

import type { SwarmCoordinatorIdentity } from './swarmAvatarPreset';

export type SwarmWorkbenchTab = 'stage' | 'board' | 'audit';

export type SwarmContextValue = {
  readonly swarms: readonly SwarmRun[];
  readonly primarySwarm?: SwarmRun;
  readonly coordinator: SwarmCoordinatorIdentity;
  readonly canLaunch: boolean;
  readonly openWorkbench: (options?: { swarmId?: string; tab?: SwarmWorkbenchTab }) => void;
  readonly closeWorkbench: () => void;
  readonly openLauncher: (initialGoal?: string) => void;
  readonly closeLauncher: () => void;
  readonly continueSwarm: (followUpGoal: string) => Promise<void>;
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
const NOOP_VOID_ASYNC = async () => {};
const NOOP_ASYNC = async () => null;

export const SwarmContext = createContext<SwarmContextValue>({
  swarms: EMPTY_SWARMS,
  coordinator: {},
  canLaunch: false,
  openWorkbench: NOOP,
  closeWorkbench: NOOP,
  openLauncher: NOOP,
  closeLauncher: NOOP,
  continueSwarm: NOOP_VOID_ASYNC,
  stopSwarm: NOOP_ASYNC,
  stopMember: NOOP_ASYNC,
  postUserMessage: NOOP_ASYNC,
});

export function useSwarm(): SwarmContextValue {
  return use(SwarmContext);
}
