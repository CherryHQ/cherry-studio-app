import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useCallback } from 'react';

import { queryKeys, useApiClient, useBackendModule } from '@/frontend/data';

import { PROVIDER_LIST_STALE_TIME } from '../providerListQuery';

export function useProviderListNavigation() {
  const router = useRouter();
  const api = useApiClient();
  const providers = useBackendModule('providers');
  const queryClient = useQueryClient();

  const prepareProviderList = useCallback(() => {
    // Preload data only: route preloading can replay the iOS entrance animation.
    void queryClient.prefetchQuery({
      queryFn: () => api.get('/providers'),
      queryKey: queryKeys.providers.list(),
      staleTime: PROVIDER_LIST_STALE_TIME,
    });
    void queryClient.prefetchQuery({
      queryFn: providers.listCatalog,
      queryKey: queryKeys.providers.catalog(),
      staleTime: PROVIDER_LIST_STALE_TIME,
    });
  }, [api, providers, queryClient]);

  const openProviderList = useCallback(() => {
    prepareProviderList();
    router.push('/settings/provider');
  }, [prepareProviderList, router]);

  return { openProviderList, prepareProviderList };
}
