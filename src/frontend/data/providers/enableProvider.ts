import type { QueryClient } from '@tanstack/react-query';

import type { ProvidersModule } from '@/shared/contracts';

import { queryKeys } from '../queryKeys';

/** Setup, inline sync and automatic provisioning expose the same committed enablement. */
export async function enableProvider(
  providers: Pick<ProvidersModule, 'enable'>,
  queryClient: QueryClient,
  providerId: string,
) {
  const provider = await providers.enable(providerId);
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.providers.detail(providerId) }),
    queryClient.invalidateQueries({ queryKey: queryKeys.providers.list() }),
    queryClient.invalidateQueries({ queryKey: queryKeys.providers.page() }),
    queryClient.invalidateQueries({ queryKey: queryKeys.providers.catalog() }),
    queryClient.invalidateQueries({ queryKey: queryKeys.models.list() }),
  ]);
  return provider;
}
