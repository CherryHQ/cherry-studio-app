import { useCallback } from 'react';

import { useQuery } from '@/frontend/data';
import { useUpdateProvider } from '@/frontend/data/providers/useCatalogMutations';
import type { UpdateProviderInput } from '@/shared/data/api/schemas/providers';

export function useProviderApiServiceQueries(providerId: string) {
  const providerQuery = useQuery('/providers/:id', {
    enabled: Boolean(providerId),
    params: { id: providerId },
    retry: false,
  });
  const apiKeysQuery = useQuery('/providers/:id/api-keys', {
    enabled: Boolean(providerId),
    params: { id: providerId },
    retry: false,
  });
  const authConfigQuery = useQuery('/providers/:id/auth', {
    enabled: Boolean(providerId),
    params: { id: providerId },
    retry: false,
  });
  const updateProvider = useUpdateProvider();
  const saveProvider = useCallback(
    (updates: UpdateProviderInput) => updateProvider(providerId, updates),
    [providerId, updateProvider],
  );
  return { apiKeysQuery, authConfigQuery, providerQuery, saveProvider };
}
