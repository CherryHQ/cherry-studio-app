import {
  purgeAvatarMotionCache,
  resolveCachedAvatarPoster,
} from '@cherrystudio/avatar-motion/cache';
import {
  decodeAvatarArchive,
  isAvatarMotionStoredName,
  parseAvatarMotionStoredName,
  tagAvatarMotionAvatar,
  type AvatarFrameStyle,
} from '@cherrystudio/avatar-motion/schema';
import { loggerService } from '@logger';
import { randomUUID } from 'expo-crypto';
import { Directory, File } from 'expo-file-system';

import { storageDirectory } from '@/backend/data/storage/storagePaths';

const logger = loggerService.withContext('AgentAvatarMotionStorage');
const AGENT_AVATARS_DIRECTORY = 'agent-avatars';

export type AgentAvatarMotionStorage = {
  /** Validates and stores a `.cavatar` archive, returning `{agentId}.{uuid}.cavatar`. */
  create(sourceUri: string, agentId: string): Promise<string>;
  remove(storedName: string): Promise<boolean>;
  resolve(storedName: string): Promise<string | undefined>;
  resolvePoster(
    storedName: string,
  ): Promise<{ posterUri: string; frameStyle: AvatarFrameStyle } | undefined>;
};

function avatarsDirectory(): Directory {
  return new Directory(storageDirectory(), AGENT_AVATARS_DIRECTORY);
}

function storedMotionFile(storedName: string): File | undefined {
  return isAvatarMotionStoredName(storedName)
    ? new File(avatarsDirectory(), storedName)
    : undefined;
}

/**
 * Plain-directory storage for `.cavatar` archives inside `agent-avatars/`.
 * Kept flat alongside `.webp` avatars so `backupResources.ts` backs up and restores
 * motion avatars without adding nested directories.
 */
export function createAgentAvatarMotionStorage(): AgentAvatarMotionStorage {
  return {
    async create(sourceUri, agentId) {
      const source = new File(sourceUri);
      if (!source.exists) {
        throw new Error('Motion avatar source archive does not exist.');
      }
      const bytes = await source.bytes();
      // Validate strict container schema & limits before persisting to managed storage.
      decodeAvatarArchive(bytes);

      const storedName = `${agentId}.${randomUUID()}.cavatar`;
      if (!isAvatarMotionStoredName(storedName)) {
        throw new Error('Invalid Agent id for motion avatar storage.');
      }

      const target = avatarsDirectory();
      if (!target.exists) {
        target.create({ intermediates: true });
      }
      const destination = new File(target, storedName);
      destination.writeSync(bytes);
      return storedName;
    },

    async remove(storedName) {
      const file = storedMotionFile(storedName);
      if (!file?.exists) return false;
      purgeAvatarMotionCache(file.uri);
      file.delete();
      return true;
    },

    async resolve(storedName) {
      const file = storedMotionFile(storedName);
      return file?.exists ? file.uri : undefined;
    },

    async resolvePoster(storedName) {
      const file = storedMotionFile(storedName);
      if (!file?.exists) return undefined;
      const resolved = await resolveCachedAvatarPoster(file.uri);
      if (!resolved) return undefined;
      return {
        posterUri: resolved.posterUri,
        frameStyle: resolved.manifest.frameStyle,
      };
    },
  };
}

export const agentAvatarMotions = createAgentAvatarMotionStorage();

export async function removeAgentMotionAvatar(
  motion: Pick<AgentAvatarMotionStorage, 'remove'>,
  avatar: null | string,
  agentId?: string,
): Promise<void> {
  const storedName = parseAvatarMotionStoredName(avatar);
  if (!storedName) return;
  try {
    await motion.remove(storedName);
  } catch (error) {
    logger.warn('Failed to delete a removed agent motion avatar', error as Error, {
      ...(agentId ? { agentId } : {}),
      storedName,
    });
  }
}

export async function replaceAgentMotionAvatar<TPersisted>(
  motion: Pick<AgentAvatarMotionStorage, 'create' | 'remove'>,
  agentId: string,
  sourceUri: string,
  persistAvatar: (avatar: string) => Promise<TPersisted>,
): Promise<TPersisted> {
  const nextName = await motion.create(sourceUri, agentId);
  try {
    return await persistAvatar(tagAvatarMotionAvatar(nextName));
  } catch (error) {
    try {
      await motion.remove(nextName);
    } catch (cleanupError) {
      logger.error(
        'Failed to delete a new agent motion avatar after the column write failed',
        cleanupError as Error,
        { agentId, storedName: nextName },
      );
    }
    throw error;
  }
}
