import { useCallback } from 'react';

import { useMutation, useQuery } from '@/frontend/data';
import type { UpdateProviderInput } from '@/shared/data/api/schemas/providers';

function isLogoOnlyUpdate(body?: UpdateProviderInput): boolean {
  if (!body || body.logoKey === undefined) {
    return false;
  }
  return Object.entries(body).every(([key, value]) => key === 'logoKey' || value === undefined);
}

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
  const saveMutation = useMutation('PATCH', '/providers/:id', {
    refresh: ({ args }) => {
      if (isLogoOnlyUpdate(args?.body)) {
        return ['/providers', '/providers/page', ...(args ? [`/providers/${args.params.id}`] : [])];
      }
      return [
        '/models',
        '/providers',
        '/providers/page',
        ...(args
          ? [
              `/providers/${args.params.id}`,
              `/providers/${args.params.id}/auth`,
              ...(args.body?.apiKeys !== undefined
                ? [`/providers/${args.params.id}/api-keys`]
                : []),
            ]
          : []),
      ];
    },
  });
  const saveProviderRequest = saveMutation.trigger;
  const saveProvider = useCallback(
    (updates: UpdateProviderInput) =>
      saveProviderRequest({ body: updates, params: { id: providerId } }),
    [providerId, saveProviderRequest],
  );
  return { apiKeysQuery, authConfigQuery, providerQuery, saveProvider };
}
