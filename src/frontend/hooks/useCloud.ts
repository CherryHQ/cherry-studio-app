import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { AppState } from 'react-native';

import { useBackendModule } from '@/frontend/data';
import { localizeCloudAutoState } from '@/frontend/utils/modelDisplayName';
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
  const { t } = useTranslation();
  const autoModelName = t('cloud.autoModel.name');
  const cloud = useBackendModule('cloud');
  const rawState = useSyncExternalStore(
    enabled ? cloud.subscribe : noopSubscribe,
    enabled ? cloud.getState : getIdleCloudState,
    enabled ? cloud.getState : getIdleCloudState,
  );
  const state = useMemo(
    () => localizeCloudAutoState(rawState, autoModelName),
    [autoModelName, rawState],
  );
  return { cloud, state };
}

/** Refreshes stale Cloud state when an account surface is active and when the app resumes. */
export function useCloudForegroundRefresh(active: boolean) {
  const cloud = useBackendModule('cloud');

  useEffect(() => {
    if (!active) return;
    const refreshIfStale = () => {
      void cloud.refresh('if-stale').catch(() => {});
    };
    if (AppState.currentState === 'active') {
      refreshIfStale();
    }
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        refreshIfStale();
      }
    });
    return () => subscription.remove();
  }, [active, cloud]);
}
