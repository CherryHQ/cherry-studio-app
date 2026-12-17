import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

import { useBackendModule } from './BackendProvider';
import { miniAppQueryKeys as keys } from './queryKeys/miniApps';

/** A single observer per backend handles commits from the app, the runner and the Agent. */
export function MiniAppQueryBridge() {
  const miniApps = useBackendModule('miniApps');
  const client = useQueryClient();
  useEffect(() => {
    let active = true;
    const refresh = async (queryKey: readonly unknown[]) => {
      // An initial read in flight may have observed the pre-commit snapshot.
      await client.cancelQueries({ queryKey });
      if (active) await client.invalidateQueries({ queryKey });
    };
    const unsubscribe = miniApps.subscribe(({ appId, kind }) => {
      if (kind === 'data-mutated' || kind === 'data-undone') {
        void refresh(keys.mutations(appId));
        return;
      }
      void refresh(keys.lists());
      // Multiple version entry ids can point to one logical source.
      void refresh(keys.sourceFiles());
      void refresh(keys.detail(appId));
      if (kind === 'version' || kind === 'deleted') void refresh(keys.versions(appId));
      if (kind === 'deleted') void refresh(keys.mutations(appId));
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [client, miniApps]);
  return null;
}
