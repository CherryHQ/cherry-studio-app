import { SafeNameSchema } from '@/shared/data/types/file';

/** Expo's path join leaves brackets unescaped, which Android's java.net.URI rejects.
 * Pass the complete URI to File so the display name is encoded exactly once. */
export function exportFileUri(directory: { uri: string }, filename: string): string {
  const name = SafeNameSchema.parse(filename);
  return `${directory.uri.replace(/\/$/, '')}/${encodeURIComponent(name)}`;
}
