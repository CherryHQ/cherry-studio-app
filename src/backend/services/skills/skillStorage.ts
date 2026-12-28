/**
 * The managed Skill package store.
 *
 * Layout below the selected storage generation, beside its database:
 *
 *   Data/Skills/<folderName>/<content hash hex>/<package files>
 *
 * Roots are resolved at access time and never persisted.
 * Staging lives under the cache directory and is disposable; publication moves
 * a complete staged tree into place, so an interrupted install leaves nothing
 * an accepted record could point at. Installed packages are never under the
 * cache directory, so cache eviction cannot remove them.
 */

import { Directory, File, Paths } from 'expo-file-system';

import { storageDirectory } from '@/backend/data/storage/storagePaths';
import { isSkillsError, SkillsError } from '@/shared/contracts/skills';
import { loggerService } from '@/shared/core/logger/LoggerService';
import { SKILL_ENTRY_FILENAME, skillContentHashHex } from '@/shared/data/types/skill';

import { isSafePackagePath, type SkillPackageFiles } from './skillPackage';

const logger = loggerService.withContext('SkillStorage');
const SKILL_DIRECTORY = ['Data', 'Skills'] as const;
const STAGING_DIRECTORY = 'SkillStaging';
const SEGMENT_PATTERN = /^[A-Za-z0-9._-]+$/;

/** Minimal file operations the store needs; the fake in tests implements the same port. */
export interface SkillFileSystem {
  exists(path: readonly string[]): boolean;
  isDirectory(path: readonly string[]): boolean;
  list(path: readonly string[]): string[];
  readBytes(path: readonly string[]): Promise<Uint8Array>;
  writeBytes(path: readonly string[], bytes: Uint8Array): Promise<void>;
  createDirectory(path: readonly string[]): void;
  move(from: readonly string[], to: readonly string[]): Promise<void>;
  remove(path: readonly string[]): void;
}

export type SkillStorageRoots = {
  persistent: () => readonly string[];
  cache: () => readonly string[];
};

export type SkillRevisionRef = { folderName: string; contentHash: string };

export interface SkillStorage {
  /** Writes a complete package into a fresh staging directory and returns its handle. */
  stage(files: SkillPackageFiles): Promise<string>;
  discardStaging(handle: string): void;
  /** Moves a staged package into its immutable revision location. */
  publish(handle: string, ref: SkillRevisionRef): Promise<void>;
  hasRevision(ref: SkillRevisionRef): boolean;
  readFile(ref: SkillRevisionRef, packagePath: string): Promise<Uint8Array | null>;
  /** Removes revisions and staging that no live record references. */
  reconcile(live: readonly SkillRevisionRef[]): void;
}

export function createSkillStorage(fs: SkillFileSystem, roots: SkillStorageRoots): SkillStorage {
  const skillsRoot = (): readonly string[] => [...roots.persistent(), ...SKILL_DIRECTORY];
  const stagingRoot = () => [...roots.cache(), STAGING_DIRECTORY];
  const revisionPath = (ref: SkillRevisionRef) => {
    assertSegment(ref.folderName);
    const revision = skillContentHashHex(ref.contentHash);
    assertSegment(revision);
    return [...skillsRoot(), ref.folderName, revision];
  };

  return {
    async stage(files) {
      const handle = `stage-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      const base = [...stagingRoot(), handle];
      try {
        fs.createDirectory(base);
        for (const [path, bytes] of files) {
          if (!isSafePackagePath(path)) {
            throw new SkillsError('package-invalid', `Unsafe package path: ${path}`);
          }
          const segments = path.split('/');
          fs.createDirectory([...base, ...segments.slice(0, -1)]);
          await fs.writeBytes([...base, ...segments], bytes);
        }
      } catch (error) {
        safeRemove(fs, base);
        if (isSkillsError(error)) throw error;
        throw new SkillsError('storage-unavailable', 'Could not stage the Skill package.', {
          cause: error,
        });
      }
      return handle;
    },

    discardStaging(handle) {
      assertSegment(handle);
      safeRemove(fs, [...stagingRoot(), handle]);
    },

    async publish(handle, ref) {
      assertSegment(handle);
      const source = [...stagingRoot(), handle];
      const destination = revisionPath(ref);
      try {
        const entry = [...source, SKILL_ENTRY_FILENAME];
        if (!fs.isDirectory(source) || !fs.exists(entry) || fs.isDirectory(entry)) {
          throw new SkillsError(
            'storage-unavailable',
            'The staged package is no longer available.',
          );
        }
        if (fs.exists(destination)) {
          if (fs.exists([...destination, SKILL_ENTRY_FILENAME])) {
            // Complete published revisions are immutable and named by digest.
            safeRemove(fs, source);
            return;
          }
          // A partially restored directory must not block reinstallation.
          safeRemove(fs, destination);
        }
        fs.createDirectory(destination.slice(0, -1));
        await fs.move(source, destination);
      } catch (error) {
        if (isSkillsError(error)) throw error;
        throw new SkillsError('storage-unavailable', 'Could not publish the Skill package.', {
          cause: error,
        });
      }
    },

    hasRevision(ref) {
      return fs.exists([...revisionPath(ref), SKILL_ENTRY_FILENAME]);
    },

    async readFile(ref, packagePath) {
      if (!isSafePackagePath(packagePath)) return null;
      const path = [...revisionPath(ref), ...packagePath.split('/')];
      if (!fs.exists(path) || fs.isDirectory(path)) return null;
      return fs.readBytes(path);
    },

    reconcile(live) {
      const skills = skillsRoot();
      const liveByFolder = new Map<string, Set<string>>();
      for (const ref of live) {
        const digests = liveByFolder.get(ref.folderName) ?? new Set<string>();
        digests.add(skillContentHashHex(ref.contentHash));
        liveByFolder.set(ref.folderName, digests);
      }
      if (fs.isDirectory(skills)) {
        for (const folder of fs.list(skills)) {
          const digests = liveByFolder.get(folder);
          if (!digests) {
            safeRemove(fs, [...skills, folder]);
            continue;
          }
          const folderPath = [...skills, folder];
          if (!fs.isDirectory(folderPath)) continue;
          for (const digest of fs.list(folderPath)) {
            if (!digests.has(digest)) safeRemove(fs, [...folderPath, digest]);
          }
        }
      }
      safeRemove(fs, stagingRoot());
    },
  };
}

function assertSegment(value: string): void {
  if (!SEGMENT_PATTERN.test(value) || value === '.' || value === '..') {
    throw new SkillsError('package-invalid', `Invalid storage segment: ${value}`);
  }
}

function safeRemove(fs: SkillFileSystem, path: readonly string[]): void {
  try {
    if (fs.exists(path)) fs.remove(path);
  } catch (error) {
    logger.warn('Failed to remove Skill storage path', { error, path: path.slice(-3).join('/') });
  }
}

/** Expo file-system implementation. Path arrays start with a `file://` root URI. */
export const expoSkillFileSystem: SkillFileSystem = {
  exists: (path) => new File(...path).exists || new Directory(...path).exists,
  isDirectory: (path) => new Directory(...path).exists,
  list: (path) => new Directory(...path).list().map((entry) => entry.name),
  readBytes: (path) => new File(...path).bytes(),
  writeBytes: (path, bytes) => new File(...path).write(bytes),
  createDirectory: (path) => {
    const directory = new Directory(...path);
    if (!directory.exists) directory.create({ intermediates: true, idempotent: true });
  },
  move: (from, to) => new Directory(...from).move(new Directory(...to)),
  remove: (path) => {
    const directory = new Directory(...path);
    if (directory.exists) directory.delete();
    else new File(...path).delete();
  },
};

export const expoSkillStorageRoots: SkillStorageRoots = {
  persistent: () => [storageDirectory().uri],
  cache: () => [Paths.cache.uri],
};

export const skillStorage: SkillStorage = createSkillStorage(
  expoSkillFileSystem,
  expoSkillStorageRoots,
);
