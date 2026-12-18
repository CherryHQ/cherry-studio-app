import {
  ALL_MENTION_TARGET,
  COORDINATOR_MEMBER_NAME,
  MAX_SWARM_SPAWN_BATCH,
  MAX_WORKER_NAME_LENGTH,
  type SwarmBoardMarker,
  type SwarmBoardMessage,
  SwarmError,
  type SwarmMember,
  type SwarmPendingDecision,
  USER_ACTOR_NAME,
} from './types';

const WORKER_NAME_PATTERN = /^[a-z0-9][a-z0-9_-]{0,23}$/;
const MENTION_TOKEN_PATTERN = /(^|[^a-z0-9_.-])@([a-z0-9][a-z0-9_-]{0,23})\b/gi;
const MARKER_PATTERN = /\[(done|blocked)\]/gi;

export type MentionSegment =
  | { readonly kind: 'text'; readonly offset: number; readonly text: string }
  | {
      readonly kind: 'mention';
      readonly offset: number;
      readonly text: string;
      readonly target: string;
    };

export function isValidWorkerName(name: string): boolean {
  if (!name || name.length > MAX_WORKER_NAME_LENGTH) return false;
  if (!WORKER_NAME_PATTERN.test(name)) return false;
  if (name === USER_ACTOR_NAME || name === ALL_MENTION_TARGET || name === COORDINATOR_MEMBER_NAME)
    return false;
  if (name.startsWith(`${COORDINATOR_MEMBER_NAME}-`)) return false;
  return true;
}

export function assertValidWorkerName(name: string): string {
  const normalized = name.trim();
  if (!isValidWorkerName(normalized)) {
    throw new SwarmError(
      'INVALID_WORKER_NAME',
      `Invalid worker name "${name}". Use lowercase a-z, 0-9, - or _ (1-${MAX_WORKER_NAME_LENGTH} chars), starting with a letter or digit, and never "user", "all", "coordinator", or "coordinator-*".`,
    );
  }
  return normalized;
}

export type ExpandedWorkerSpec = {
  readonly name: string;
  readonly sliceTarget?: string;
};

/**
 * Expands a single, homogeneous (`n`), or sharded (`tasks`) spawn request into concrete
 * validated roster names before any state mutation occurs.
 */
export function expandSpawnNames(
  baseName: string,
  options?: { readonly n?: number; readonly tasks?: readonly string[] },
): readonly ExpandedWorkerSpec[] {
  const normalizedBase = baseName.trim();
  const tasks = options?.tasks?.map((item) => item.trim()).filter((item) => item.length > 0);
  const requestedCount = options?.n;

  if (tasks && tasks.length > 0 && requestedCount !== undefined) {
    throw new SwarmError(
      'INVALID_SPAWN_SPEC',
      'Specify either homogeneous count `n` or sharded `tasks`, not both.',
    );
  }

  if (tasks && tasks.length > 0) {
    if (tasks.length > MAX_SWARM_SPAWN_BATCH) {
      throw new SwarmError(
        'INVALID_SPAWN_SPEC',
        `Cannot spawn more than ${MAX_SWARM_SPAWN_BATCH} workers in a single batch.`,
      );
    }
    return tasks.map((sliceTarget, index) => ({
      name: assertValidWorkerName(`${normalizedBase}-${index + 1}`),
      sliceTarget,
    }));
  }

  if (requestedCount !== undefined) {
    if (
      !Number.isInteger(requestedCount) ||
      requestedCount < 1 ||
      requestedCount > MAX_SWARM_SPAWN_BATCH
    ) {
      throw new SwarmError(
        'INVALID_SPAWN_SPEC',
        `Worker count \`n\` must be an integer between 1 and ${MAX_SWARM_SPAWN_BATCH}.`,
      );
    }
    if (requestedCount === 1) {
      return [{ name: assertValidWorkerName(normalizedBase) }];
    }
    return Array.from({ length: requestedCount }, (_, index) => ({
      name: assertValidWorkerName(`${normalizedBase}-${index + 1}`),
    }));
  }

  return [{ name: assertValidWorkerName(normalizedBase) }];
}

export type ParsedMentions = {
  readonly mentions: readonly string[];
  readonly isBroadcast: boolean;
};

/**
 * Extracts explicit `@target` tokens from a board post while ignoring email-like tokens
 * (e.g. `user@example.com`). When `knownMemberNames` is supplied, group prefixes
 * (e.g. `@researcher` matching `researcher-1`, `researcher-2`) expand to matching members.
 */
export function parseMentions(
  text: string,
  knownMemberNames?: ReadonlySet<string>,
): ParsedMentions {
  const ordered: string[] = [];
  const seen = new Set<string>();
  let isBroadcast = false;

  for (const match of text.matchAll(MENTION_TOKEN_PATTERN)) {
    const rawTarget = match[2]?.toLowerCase();
    if (!rawTarget) continue;
    if (rawTarget === ALL_MENTION_TARGET) {
      isBroadcast = true;
      continue;
    }
    if (!knownMemberNames) {
      if (!seen.has(rawTarget)) {
        seen.add(rawTarget);
        ordered.push(rawTarget);
      }
      continue;
    }

    if (knownMemberNames.has(rawTarget)) {
      if (!seen.has(rawTarget)) {
        seen.add(rawTarget);
        ordered.push(rawTarget);
      }
      continue;
    }

    // Group prefix addressing: `@researcher` addresses `researcher-1`, `researcher-2`, ...
    const prefix = `${rawTarget}-`;
    for (const memberName of knownMemberNames) {
      if (memberName.startsWith(prefix) && /^\d+$/.test(memberName.slice(prefix.length))) {
        if (!seen.has(memberName)) {
          seen.add(memberName);
          ordered.push(memberName);
        }
      }
    }
  }

  return { mentions: ordered, isBroadcast };
}

export function parseBoardMarkers(text: string): readonly SwarmBoardMarker[] {
  const found: SwarmBoardMarker[] = [];
  const seen = new Set<SwarmBoardMarker>();
  for (const match of text.matchAll(MARKER_PATTERN)) {
    const marker = match[1]?.toLowerCase() as SwarmBoardMarker | undefined;
    if (marker && !seen.has(marker)) {
      seen.add(marker);
      found.push(marker);
    }
  }
  return found;
}

/**
 * Resolves which members should wake when a message lands on the shared board.
 * - Never wakes the author.
 * - Never wakes terminal `stopped` members.
 * - Never wakes members with active pending user decisions (prevents overlapping runs while suspended).
 * - Broadcasts wake parked and done members. Only a direct reply can unblock a decision-free worker.
 */
export function resolveWakeTargets(
  message: Pick<SwarmBoardMessage, 'author' | 'mentions' | 'isBroadcast'>,
  members: readonly SwarmMember[],
  pendingDecisions: readonly SwarmPendingDecision[] = [],
): readonly string[] {
  const explicit = new Set(message.mentions);
  const decisionBlocked = new Set(
    pendingDecisions
      .filter((decision) => decision.status === 'pending')
      .map((decision) => decision.memberName),
  );
  const targets: string[] = [];

  for (const member of members) {
    if (member.role !== 'worker' || member.name === message.author) continue;
    if (member.status === 'stopped') continue;
    if (decisionBlocked.has(member.name)) continue;

    if (explicit.has(member.name)) {
      if (member.status === 'waiting' || member.status === 'done' || member.status === 'blocked') {
        targets.push(member.name);
      }
      continue;
    }

    if (message.isBroadcast && (member.status === 'waiting' || member.status === 'done')) {
      targets.push(member.name);
    }
  }

  return targets;
}

/** Splits board message prose into plain text and `@mention` runs for monochrome highlighting. */
export function splitMentionSegments(text: string): readonly MentionSegment[] {
  if (!text) return [];
  const segments: MentionSegment[] = [];
  let cursor = 0;

  for (const match of text.matchAll(MENTION_TOKEN_PATTERN)) {
    const matchIndex = match.index ?? 0;
    const lead = match[1] ?? '';
    const target = match[2] ?? '';
    const tokenStart = matchIndex + lead.length;
    const tokenText = `@${target}`;
    if (tokenStart > cursor) {
      segments.push({ kind: 'text', offset: cursor, text: text.slice(cursor, tokenStart) });
    }
    segments.push({
      kind: 'mention',
      offset: tokenStart,
      text: tokenText,
      target: target.toLowerCase(),
    });
    cursor = tokenStart + tokenText.length;
  }

  if (cursor < text.length) {
    segments.push({ kind: 'text', offset: cursor, text: text.slice(cursor) });
  }
  return segments;
}
