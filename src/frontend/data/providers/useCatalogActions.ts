import { useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';

import type { ReconcileModelsInput } from '@/shared/contracts/models';

import { useBackendModule } from '../BackendProvider';
import { afterCatalogWrite } from './catalogChanges';

export function useProviderActions() {
  const client = useQueryClient();
  const providers = useBackendModule('providers');
  return useMemo(
    () => ({
      enableProvider: (id: string) => afterCatalogWrite(client, providers.enable(id)),
      importPreset: (id: string) => afterCatalogWrite(client, providers.importPreset(id)),
    }),
    [client, providers],
  );
}

export function useModelActions() {
  const client = useQueryClient();
  const models = useBackendModule('models');
  return useMemo(
    () => ({
      reconcile: (id: string, changes: ReconcileModelsInput) =>
        afterCatalogWrite(client, models.reconcile(id, changes)),
    }),
    [client, models],
  );
}
