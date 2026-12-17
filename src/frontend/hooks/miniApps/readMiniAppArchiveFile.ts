import { File } from 'expo-file-system';

import { MINI_APP_MAX_ARCHIVE_BYTES, MiniAppProtocolError } from '@/shared/miniApps';

/** Reads a user-selected `.cherryapp` archive URI while enforcing the archive byte cap. */
export async function readMiniAppArchiveFile(uri: string): Promise<string> {
  const file = new File(uri);
  if (!file.exists) {
    throw new MiniAppProtocolError('invalid_archive', 'Selected archive file is unavailable.');
  }
  if (file.size > MINI_APP_MAX_ARCHIVE_BYTES) {
    throw new MiniAppProtocolError(
      'quota_exceeded',
      `Archive exceeds the ${MINI_APP_MAX_ARCHIVE_BYTES}-byte limit.`,
    );
  }
  return file.text();
}
