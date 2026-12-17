import { tagAvatarMotionAvatar } from '@cherrystudio/avatar-motion/schema';
import { loggerService } from '@logger';

import {
  createUserContentImageStorage,
  STORED_NAME_UUID_FRAGMENT,
  type UserContentImageStorage,
  type UserContentImageStorageConfig,
} from '@/backend/services/file/userContentImageStorage';

import {
  AGENT_AVATARS_DIRECTORY,
  agentAvatarMotions,
  removeAgentMotionAvatar,
  type AgentAvatarMotionStorage,
} from './agentAvatarMotionStorage';

const logger = loggerService.withContext('AgentAvatarStorage');
/**
 * Column-value prefix for a managed avatar image, matching the user-avatar
 * convention: deliberately not `file:`, which collides with the `file://` URL
 * scheme. The column never holds an absolute path — iOS relocates the app
 * container between launches, so a stored absolute path stops resolving.
 */
const STORED_AVATAR_PREFIX = 'agent-avatar-file:';

/**
 * One file per Agent, so the stored name carries the owner: `{agentId}.{uuid}.webp`.
 * The uuid rotates on every replace because the uri doubles as the image cache
 * key — reusing the path would keep the previous photo on screen.
 */
export const AGENT_AVATAR_IMAGE_CONFIG: UserContentImageStorageConfig = {
  directoryName: AGENT_AVATARS_DIRECTORY,
  storedNamePattern: new RegExp(
    `^${STORED_NAME_UUID_FRAGMENT}\\.${STORED_NAME_UUID_FRAGMENT}\\.webp$`,
    'i',
  ),
};

/** Production instance. Tests inject their own storage into the functions below. */
export const agentAvatarImages = createUserContentImageStorage(AGENT_AVATAR_IMAGE_CONFIG);

function storedAvatarName(avatar: string): string | undefined {
  return avatar.startsWith(STORED_AVATAR_PREFIX)
    ? avatar.slice(STORED_AVATAR_PREFIX.length)
    : undefined;
}

/**
 * Resolve the column value into an image URI for this device, rebuilding the
 * absolute path per call. Unlike the user avatar there is no direct-URI escape
 * hatch. Built-in emoji avatars have no file to resolve.
 */
export async function resolveAgentAvatarUri(
  images: UserContentImageStorage,
  avatar: null | string,
): Promise<string | undefined> {
  const storedName = avatar ? storedAvatarName(avatar) : undefined;

  return storedName ? images.resolve(storedName) : undefined;
}

/** Best-effort removal of a managed Agent avatar file (static or `.cavatar`) after deletion or replacement. */
export async function removeAgentAvatar(
  images: UserContentImageStorage,
  avatar: null | string,
  agentId?: string,
  motion: Pick<AgentAvatarMotionStorage, 'remove'> = agentAvatarMotions,
): Promise<void> {
  const storedName = avatar ? storedAvatarName(avatar) : undefined;
  if (!storedName) {
    await removeAgentMotionAvatar(motion, avatar, agentId);
    return;
  }
  try {
    await images.remove(storedName);
  } catch (error) {
    logger.warn('Failed to delete a removed agent avatar', error as Error, {
      ...(agentId ? { agentId } : {}),
      storedName,
    });
  }
}

/**
 * Create the new managed image before switching the column. A column write
 * failure compensates the new file, so a failed replace leaves neither an
 * orphan nor a dangling reference; the previous file is removed only once the
 * new reference is durable.
 *
 * Returns whatever `persistAvatar` returned, which is how a caller gets the
 * updated record without having to re-read it — and without a nullable local
 * that only the control flow proves is set.
 */
async function replaceManagedAvatar<TPersisted>(options: {
  agentId: string;
  createNext: () => Promise<string>;
  removeNext: (storedName: string) => Promise<boolean>;
  tagNext: (storedName: string) => string;
  persistAvatar: (avatar: string) => Promise<TPersisted>;
  images: UserContentImageStorage;
  motion: Pick<AgentAvatarMotionStorage, 'remove'>;
  previousAvatar: null | string;
}): Promise<TPersisted> {
  const nextName = await options.createNext();
  let persisted: TPersisted;

  try {
    persisted = await options.persistAvatar(options.tagNext(nextName));
  } catch (error) {
    try {
      await options.removeNext(nextName);
    } catch (cleanupError) {
      logger.error(
        'Failed to delete a new agent avatar after the column write failed',
        cleanupError as Error,
        { agentId: options.agentId, storedName: nextName },
      );
    }
    throw error;
  }

  await removeAgentAvatar(options.images, options.previousAvatar, options.agentId, options.motion);
  return persisted;
}

export function replaceAgentAvatar<TPersisted>(
  images: UserContentImageStorage,
  agentId: string,
  sourceUri: string,
  previousAvatar: null | string,
  persistAvatar: (avatar: string) => Promise<TPersisted>,
  motion: Pick<AgentAvatarMotionStorage, 'remove'> = agentAvatarMotions,
): Promise<TPersisted> {
  return replaceManagedAvatar({
    agentId,
    createNext: () => images.create(sourceUri, agentId),
    removeNext: (storedName) => images.remove(storedName),
    tagNext: (storedName) => `${STORED_AVATAR_PREFIX}${storedName}`,
    persistAvatar,
    images,
    motion,
    previousAvatar,
  });
}

export function replaceAgentMotionAvatar<TPersisted>(
  images: UserContentImageStorage,
  motion: Pick<AgentAvatarMotionStorage, 'create' | 'remove'>,
  agentId: string,
  sourceUri: string,
  previousAvatar: null | string,
  persistAvatar: (avatar: string) => Promise<TPersisted>,
): Promise<TPersisted> {
  return replaceManagedAvatar({
    agentId,
    createNext: () => motion.create(sourceUri, agentId),
    removeNext: (storedName) => motion.remove(storedName),
    tagNext: tagAvatarMotionAvatar,
    persistAvatar,
    images,
    motion,
    previousAvatar,
  });
}
