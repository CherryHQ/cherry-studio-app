import type { QueryClient } from '@tanstack/react-query';

import type { ProvidersModule } from '@/shared/contracts';

import { queryKeys } from '../queryKeys';

const DESKTOP_CONNECTION_ROOT = '/desktop-connections';
const DESKTOP_IMPORT_ROOTS = [DESKTOP_CONNECTION_ROOT, '/providers', '/models'] as const;

function matchesQueryRoot(queryKey: readonly unknown[], roots: readonly string[]): boolean {
  const root = queryKey[0];
  return (
    typeof root === 'string' &&
    roots.some((prefix) => root === prefix || root.startsWith(`${prefix}/`))
  );
}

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

/** Invalidates desktop connection reads and provider/model catalogs after a desktop import. */
export async function invalidateDesktopImportQueries(queryClient: QueryClient): Promise<void> {
  const catalogKey = queryKeys.providers.catalog();
  await queryClient.invalidateQueries({
    predicate: ({ queryKey }) =>
      matchesQueryRoot(queryKey, DESKTOP_IMPORT_ROOTS) ||
      (queryKey[0] === catalogKey[0] && queryKey[1] === catalogKey[1]),
  });
}

/** Invalidates only desktop connection reads (remove/preview actions). */
export async function invalidateDesktopConnectionQueries(queryClient: QueryClient): Promise<void> {
  await queryClient.invalidateQueries({
    predicate: ({ queryKey }) => matchesQueryRoot(queryKey, [DESKTOP_CONNECTION_ROOT]),
  });
}
