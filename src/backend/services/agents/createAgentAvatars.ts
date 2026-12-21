import { tagCherryIpAvatar } from '@cherrystudio/cherry-avatar';

import type { AgentService } from '@/backend/data/services/AgentService';
import type { UserContentImageStorage } from '@/backend/services/file/userContentImageStorage';
import { DataApiErrorFactory } from '@/shared/data/api/errors';
import type { SetAgentAvatarDto } from '@/shared/data/api/schemas/agents';
import type { Agent } from '@/shared/data/types/agent';

import { agentAvatarMotions, type AgentAvatarMotionStorage } from './agentAvatarMotionStorage';
import {
  createAgentAvatarRegistry,
  EMPTY_AVATAR_PROJECTION,
  matchManagedAgentAvatar,
} from './agentAvatarRegistry';
import {
  removeAgentAvatar,
  replaceAgentAvatar,
  replaceAgentMotionAvatar,
} from './agentAvatarStorage';

type AgentAvatarData = Pick<AgentService, 'getById' | 'setAvatar'>;

export type AgentAvatars = {
  resolveUri(avatar: null | string): Promise<null | string>;
  setAvatar(
    id: string,
    input: SetAgentAvatarDto,
    options?: { expectedUpdatedAt?: string },
  ): Promise<Agent>;
  withUri(agent: Agent): Promise<Agent>;
  withUris(agents: readonly Agent[]): Promise<Agent[]>;
};

/**
 * Owns uploaded avatar files (`.webp`) and motion avatar archives (`.cavatar`) plus
 * their read-time URI projections, which require a directory `backend/data` must not
 * reach into. Built-in emoji and Cherry IP presets pass through unchanged.
 *
 * Writes go create-file → write-column → drop-previous-file, so a failure never
 * leaves an orphaned asset or a column pointing at nothing. Reads project device-local
 * URIs per call because iOS relocates the app container between launches.
 */
export function createAgentAvatars(dependencies: {
  agents: AgentAvatarData;
  images: UserContentImageStorage;
  motion?: AgentAvatarMotionStorage;
}): AgentAvatars {
  const { agents, images, motion = agentAvatarMotions } = dependencies;
  const registry = createAgentAvatarRegistry({ images, motion });
  const resolveUri = async (avatar: null | string): Promise<null | string> => {
    const matched = matchManagedAgentAvatar(avatar);
    return matched ? ((await registry[matched.kind].resolveUri(matched.storedName)) ?? null) : null;
  };
  const withUri = async (agent: Agent): Promise<Agent> => {
    const matched = matchManagedAgentAvatar(agent.avatar);
    const projection = matched
      ? await registry[matched.kind].resolveProjection(matched.storedName)
      : EMPTY_AVATAR_PROJECTION;
    return {
      ...agent,
      ...projection,
    };
  };

  return {
    resolveUri,
    async setAvatar(id, input, options = {}) {
      // Read first: a missing agent fails before anything reaches disk, and the
      // replace needs to know which file it supersedes.
      const current = await agents.getById(id);
      if (
        options.expectedUpdatedAt !== undefined &&
        current.updatedAt !== options.expectedUpdatedAt
      )
        throw DataApiErrorFactory.conflict(
          'The Agent changed. Read it again before changing its avatar.',
        );
      if ('preset' in input) {
        const updated = await agents.setAvatar(
          id,
          tagCherryIpAvatar(input.preset, input.color),
          options,
        );
        await removeAgentAvatar(images, current.avatar, id, motion);
        return withUri(updated);
      }

      if ('motionSourceUri' in input) {
        const updated = await replaceAgentMotionAvatar(
          images,
          motion,
          id,
          input.motionSourceUri,
          current.avatar,
          (avatar) => agents.setAvatar(id, avatar, options),
        );
        return withUri(updated);
      }
      if ('emoji' in input) {
        const updated = await agents.setAvatar(id, input.emoji, options);
        await removeAgentAvatar(images, current.avatar, id, motion);
        return withUri(updated);
      }

      const updated = await replaceAgentAvatar(
        images,
        id,
        input.sourceUri,
        current.avatar,
        (avatar) => agents.setAvatar(id, avatar, options),
        motion,
      );

      return withUri(updated);
    },

    withUri,

    // Resolved per agent rather than batched: this is a file-existence check,
    // not a query, so there is nothing to amortize across rows.
    withUris(list) {
      return Promise.all(list.map(withUri));
    },
  };
}
