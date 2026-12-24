import { type InfiniteData, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';

import type { CursorPaginationResponse } from '@/shared/data/api/types';
import type { Provider } from '@/shared/data/types/provider';

import { useMutation } from '../hooks/useDataApi';
import {
  dataApiCollectionFilters,
  removeItemsFromInfiniteData,
  restoreQuerySnapshot,
  updateQueriesOptimistically,
} from '../utils/optimisticQueryUpdate';

type ProviderListData = InfiniteData<CursorPaginationResponse<Provider>, string | undefined>;

export function useDeleteProvider() {
  const queryClient = useQueryClient();
  const { trigger, isLoading } = useMutation('DELETE', '/providers/:id', {
    onMutate: async (variables) => {
      const providerIdToDelete = variables?.params.id;
      const providers = await updateQueriesOptimistically<Provider[]>(
        queryClient,
        dataApiCollectionFilters('/providers'),
        (current) => current?.filter((item) => item.id !== providerIdToDelete),
      );
      const providerPages = await updateQueriesOptimistically<ProviderListData>(
        queryClient,
        dataApiCollectionFilters('/providers/page'),
        (current) =>
          removeItemsFromInfiniteData(
            current,
            new Set(providerIdToDelete ? [providerIdToDelete] : []),
          ),
      );

      return { providerPages, providers };
    },
    onError: (_error, _variables, context) => {
      restoreQuerySnapshot(queryClient, context?.providerPages);
      restoreQuerySnapshot(queryClient, context?.providers);
    },
    onSuccess: (_result, variables) => {
      if (variables) {
        const { id } = variables.params;
        const detail = `/providers/${id}`;
        queryClient.removeQueries({
          predicate: ({ queryKey: [root, kind, owner] }) =>
            typeof root === 'string' &&
            (root === detail ||
              root.startsWith(`${detail}/`) ||
              root.startsWith(`/models/${id}::`) ||
              (root === 'providers' && kind === 'account' && owner === id)),
        });
      }
    },
  });
  const deleteProvider = useCallback((id: string) => trigger({ params: { id } }), [trigger]);
  return { deleteProvider, isDeleting: isLoading };
}
