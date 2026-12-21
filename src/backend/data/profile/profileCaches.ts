import { Directory, Paths } from 'expo-file-system';

import {
  PROFILE_RESET_CACHE_DIRECTORIES,
  STORAGE_GENERATION_CACHE_DIRECTORIES,
} from '@/backend/data/storage/storageResources';

const UUID = '[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}';
const TEMPORARY_DIRECTORY = new RegExp(`^(?:backup-schema|deepseek-import)-${UUID}$`);
const TEMPORARY_FILE = new RegExp(`^(?:mcp-${UUID}|deepseek-(?:asr|speech)-${UUID}\\.wav)$`);

function deleteCacheDirectories(names: readonly string[]): void {
  for (const name of names) {
    const directory = new Directory(Paths.cache, name);
    if (directory.exists) directory.delete();
  }
}

/** Run before readers open a restored or rolled-back storage generation. */
export function resetStorageGenerationCaches(): void {
  deleteCacheDirectories(STORAGE_GENERATION_CACHE_DIRECTORIES);
}

/** Run before profile stores/readers open, after the previous JS runtime has stopped. */
export function resetProfileCaches(): void {
  deleteCacheDirectories(PROFILE_RESET_CACHE_DIRECTORIES);
  for (const entry of Paths.cache.list()) {
    const pattern = entry instanceof Directory ? TEMPORARY_DIRECTORY : TEMPORARY_FILE;
    if (pattern.test(entry.name)) entry.delete();
  }
}
