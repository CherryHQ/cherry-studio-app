import type { QueryClient } from '@tanstack/react-query';

import type { CloudBackupProvider } from '@/shared/contracts/backup';

export const CLOUD_BACKUP_SETTINGS_KEY = ['cloud-backup-settings'] as const;

const cloudBackupProviderListKey = (provider: CloudBackupProvider) =>
  ['cloud-backup-list', provider] as const;

export const cloudBackupListKey = (provider: CloudBackupProvider, revision: string | null) =>
  [...cloudBackupProviderListKey(provider), revision] as const;

export async function persistCloudBackupChange<T>(
  persistence: Promise<T>,
  queryClient: QueryClient,
  provider: CloudBackupProvider,
  revision?: string,
): Promise<T> {
  const result = await persistence;
  if (revision === undefined) {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: CLOUD_BACKUP_SETTINGS_KEY }),
      queryClient.invalidateQueries({ queryKey: cloudBackupProviderListKey(provider) }),
    ]);
  } else {
    await queryClient.invalidateQueries({ queryKey: cloudBackupListKey(provider, revision) });
  }
  return result;
}
