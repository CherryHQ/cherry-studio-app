import { useEffect, useEffectEvent } from 'react';

import { useBackendModule } from '../BackendProvider';

/** Refreshes on entry to a model catalog and notifies only an observer still showing it. */
export function useProviderRegistryRefresh(enabled: boolean, onUpdated: () => void) {
  const providers = useBackendModule('providers');
  const notify = useEffectEvent(onUpdated);
  useEffect(() => {
    if (!enabled) return;
    let observing = true;
    void providers
      .applyRegistryUpdate()
      .then((result) => {
        if (observing && result.status === 'updated') notify();
      })
      .catch(() => undefined);
    return () => {
      observing = false;
    };
  }, [enabled, providers]);
}
