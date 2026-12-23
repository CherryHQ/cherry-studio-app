import type { UserContentImageStorage } from '@/backend/services/file/userContentImageStorage';
import {
  AGENT_AVATAR_FILE_PREFIX,
  type ManagedAgentAvatarKind,
} from '@/shared/data/types/agentAvatar';

export type AgentAvatarProjection = {
  readonly avatarUri: string | null;
};

export const EMPTY_AVATAR_PROJECTION: AgentAvatarProjection = {
  avatarUri: null,
};

export type ManagedAgentAvatarHandler = {
  resolveUri(storedName: string): Promise<string | undefined>;
  resolveProjection(storedName: string): Promise<AgentAvatarProjection>;
};

export type AgentAvatarRegistry = Record<ManagedAgentAvatarKind, ManagedAgentAvatarHandler>;

/**
 * Matches a persisted `agent.avatar` value to its managed storage handler.
 * Static image names slice directly after the prefix to stay compatible with
 * existing unit test fixtures (filename validation delegates to `images.resolve`).
 */
export function matchManagedAgentAvatar(
  avatar: string | null | undefined,
): { readonly kind: ManagedAgentAvatarKind; readonly storedName: string } | undefined {
  if (!avatar) return undefined;
  if (avatar.startsWith(AGENT_AVATAR_FILE_PREFIX)) {
    const storedName = avatar.slice(AGENT_AVATAR_FILE_PREFIX.length);
    return storedName ? { kind: 'image', storedName } : undefined;
  }
  return undefined;
}

export function createAgentAvatarRegistry(dependencies: {
  images: UserContentImageStorage;
}): AgentAvatarRegistry {
  const { images } = dependencies;
  return {
    image: {
      resolveUri: (storedName) => images.resolve(storedName),
      resolveProjection: async (storedName) => ({
        avatarUri: (await images.resolve(storedName)) ?? null,
      }),
    },
  };
}
