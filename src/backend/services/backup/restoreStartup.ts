import { File } from 'expo-file-system';

import {
  carryDeviceAnalytics,
  validateBackupDatabase,
  withBackupDatabase,
} from '@/backend/data/db/backupDatabase';
import {
  databaseDirectory,
  getStorageBoot,
  storageDirectory,
} from '@/backend/data/storage/storagePaths';
import { hashLocalFile } from '@/backend/services/file/hash';
import { BackupError } from '@/shared/contracts/backup';

import { BACKUP_LIMITS, validateManifest } from './backupFormat';
import { restoredFile, validateResourceReferences } from './backupResources';

export async function validateRestoringStorage(): Promise<void> {
  const boot = getStorageBoot();
  if (!boot.restoring) return;
  const root = storageDirectory();
  const file = new File(root, 'restore-manifest.json');
  if (!file.exists || file.size > BACKUP_LIMITS.manifestBytes) throw new BackupError('invalid');
  const manifest = validateManifest(JSON.parse(await file.text()));
  // Startup verification has no cancellation path.
  const signal = new AbortController().signal;
  for (const entry of manifest.entries) {
    const resource = restoredFile(root, entry.path);
    if (
      !resource.exists ||
      resource.size !== entry.size ||
      (await hashLocalFile(resource.uri, signal)) !== entry.sha256
    )
      throw new BackupError('invalid');
  }
  const database = new File(root, 'database', 'cherry.db');
  await validateBackupDatabase(database, manifest);
  await validateResourceReferences(root, manifest, restoredFile);
  const current = new File(databaseDirectory(boot.control.current), 'cherry.db');
  if (current.exists) {
    await withBackupDatabase(current, (previous) =>
      withBackupDatabase(database, (restored) => carryDeviceAnalytics(previous, restored)),
    );
  }
}
