import type { CloudBackupProvider } from '@/shared/contracts/backup';

export const CLOUD_BACKUP_SETTINGS_KEY = ['cloud-backup-settings'] as const;

export const cloudBackupListKey = (provider: CloudBackupProvider) =>
  ['cloud-backup-list', provider] as const;
