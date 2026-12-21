import { Directory, File } from 'expo-file-system';
import { Platform } from 'react-native';

import type { BackupExport } from '@/shared/contracts/backup';
import type { PermissionsModule } from '@/shared/contracts/permissions';

import { getBackupStorage } from '../../../../modules/backup-storage';

export type BackupSaveDestination = 'downloads' | 'files';

function getDownloadWriter() {
  if (Platform.OS !== 'android') return undefined;
  const saveToDownloads = getBackupStorage()?.saveToDownloads;
  return typeof saveToDownloads === 'function' ? saveToDownloads : undefined;
}

/** Whether the current native build can save backup exports directly to Android Downloads. */
export function canSaveBackupToDownloads(): boolean {
  return getDownloadWriter() !== undefined;
}

/**
 * Saves an exported backup archive to the user's device.
 * Android saves directly to public Downloads when supported; iOS and older Android builds use
 * the system folder picker.
 */
export async function saveBackupExport(
  exported: Pick<BackupExport, 'uri' | 'filename'>,
  permissions: Pick<PermissionsModule, 'requestLegacyDownloadWriteAccess'>,
): Promise<BackupSaveDestination> {
  const saveToDownloads = getDownloadWriter();
  if (saveToDownloads) {
    const canWrite =
      Number(Platform.Version) < 29 ? await permissions.requestLegacyDownloadWriteAccess() : true;
    if (canWrite) {
      await saveToDownloads(exported.uri, exported.filename);
      return 'downloads';
    }
  }

  const directory = await Directory.pickDirectoryAsync();
  await new File(exported.uri).copy(directory);
  return 'files';
}
