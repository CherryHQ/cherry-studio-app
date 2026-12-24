import {
  CHERRY_IP_COLOR_IDS,
  CHERRY_IP_OUTFIT_IDS,
  type CherryIpState,
  tagCherryIpAvatar,
} from '@cherrystudio/cherry-avatar';

import { COORDINATOR_MEMBER_NAME, type SwarmMemberStatus, USER_ACTOR_NAME } from '@/shared/swarm';

export type SwarmCoordinatorIdentity = {
  readonly avatar?: string | null;
  readonly avatarUri?: string | null;
  readonly name?: string | null;
};

export type SwarmAvatarConfig = {
  readonly avatar?: string | null;
  readonly cherryState: CherryIpState;
  readonly name: string;
  readonly uri?: string | null;
};

export type SwarmAvatarPlacement = 'stage' | 'board' | 'audit' | 'capsule' | 'dock' | 'launch';

export type SwarmAvatarRenderMode = {
  readonly animated: boolean;
  readonly cherryState: CherryIpState;
};

/**
 * Hybrid `CherryIpAvatar` Performance Policy:
 * At most ONE active spotlight member on the Stage renders with `animated: true`;
 * every non-spotlight Stage tile, Board row, Audit ledger row, Capsule stack, Dock banner,
 * and Launch preview uses `animated: false` while retaining live semantic `CherryIpState` expressions.
 */
export function resolveSwarmAvatarRenderMode(options: {
  readonly placement: SwarmAvatarPlacement;
  readonly isSpotlight?: boolean;
  readonly status?: SwarmMemberStatus;
}): SwarmAvatarRenderMode {
  const cherryState = memberStatusToCherryState(options.status);
  const animated =
    options.placement === 'stage' &&
    Boolean(options.isSpotlight) &&
    (options.status === 'working' || options.status === 'blocked');
  return { animated, cherryState };
}

function hashWorkerName(input: string): number {
  let hash = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function memberStatusToCherryState(status?: SwarmMemberStatus): CherryIpState {
  switch (status) {
    case 'working':
      return 'running';
    case 'blocked':
      return 'paused';
    case 'done':
      return 'success';
    case 'stopped':
      return 'sleeping';
    case 'waiting':
    default:
      return 'idle';
  }
}

/**
 * Deterministically maps a Swarm member name to `AgentAvatar` props so the same worker
 * keeps a consistent Cherry IP identity across the Capsule stack, Roster, Board, and Dock.
 */
export function resolveSwarmAvatarConfig(
  memberName: string,
  coordinator: SwarmCoordinatorIdentity,
  status?: SwarmMemberStatus,
): SwarmAvatarConfig {
  const cherryState = memberStatusToCherryState(status);
  if (memberName === COORDINATOR_MEMBER_NAME) {
    return {
      avatar: coordinator.avatar,
      cherryState,
      name: coordinator.name?.trim() || COORDINATOR_MEMBER_NAME,
      uri: coordinator.avatarUri,
    };
  }
  if (memberName === USER_ACTOR_NAME) {
    return {
      avatar: tagCherryIpAvatar('mochi', 'ink'),
      cherryState: 'idle',
      name: USER_ACTOR_NAME,
    };
  }
  const digest = hashWorkerName(memberName);
  const outfit = CHERRY_IP_OUTFIT_IDS[digest % CHERRY_IP_OUTFIT_IDS.length] ?? 'orbit';
  const color = CHERRY_IP_COLOR_IDS[(digest >>> 4) % CHERRY_IP_COLOR_IDS.length] ?? 'cobalt';
  return {
    avatar: tagCherryIpAvatar(outfit, color),
    cherryState,
    name: memberName,
  };
}
