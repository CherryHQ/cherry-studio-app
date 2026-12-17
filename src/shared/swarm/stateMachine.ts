import { expandSpawnNames, parseBoardMarkers, parseMentions, resolveWakeTargets } from './mentions';
import {
  COORDINATOR_MEMBER_NAME,
  type CompleteSwarmInput,
  type CreateSwarmInput,
  DEFAULT_MAX_BOARD_HISTORY,
  MAX_BOARD_HISTORY,
  MIN_BOARD_HISTORY,
  type PostBoardMessageInput,
  type ReadBoardQuery,
  type RegisterDecisionInput,
  type ResolveDecisionInput,
  type SpawnWorkersInput,
  type StopMemberInput,
  type StopSwarmInput,
  type SwarmArtifactRef,
  type SwarmBoardMessage,
  SwarmError,
  type SwarmMember,
  type SwarmMemberStatus,
  type SwarmPendingDecision,
  type SwarmRun,
  USER_ACTOR_NAME,
} from './types';

const ALLOWED_MEMBER_TRANSITIONS: Readonly<
  Record<SwarmMemberStatus, readonly SwarmMemberStatus[]>
> = {
  working: ['working', 'waiting', 'blocked', 'done', 'stopped'],
  waiting: ['waiting', 'working', 'blocked', 'done', 'stopped'],
  blocked: ['blocked', 'working', 'waiting', 'done', 'stopped'],
  done: ['done', 'working', 'stopped'],
  stopped: ['stopped'],
};

function clampBoardHistory(value?: number): number {
  if (value === undefined || !Number.isFinite(value)) return DEFAULT_MAX_BOARD_HISTORY;
  return Math.max(MIN_BOARD_HISTORY, Math.min(MAX_BOARD_HISTORY, Math.floor(value)));
}

function assertSwarmActive(run: SwarmRun): void {
  if (run.status !== 'active') {
    throw new SwarmError(
      'SWARM_NOT_ACTIVE',
      `Swarm "${run.id}" is ${run.status} and cannot accept new work.`,
    );
  }
}

function findMemberOrThrow(run: SwarmRun, memberName: string): SwarmMember {
  const member = run.members.find((item) => item.name === memberName);
  if (!member) {
    throw new SwarmError(
      'MEMBER_NOT_FOUND',
      `Member "${memberName}" does not exist in swarm "${run.id}".`,
    );
  }
  return member;
}

function assertValidTransition(
  memberName: string,
  from: SwarmMemberStatus,
  to: SwarmMemberStatus,
): void {
  if (from === 'stopped' && to !== 'stopped') {
    throw new SwarmError(
      'MEMBER_ALREADY_STOPPED',
      `Stopped member "${memberName}" is terminal and cannot transition to "${to}". Spawn a new worker name instead.`,
    );
  }
  if (!ALLOWED_MEMBER_TRANSITIONS[from].includes(to)) {
    throw new SwarmError(
      'INVALID_TRANSITION',
      `Invalid status transition for "${memberName}": ${from} -> ${to}.`,
    );
  }
}

function appendBoundedBoard(
  board: readonly SwarmBoardMessage[],
  nextMessage: SwarmBoardMessage,
  maxBoardHistory: number,
): readonly SwarmBoardMessage[] {
  const combined = [...board, nextMessage];
  if (combined.length <= maxBoardHistory) return combined;
  return combined.slice(combined.length - maxBoardHistory);
}

function mergeArtifacts(
  existing: readonly SwarmArtifactRef[],
  incoming: readonly SwarmArtifactRef[] | undefined,
): readonly SwarmArtifactRef[] {
  if (!incoming || incoming.length === 0) return existing;
  const seen = new Set(existing.map((item) => item.id));
  const additions = incoming.filter((item) => !seen.has(item.id));
  return additions.length > 0 ? [...existing, ...additions] : existing;
}

/**
 * Checks whether `candidateDescendant` is owned directly or transitively by `owner`.
 * Guards against ownership cycles with a visited set.
 */
function isOwnedDescendant(
  members: readonly SwarmMember[],
  owner: string,
  candidateDescendant: string,
): boolean {
  const byName = new Map(members.map((member) => [member.name, member]));
  let current = byName.get(candidateDescendant);
  const visited = new Set<string>();
  while (current && !visited.has(current.name)) {
    visited.add(current.name);
    if (current.name === COORDINATOR_MEMBER_NAME) return false;
    if (current.ownerName === owner) return true;
    current = byName.get(current.ownerName);
  }
  return false;
}

export function createSwarmRun(input: CreateSwarmInput): SwarmRun {
  const now = input.now ?? Date.now();
  const title = input.title.trim();
  const goal = input.goal.trim();
  if (!title) {
    throw new SwarmError('INVALID_SPAWN_SPEC', 'Swarm title must not be empty.');
  }
  if (!goal) {
    throw new SwarmError('INVALID_SPAWN_SPEC', 'Swarm goal must not be empty.');
  }

  const coordinator: SwarmMember = {
    name: COORDINATOR_MEMBER_NAME,
    role: 'coordinator',
    status: 'working',
    ownerName: USER_ACTOR_NAME,
    brief: goal,
    contextMode: 'fresh',
    modelId: input.coordinatorModelId,
    lastReadSeq: 0,
    lastPostedSeq: 0,
    createdAt: now,
    updatedAt: now,
  };

  return {
    id: input.id,
    parentSessionId: input.parentSessionId,
    ...(input.originMessageId ? { originMessageId: input.originMessageId } : {}),
    title,
    goal,
    ...(input.templateId ? { templateId: input.templateId } : {}),
    status: 'active',
    ...(input.coordinatorModelId ? { coordinatorModelId: input.coordinatorModelId } : {}),
    maxBoardHistory: clampBoardHistory(input.maxBoardHistory),
    nextSeq: 1,
    members: [coordinator],
    board: [],
    artifacts: [],
    pendingDecisions: [],
    createdAt: now,
    updatedAt: now,
  };
}

export type SpawnWorkersResult = {
  readonly run: SwarmRun;
  readonly spawned: readonly SwarmMember[];
  readonly boardMessages: readonly SwarmBoardMessage[];
};

export function spawnSwarmWorkers(run: SwarmRun, input: SpawnWorkersInput): SpawnWorkersResult {
  assertSwarmActive(run);
  const now = input.now ?? Date.now();
  const brief = input.brief.trim();
  if (!brief) {
    throw new SwarmError('INVALID_SPAWN_SPEC', 'Worker brief must not be empty.');
  }

  const ownerName = input.ownerName?.trim() || COORDINATOR_MEMBER_NAME;
  const owner = findMemberOrThrow(run, ownerName);
  if (owner.status === 'stopped') {
    throw new SwarmError(
      'MEMBER_ALREADY_STOPPED',
      `Stopped member "${ownerName}" cannot spawn workers.`,
    );
  }

  const contextMode = input.contextMode ?? 'fresh';
  const modelId = input.modelId?.trim() || undefined;
  if (contextMode === 'fork' && modelId) {
    throw new SwarmError(
      'FORK_MODEL_OVERRIDE_FORBIDDEN',
      'Forked workers inherit the parent conversation model and cannot override `modelId`.',
    );
  }
  const forkFrom =
    contextMode === 'fork' ? input.forkFrom?.trim() || COORDINATOR_MEMBER_NAME : undefined;
  if (forkFrom) {
    findMemberOrThrow(run, forkFrom);
  }

  const specs = expandSpawnNames(input.name, { n: input.n, tasks: input.tasks });
  const existingNames = new Set(run.members.map((member) => member.name));
  for (const spec of specs) {
    if (existingNames.has(spec.name)) {
      throw new SwarmError(
        'DUPLICATE_MEMBER',
        `Worker "${spec.name}" already exists in swarm "${run.id}".`,
      );
    }
    existingNames.add(spec.name);
  }

  let nextSeq = run.nextSeq;
  let board = run.board;
  const spawned: SwarmMember[] = [];
  const boardMessages: SwarmBoardMessage[] = [];

  for (const spec of specs) {
    const memberBrief = spec.sliceTarget ? `${brief}\n\nTarget slice: ${spec.sliceTarget}` : brief;
    const seq = nextSeq;
    nextSeq += 1;

    const post: SwarmBoardMessage = {
      seq,
      swarmId: run.id,
      author: ownerName,
      text: `@${spec.name} ${memberBrief}`,
      mentions: [spec.name],
      isBroadcast: false,
      markers: [],
      artifacts: [],
      createdAt: now,
    };
    board = appendBoundedBoard(board, post, run.maxBoardHistory);
    boardMessages.push(post);

    spawned.push({
      name: spec.name,
      role: 'worker',
      status: 'working',
      ownerName,
      brief: memberBrief,
      ...(spec.sliceTarget ? { sliceTarget: spec.sliceTarget } : {}),
      contextMode,
      ...(forkFrom ? { forkFrom } : {}),
      ...(modelId ? { modelId } : {}),
      lastReadSeq: seq,
      lastPostedSeq: 0,
      createdAt: now,
      updatedAt: now,
    });
  }

  const members = [
    ...run.members.map((member) =>
      member.name === ownerName
        ? {
            ...member,
            lastPostedSeq: nextSeq - 1,
            lastReadSeq: Math.max(member.lastReadSeq, nextSeq - 1),
            updatedAt: now,
          }
        : member,
    ),
    ...spawned,
  ];

  return {
    run: {
      ...run,
      nextSeq,
      members,
      board,
      updatedAt: now,
    },
    spawned,
    boardMessages,
  };
}

export function bindWorkerSession(
  run: SwarmRun,
  memberName: string,
  binding: { readonly sessionId: string; readonly answerId?: string; readonly now?: number },
): SwarmRun {
  findMemberOrThrow(run, memberName);
  const now = binding.now ?? Date.now();
  return {
    ...run,
    members: run.members.map((member) =>
      member.name === memberName
        ? {
            ...member,
            subagentSessionId: binding.sessionId,
            ...(binding.answerId ? { subagentAnswerId: binding.answerId } : {}),
            updatedAt: now,
          }
        : member,
    ),
    updatedAt: now,
  };
}

export type PostBoardMessageResult = {
  readonly run: SwarmRun;
  readonly message: SwarmBoardMessage;
  readonly wakeTargets: readonly string[];
};

export function postSwarmMessage(
  run: SwarmRun,
  input: PostBoardMessageInput,
): PostBoardMessageResult {
  assertSwarmActive(run);
  const now = input.now ?? Date.now();
  const text = input.text.trim();
  if (!text) {
    throw new SwarmError('INVALID_SPAWN_SPEC', 'Board message text must not be empty.');
  }

  const author = input.author.trim();
  if (author !== USER_ACTOR_NAME) {
    const member = findMemberOrThrow(run, author);
    if (member.status === 'stopped') {
      throw new SwarmError(
        'MEMBER_ALREADY_STOPPED',
        `Stopped member "${author}" cannot post to the board.`,
      );
    }
  }

  const knownNames = new Set(run.members.map((member) => member.name));
  const { mentions, isBroadcast } = parseMentions(text, knownNames);
  const markers = parseBoardMarkers(text);
  const artifacts = input.artifacts ?? [];

  const seq = run.nextSeq;
  const message: SwarmBoardMessage = {
    seq,
    swarmId: run.id,
    author,
    text,
    mentions,
    isBroadcast,
    markers,
    artifacts,
    createdAt: now,
  };

  const wakeTargets = resolveWakeTargets(message, run.members);
  const wakeSet = new Set(wakeTargets);

  const members = run.members.map((member) => {
    if (member.name === author) {
      let nextStatus = member.status;
      if (markers.includes('blocked')) {
        nextStatus = 'blocked';
      } else if (markers.includes('done') && member.role === 'worker') {
        nextStatus = 'done';
      }
      return {
        ...member,
        status: nextStatus,
        lastPostedSeq: seq,
        lastReadSeq: Math.max(member.lastReadSeq, seq),
        updatedAt: now,
      };
    }

    if (wakeSet.has(member.name)) {
      const hasPendingDecisions = run.pendingDecisions.some(
        (decision) => decision.memberName === member.name && decision.status === 'pending',
      );
      return {
        ...member,
        status: hasPendingDecisions ? 'blocked' : 'working',
        updatedAt: now,
      };
    }

    return member;
  });

  return {
    run: {
      ...run,
      nextSeq: seq + 1,
      members,
      board: appendBoundedBoard(run.board, message, run.maxBoardHistory),
      artifacts: mergeArtifacts(run.artifacts, artifacts),
      updatedAt: now,
    },
    message,
    wakeTargets,
  };
}

export function readSwarmBoard(
  run: SwarmRun,
  query: ReadBoardQuery = {},
): readonly SwarmBoardMessage[] {
  if (query.seqs && query.seqs.length > 0) {
    const requested = new Set(query.seqs);
    return run.board.filter((message) => requested.has(message.seq));
  }

  const limit = Math.max(1, Math.min(query.limit ?? 20, run.maxBoardHistory));
  if (query.since !== undefined) {
    return run.board.filter((message) => message.seq > query.since!).slice(0, limit);
  }
  return run.board.slice(Math.max(0, run.board.length - limit));
}

export function markMemberRead(run: SwarmRun, memberName: string, upToSeq: number): SwarmRun {
  const member = findMemberOrThrow(run, memberName);
  const nextReadSeq = Math.max(member.lastReadSeq, upToSeq);
  if (nextReadSeq === member.lastReadSeq) return run;
  return {
    ...run,
    members: run.members.map((item) =>
      item.name === memberName ? { ...item, lastReadSeq: nextReadSeq } : item,
    ),
  };
}

export function transitionMemberStatus(
  run: SwarmRun,
  memberName: string,
  nextStatus: SwarmMemberStatus,
  options?: { readonly statusNote?: string; readonly now?: number },
): SwarmRun {
  const member = findMemberOrThrow(run, memberName);
  assertValidTransition(memberName, member.status, nextStatus);
  const now = options?.now ?? Date.now();

  return {
    ...run,
    members: run.members.map((item) =>
      item.name === memberName
        ? {
            ...item,
            status: nextStatus,
            ...(options?.statusNote !== undefined ? { statusNote: options.statusNote } : {}),
            ...(nextStatus === 'stopped' ? { stoppedAt: now } : {}),
            updatedAt: now,
          }
        : item,
    ),
    updatedAt: now,
  };
}

export function registerSwarmDecision(run: SwarmRun, input: RegisterDecisionInput): SwarmRun {
  assertSwarmActive(run);
  const member = findMemberOrThrow(run, input.memberName);
  if (member.status === 'stopped') {
    throw new SwarmError(
      'MEMBER_ALREADY_STOPPED',
      `Stopped member "${input.memberName}" cannot queue a decision.`,
    );
  }
  const now = input.now ?? Date.now();
  const existing = run.pendingDecisions.find((item) => item.id === input.id);
  if (existing && existing.status === 'pending') return run;

  const decision: SwarmPendingDecision = {
    id: input.id,
    swarmId: run.id,
    memberName: input.memberName,
    kind: input.kind,
    title: input.title.trim(),
    ...(input.summary ? { summary: input.summary.trim() } : {}),
    ...(input.sessionId ? { sessionId: input.sessionId } : {}),
    createdAt: now,
    status: 'pending',
  };

  return {
    ...run,
    members: run.members.map((item) =>
      item.name === input.memberName
        ? { ...item, status: 'blocked', statusNote: decision.title, updatedAt: now }
        : item,
    ),
    pendingDecisions: [...run.pendingDecisions.filter((item) => item.id !== input.id), decision],
    updatedAt: now,
  };
}

export function resolveSwarmDecision(run: SwarmRun, input: ResolveDecisionInput): SwarmRun {
  const target = run.pendingDecisions.find((item) => item.id === input.decisionId);
  if (!target) {
    throw new SwarmError(
      'DECISION_NOT_FOUND',
      `Pending decision "${input.decisionId}" not found in swarm "${run.id}".`,
    );
  }
  if (target.status !== 'pending') return run;
  const now = input.now ?? Date.now();

  const pendingDecisions = run.pendingDecisions.map((item) =>
    item.id === input.decisionId ? { ...item, status: input.status, resolvedAt: now } : item,
  );
  const stillBlocked = pendingDecisions.some(
    (item) => item.memberName === target.memberName && item.status === 'pending',
  );

  const members = run.members.map((member) => {
    if (member.name !== target.memberName) return member;
    if (member.status === 'stopped' || member.status === 'done') return member;
    return {
      ...member,
      status: stillBlocked ? 'blocked' : 'working',
      ...(stillBlocked ? {} : { statusNote: undefined }),
      updatedAt: now,
    };
  });

  return {
    ...run,
    members,
    pendingDecisions,
    updatedAt: now,
  };
}

export type StopMemberResult = {
  readonly run: SwarmRun;
  readonly stoppedMember: SwarmMember;
};

/**
 * Stops a single named worker permanently.
 * Invariants:
 * - Coordinator cannot be killed individually (stop the whole swarm instead).
 * - Workers may never self-kill, kill an ancestor, or kill a peer they do not own.
 * - Coordinator and user may stop any worker.
 */
export function stopSwarmMember(run: SwarmRun, input: StopMemberInput): StopMemberResult {
  const target = findMemberOrThrow(run, input.target);
  if (target.role === 'coordinator') {
    throw new SwarmError(
      'CYCLIC_OR_FORBIDDEN_STOP',
      'Cannot stop the coordinator individually; stop the entire swarm instead.',
    );
  }

  const actor = input.actor.trim();
  const isPrivileged = actor === COORDINATOR_MEMBER_NAME || actor === USER_ACTOR_NAME;
  if (!isPrivileged) {
    findMemberOrThrow(run, actor);
    if (actor === target.name) {
      throw new SwarmError(
        'CYCLIC_OR_FORBIDDEN_STOP',
        `Worker "${actor}" cannot stop itself; post [done] or [blocked] to the board instead.`,
      );
    }
    if (isOwnedDescendant(run.members, target.name, actor)) {
      throw new SwarmError(
        'CYCLIC_OR_FORBIDDEN_STOP',
        `Cyclic stop rejected: "${target.name}" is an ancestor of "${actor}".`,
      );
    }
    if (!isOwnedDescendant(run.members, actor, target.name)) {
      throw new SwarmError(
        'CYCLIC_OR_FORBIDDEN_STOP',
        `Worker "${actor}" may only stop helpers it owns; "${target.name}" is owned by "${target.ownerName}".`,
      );
    }
  }

  if (target.status === 'stopped') {
    return { run, stoppedMember: target };
  }

  const now = input.now ?? Date.now();
  const stoppedMember: SwarmMember = {
    ...target,
    status: 'stopped',
    ...(input.reason ? { statusNote: input.reason } : {}),
    stoppedAt: now,
    updatedAt: now,
  };

  const pendingDecisions = run.pendingDecisions.map((decision) =>
    decision.memberName === target.name && decision.status === 'pending'
      ? { ...decision, status: 'cancelled' as const, resolvedAt: now }
      : decision,
  );

  return {
    run: {
      ...run,
      members: run.members.map((item) => (item.name === target.name ? stoppedMember : item)),
      pendingDecisions,
      updatedAt: now,
    },
    stoppedMember,
  };
}

export function completeSwarmRun(run: SwarmRun, input: CompleteSwarmInput): SwarmRun {
  assertSwarmActive(run);
  const now = input.now ?? Date.now();
  const summary = input.summary.trim();
  if (!summary) {
    throw new SwarmError('INVALID_SPAWN_SPEC', 'Completion summary must not be empty.');
  }

  const artifacts = input.artifacts ?? [];
  const seq = run.nextSeq;
  const finalPost: SwarmBoardMessage = {
    seq,
    swarmId: run.id,
    author: COORDINATOR_MEMBER_NAME,
    text: `[done] ${summary}`,
    mentions: [],
    isBroadcast: false,
    markers: ['done'],
    artifacts,
    createdAt: now,
  };

  const members = run.members.map((member) => {
    if (member.role === 'coordinator') {
      return {
        ...member,
        status: 'done' as const,
        lastPostedSeq: seq,
        lastReadSeq: seq,
        updatedAt: now,
      };
    }
    if (member.status === 'done' || member.status === 'stopped') return member;
    return {
      ...member,
      status: 'stopped' as const,
      stoppedAt: now,
      updatedAt: now,
    };
  });

  const pendingDecisions = run.pendingDecisions.map((decision) =>
    decision.status === 'pending'
      ? { ...decision, status: 'cancelled' as const, resolvedAt: now }
      : decision,
  );

  return {
    ...run,
    status: 'completed',
    summary,
    nextSeq: seq + 1,
    members,
    board: appendBoundedBoard(run.board, finalPost, run.maxBoardHistory),
    artifacts: mergeArtifacts(run.artifacts, artifacts),
    pendingDecisions,
    updatedAt: now,
    endedAt: now,
  };
}

export function stopSwarmRun(run: SwarmRun, input: StopSwarmInput = {}): SwarmRun {
  if (run.status !== 'active') return run;
  const now = input.now ?? Date.now();
  const terminalStatus = input.status ?? 'stopped';

  const members = run.members.map((member) =>
    member.status === 'done' || member.status === 'stopped'
      ? member
      : {
          ...member,
          status: 'stopped' as const,
          ...(input.reason ? { statusNote: input.reason } : {}),
          stoppedAt: now,
          updatedAt: now,
        },
  );

  const pendingDecisions = run.pendingDecisions.map((decision) =>
    decision.status === 'pending'
      ? { ...decision, status: 'cancelled' as const, resolvedAt: now }
      : decision,
  );

  return {
    ...run,
    status: terminalStatus,
    ...(input.reason ? { summary: input.reason } : {}),
    members,
    pendingDecisions,
    updatedAt: now,
    endedAt: now,
  };
}

/**
 * Reconciles an active Swarm left behind after an OS kill or app restart.
 * Cancels stale pending decisions and transitions unfinished members to `stopped`
 * so the UI never displays a permanently stuck progress indicator.
 */
export function reconcileInterruptedSwarm(run: SwarmRun, now = Date.now()): SwarmRun {
  if (run.status !== 'active') return run;
  return stopSwarmRun(run, {
    actor: USER_ACTOR_NAME,
    reason: 'Interrupted by application restart.',
    status: 'stopped',
    now,
  });
}
