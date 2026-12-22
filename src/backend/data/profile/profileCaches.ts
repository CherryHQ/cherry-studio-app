import { Directory, Paths } from 'expo-file-system';

import {
  CACHE_ROOT_TEMP_RESOURCES,
  type CacheRootTempResource,
  PROFILE_RESET_CACHE_DIRECTORIES,
  STORAGE_GENERATION_CACHE_DIRECTORIES,
} from '@/backend/data/storage/storageResources';

const PROFILE_RESET_ROOT_ENTRIES: readonly CacheRootTempResource[] = Object.values(
  CACHE_ROOT_TEMP_RESOURCES,
).filter((resource) => resource.resetOnProfileChange);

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
    const entryKind = entry instanceof Directory ? 'directory' : 'file';
    if (
      PROFILE_RESET_ROOT_ENTRIES.some(
        (spec) => spec.kind === entryKind && spec.profileResetPattern.test(entry.name),
      )
    ) {
      entry.delete();
    }
  }
}
