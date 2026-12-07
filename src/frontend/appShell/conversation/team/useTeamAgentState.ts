import { useSyncExternalStore } from 'react';

import { useBackendModule } from '@/frontend/data';
import type { TeamDirectoryState } from '@/shared/contracts/teamAgent';

const DISABLED: TeamDirectoryState = { context: null, phase: 'disabled', agents: [] };
const noopSubscribe = () => () => {};
const disabledState = () => DISABLED;

export function useTeamAgentState() {
  const account = useBackendModule('account');
  const accountState = useSyncExternalStore(account.subscribe, account.getState, account.getState);
  const module = useBackendModule('teamAgent');
  const state = useSyncExternalStore(
    accountState.isEnterprise ? module.subscribe : noopSubscribe,
    accountState.isEnterprise ? module.getState : disabledState,
    accountState.isEnterprise ? module.getState : disabledState,
  );
  return { module, state };
}
