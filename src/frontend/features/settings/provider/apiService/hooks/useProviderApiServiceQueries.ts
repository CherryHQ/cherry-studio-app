import { useCallback } from 'react';

import { useMutation, useQuery } from '@/frontend/data';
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
  const saveMutation = useMutation('PATCH', '/providers/:id');
  const saveProviderRequest = saveMutation.trigger;
  const saveProvider = useCallback(
    (updates: UpdateProviderInput) =>
      saveProviderRequest({ body: updates, params: { id: providerId } }),
    [providerId, saveProviderRequest],
  );
  return { apiKeysQuery, authConfigQuery, providerQuery, saveProvider };
}
