import { useSyncExternalStore } from 'react';

import { useBackendModule } from '@/frontend/data';
import type { TeamDirectoryState } from '@/shared/contracts/teamAgent';

const DISABLED: TeamDirectoryState = { context: null, phase: 'disabled', agents: [] };
const noopSubscribe = () => () => {};
const disabledState = () => DISABLED;

export function useTeamAgentState() {
  const account = useBackendModule('account');
  const getIsEnterprise = () => account.getState().isEnterprise;
  const isEnterprise = useSyncExternalStore(account.subscribe, getIsEnterprise, getIsEnterprise);
  const module = useBackendModule('teamAgent');
  const state = useSyncExternalStore(
    isEnterprise ? module.subscribe : noopSubscribe,
    isEnterprise ? module.getState : disabledState,
    isEnterprise ? module.getState : disabledState,
  );
  return { module, state };
}
