import type { AvatarFrameStyle } from '@cherrystudio/avatar-motion/schema';

import type { UserContentImageStorage } from '@/backend/services/file/userContentImageStorage';
import {
  AGENT_AVATAR_FILE_PREFIX,
  AGENT_MANAGED_AVATAR_CODECS,
  type ManagedAgentAvatarKind,
} from '@/shared/data/types/agentAvatar';

import type { AgentAvatarMotionStorage } from './agentAvatarMotionStorage';

export type AgentAvatarProjection = {
  readonly avatarUri: string | null;
  readonly avatarMotionUri: string | null;
  readonly avatarMotionFrameStyle: AvatarFrameStyle | null;
};

export const EMPTY_AVATAR_PROJECTION: AgentAvatarProjection = {
  avatarUri: null,
  avatarMotionUri: null,
  avatarMotionFrameStyle: null,
};

export type ManagedAgentAvatarHandler = {
  resolveUri(storedName: string): Promise<string | undefined>;
  resolveProjection(storedName: string): Promise<AgentAvatarProjection>;
};

export type AgentAvatarRegistry = Record<ManagedAgentAvatarKind, ManagedAgentAvatarHandler>;

/**
 * Matches a persisted `agent.avatar` value to its managed storage handler.
 * Static image names slice directly after the prefix to stay compatible with
 * existing unit test fixtures (filename validation delegates to `images.resolve`);
 * motion archives enforce strict UUID format.
 */
export function matchManagedAgentAvatar(
  avatar: string | null | undefined,
): { readonly kind: ManagedAgentAvatarKind; readonly storedName: string } | undefined {
  if (!avatar) return undefined;
  if (avatar.startsWith(AGENT_AVATAR_FILE_PREFIX)) {
    const storedName = avatar.slice(AGENT_AVATAR_FILE_PREFIX.length);
    return storedName ? { kind: 'image', storedName } : undefined;
  }
  const motionName = AGENT_MANAGED_AVATAR_CODECS.motion.parseStoredName(avatar);
  return motionName ? { kind: 'motion', storedName: motionName } : undefined;
}

export function createAgentAvatarRegistry(dependencies: {
  images: UserContentImageStorage;
  motion: AgentAvatarMotionStorage;
}): AgentAvatarRegistry {
  const { images, motion } = dependencies;
  return {
    image: {
      resolveUri: (storedName) => images.resolve(storedName),
      resolveProjection: async (storedName) => ({
        avatarUri: (await images.resolve(storedName)) ?? null,
        avatarMotionUri: null,
        avatarMotionFrameStyle: null,
      }),
    },
    motion: {
      resolveUri: async (storedName) => (await motion.resolvePoster(storedName))?.posterUri,
      resolveProjection: async (storedName) => {
        const [motionUri, poster] = await Promise.all([
          motion.resolve(storedName),
          motion.resolvePoster(storedName),
        ]);
        return {
          avatarUri: poster?.posterUri ?? null,
          avatarMotionUri: motionUri ?? null,
          avatarMotionFrameStyle: poster?.frameStyle ?? null,
        };
      },
    },
  };
}
