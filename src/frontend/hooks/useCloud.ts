import { useSyncExternalStore } from 'react';

import { useBackendModule } from '@/frontend/data';
import type { CloudState } from '@/shared/contracts/cloud';

const IDLE_CLOUD_STATE: CloudState = {
  phase: 'signed_out',
  isRefreshing: false,
  account: null,
  plans: null,
  models: [],
};

const noopSubscribe = () => () => {};
const getIdleCloudState = () => IDLE_CLOUD_STATE;

/** React binding for the account-scoped Cloud snapshot; credentials stay behind the module. */
export function useCloud(options?: { enabled?: boolean }) {
  const enabled = options?.enabled ?? true;
  const cloud = useBackendModule('cloud');
  const state = useSyncExternalStore(
    enabled ? cloud.subscribe : noopSubscribe,
    enabled ? cloud.getState : getIdleCloudState,
    enabled ? cloud.getState : getIdleCloudState,
  );
  return { cloud, state };
}
