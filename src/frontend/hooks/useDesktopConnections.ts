import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';

import { useBackendModule, useQuery } from '@/frontend/data';
import { afterCatalogWrite } from '@/frontend/data/providers/catalogChanges';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import type { DesktopImportSelectionsDto } from '@/shared/data/api/schemas/desktopConnections';
import type { DesktopConnection } from '@/shared/data/types/desktopConnection';

const EMPTY_CONNECTIONS: readonly DesktopConnection[] = Object.freeze([]);

export function useDesktopConnections() {
  const query = useQuery('/desktop-connections');
  return {
    connections: query.data?.items ?? EMPTY_CONNECTIONS,
    error: query.error,
    isLoading: query.isLoading,
    refetch: query.refetch,
  };
}

export function useDesktopConnection(id: string | undefined) {
  const query = useQuery('/desktop-connections/:id', {
    enabled: Boolean(id),
    params: { id: id ?? '' },
  });
  return {
    connection: query.data,
    error: query.error,
    isLoading: query.isLoading,
    refetch: query.refetch,
  };
}

type Operation = 'remove' | 'preview' | 'import';

export function useDesktopConnectionActions() {
  const connections = useBackendModule('desktopConnections');
  const queryClient = useQueryClient();
  const { kind: pending, run: runAction } = useAsyncAction<Operation>({ resetKey: connections });

  const run = useCallback(
    async <T>(
      kind: Operation,
      operation: (signal: AbortSignal) => Promise<T>,
    ): Promise<T | undefined> => {
      const outcome = await runAction(
        ({ signal }) => afterCatalogWrite(queryClient, operation(signal)),
        {
          kind,
        },
      );
      if (outcome.status === 'completed') return outcome.value;
      if (outcome.status === 'failed') throw outcome.error;
      return undefined;
    },
    [queryClient, runAction],
  );

  const remove = useCallback(
    (id: string) =>
      run('remove', async (signal) => {
        await connections.remove(id, signal);
        return true;
      }),
    [connections, run],
  );
  const preview = useCallback(
    (id: string, retryCatalog?: boolean) =>
      run('preview', (signal) => connections.preview(id, signal, retryCatalog)),
    [connections, run],
  );
  const importSelected = useCallback(
    (id: string, input: DesktopImportSelectionsDto) =>
      run('import', (signal) => connections.import(id, input, signal)),
    [connections, run],
  );

  return {
    isRemoving: pending === 'remove',
    isPreviewing: pending === 'preview',
    isImporting: pending === 'import',
    remove,
    preview,
    importSelected,
  };
}
