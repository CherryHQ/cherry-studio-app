import { MiniAppProtocolError, utf8ByteLength } from '@cherrystudio/mini-apps';
import { File } from 'expo-file-system';

/** Reads a managed HTML file from disk after enforcing the Mini App HTML byte budget. */
export async function readMiniAppHtmlFile(uri: string, maxBytes: number): Promise<string> {
  const file = new File(uri);
  if (!file.exists) {
    throw new MiniAppProtocolError('not_found', 'Source HTML file is unavailable.');
  }
  if (file.size > maxBytes) {
    throw new MiniAppProtocolError(
      'quota_exceeded',
      `Mini App HTML exceeds the ${maxBytes}-byte limit.`,
    );
  }
  const text = await file.text();
  if (utf8ByteLength(text) > maxBytes) {
    throw new MiniAppProtocolError(
      'quota_exceeded',
      `Mini App HTML exceeds the ${maxBytes}-byte limit.`,
    );
  }
  return text;
}
