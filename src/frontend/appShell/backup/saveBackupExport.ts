import { Directory, File } from 'expo-file-system';
import { PermissionsAndroid, Platform } from 'react-native';

import type { BackupExport } from '@/shared/contracts/backup';

import { getBackupStorage } from '../../../../modules/backup-storage';

export type BackupSaveDestination = 'downloads' | 'files';

/** Whether the current native build can save backup exports directly to Android Downloads. */
export function canSaveBackupToDownloads(): boolean {
  return Platform.OS === 'android' && typeof getBackupStorage()?.saveToDownloads === 'function';
}

/**
 * Saves an exported backup archive to the user's device.
 * Android saves directly to public Downloads when supported; iOS and older Android builds use
 * the system folder picker.
 */
export async function saveBackupExport(
  exported: Pick<BackupExport, 'uri' | 'filename'>,
): Promise<BackupSaveDestination> {
  if (Platform.OS === 'android') {
    const saveToDownloads = getBackupStorage()?.saveToDownloads;
    if (saveToDownloads) {
      const apiLevel =
        typeof Platform.Version === 'number' ? Platform.Version : Number(Platform.Version);
      if (apiLevel >= 29) {
        await saveToDownloads(exported.uri, exported.filename);
        return 'downloads';
      }
      const permission = await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.WRITE_EXTERNAL_STORAGE,
      );
      if (permission === PermissionsAndroid.RESULTS.GRANTED) {
        await saveToDownloads(exported.uri, exported.filename);
        return 'downloads';
      }
    }
  }

  const directory = await Directory.pickDirectoryAsync();
  await new File(exported.uri).copy(directory);
  return 'files';
}
