import {
  expandSpawnNames,
  isValidWorkerName,
  parseBoardMarkers,
  parseMentions,
  resolveWakeTargets,
} from './mentions';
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
  type ResumeSwarmInput,
  type SpawnWorkersInput,
  type StopMemberInput,
  type StopSwarmInput,
  type SwarmArtifactRef,
  type SwarmBoardMessage,
  type SwarmCaller,
  type SwarmDelegation,
  SwarmError,
  type SwarmMember,
  type SwarmMemberStatus,
  type SwarmPendingDecision,
  type SwarmRun,
  USER_ACTOR_NAME,
} from './types';

const ALLOWED_TRANSITIONS: Readonly<Record<SwarmMemberStatus, readonly SwarmMemberStatus[]>> = {
  working: ['working', 'waiting', 'blocked', 'done', 'stopped'],
  waiting: ['waiting', 'working', 'blocked', 'done', 'stopped'],
  blocked: ['blocked', 'working', 'waiting', 'done', 'stopped'],
  done: ['done', 'working', 'blocked', 'stopped'],
  stopped: ['stopped'],
};

function requireNonEmpty(value: string, label: string): string {
  const trimmed = value.trim();
  if (!trimmed) throw new SwarmError('INVALID_SPAWN_SPEC', `${label} must not be empty.`);
  return trimmed;
}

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

function updateMember(
  members: readonly SwarmMember[],
  memberName: string,
  updater: (member: SwarmMember) => SwarmMember,
): readonly SwarmMember[] {
  return members.map((item) => (item.name === memberName ? updater(item) : item));
}

function appendBoundedBoard(
  board: readonly SwarmBoardMessage[],
  message: SwarmBoardMessage,
  maxBoardHistory: number,
): readonly SwarmBoardMessage[] {
  const combined = [...board, message];
  return combined.length <= maxBoardHistory
    ? combined
    : combined.slice(combined.length - maxBoardHistory);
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

function cancelPendingDecisions(
  decisions: readonly SwarmPendingDecision[],
  now: number,
  memberName?: string,
): readonly SwarmPendingDecision[] {
  return decisions.map((decision) =>
    decision.status === 'pending' && (!memberName || decision.memberName === memberName)
      ? { ...decision, status: 'cancelled' as const, resolvedAt: now }
      : decision,
  );
}

/** Checks transitive ownership while guarding against cycles with a visited set. */
function isOwnedDescendant(
  members: readonly SwarmMember[],
  owner: string,
  candidate: string,
): boolean {
  const byName = new Map(members.map((member) => [member.name, member]));
  let current = byName.get(candidate);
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
  const title = requireNonEmpty(input.title, 'Swarm title');
  const goal = requireNonEmpty(input.goal, 'Swarm goal');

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

/**
 * Reactivates a settled (`completed` / `stopped` / `failed`) conversation Swarm back to `active`
 * (or updates metadata on an already-active Swarm) while preserving monotonic `nextSeq`, full
 * board/artifact history, and existing roster. Permanently `stopped` workers are never revived.
 */
export function resumeSwarmRun(run: SwarmRun, input: ResumeSwarmInput = {}): SwarmRun {
  const now = input.now ?? Date.now();
  const nextTitle = input.title?.trim() || run.title;
  const nextGoal = input.goal?.trim() || run.goal;
  const nextTemplateId = input.templateId ?? run.templateId;
  const nextOriginMessageId = input.originMessageId ?? run.originMessageId;
  const wasSettled = run.status !== 'active';

  const metadataChanged =
    nextTitle !== run.title ||
    nextGoal !== run.goal ||
    nextTemplateId !== run.templateId ||
    nextOriginMessageId !== run.originMessageId;

  if (!wasSettled && !metadataChanged) return run;

  const members = wasSettled
    ? run.members.map((member) => {
        if (member.role !== 'coordinator') return member;
        const {
          stoppedAt: _clearedStoppedAt,
          stoppedAtSeq: _clearedStoppedAtSeq,
          ...rest
        } = member;
        return {
          ...rest,
          status: 'working' as const,
          updatedAt: now,
        };
      })
    : run.members;

  const { endedAt: _clearedEndedAt, summary: _clearedSummary, ...baseRun } = run;
  return {
    ...baseRun,
    ...(wasSettled
      ? {
          lifecycle: [
            ...(run.lifecycle ?? []).filter((event) => event.seq >= (run.board[0]?.seq ?? 0)),
            { kind: 'resumed' as const, seq: run.nextSeq, timestamp: now },
          ],
        }
      : {}),
    ...(wasSettled ? {} : run.summary !== undefined ? { summary: run.summary } : {}),
    ...(nextOriginMessageId ? { originMessageId: nextOriginMessageId } : {}),
    ...(nextTemplateId ? { templateId: nextTemplateId } : {}),
    title: nextTitle,
    goal: nextGoal,
    status: 'active',
    members,
    updatedAt: now,
  };
}

export function spawnSwarmWorkers(run: SwarmRun, input: SpawnWorkersInput): SpawnWorkersResult {
  const now = input.now ?? Date.now();
  const ownerName = input.ownerName?.trim() || COORDINATOR_MEMBER_NAME;
  const activeRun =
    run.status === 'active'
      ? run
      : ownerName === COORDINATOR_MEMBER_NAME
        ? resumeSwarmRun(run, { now })
        : (assertSwarmActive(run), run);
  const brief = requireNonEmpty(input.brief, 'Worker brief');

  const owner = findMemberOrThrow(activeRun, ownerName);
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

  const specs = expandSpawnNames(input.name, { n: input.n, tasks: input.tasks });
  const existingNames = new Set(activeRun.members.map((member) => member.name));
  for (const spec of specs) {
    if (existingNames.has(spec.name)) {
      throw new SwarmError(
        'DUPLICATE_MEMBER',
        `Worker "${spec.name}" already exists in swarm "${activeRun.id}".`,
      );
    }
    existingNames.add(spec.name);
  }

  let nextSeq = activeRun.nextSeq;
  let board = activeRun.board;
  const spawned: SwarmMember[] = [];
  const boardMessages: SwarmBoardMessage[] = [];

  for (const spec of specs) {
    const memberBrief = spec.sliceTarget ? `${brief}\n\nTarget slice: ${spec.sliceTarget}` : brief;
    const seq = nextSeq++;
    const post: SwarmBoardMessage = {
      seq,
      swarmId: activeRun.id,
      author: ownerName,
      text: `@${spec.name} ${memberBrief}`,
      mentions: [spec.name],
      brief: true,
      wakeTargets: [spec.name],
      isBroadcast: false,
      markers: [],
      artifacts: [],
      createdAt: now,
    };
    board = appendBoundedBoard(board, post, activeRun.maxBoardHistory);
    boardMessages.push(post);
    spawned.push({
      name: spec.name,
      role: 'worker',
      status: 'working',
      ownerName,
      brief: memberBrief,
      ...(spec.sliceTarget ? { sliceTarget: spec.sliceTarget } : {}),
      contextMode,
      ...(modelId ? { modelId } : {}),
      lastReadSeq: seq,
      lastPostedSeq: 0,
      createdAt: now,
      updatedAt: now,
    });
  }

  const lastSeq = nextSeq - 1;
  const members = [
    ...updateMember(activeRun.members, ownerName, (member) => ({
      ...member,
      lastPostedSeq: lastSeq,
      lastReadSeq: Math.max(member.lastReadSeq, lastSeq),
      updatedAt: now,
    })),
    ...spawned,
  ];

  return {
    run: { ...activeRun, nextSeq, members, board, updatedAt: now },
    spawned,
    boardMessages,
  };
}

export function bindWorkerSession(
  run: SwarmRun,
  memberName: string,
  binding: {
    readonly sessionId: string;
    readonly answerId?: string;
    readonly delegation?: SwarmDelegation;
    readonly now?: number;
  },
): SwarmRun {
  findMemberOrThrow(run, memberName);
  const now = binding.now ?? Date.now();
  return {
    ...run,
    members: updateMember(run.members, memberName, (member) => ({
      ...member,
      subagentSessionId: binding.sessionId,
      ...(binding.delegation ? { delegation: binding.delegation } : {}),
      ...(binding.answerId ? { subagentAnswerId: binding.answerId } : {}),
      updatedAt: now,
    })),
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
  const now = input.now ?? Date.now();
  const text = requireNonEmpty(input.text, 'Board message text');
  const author = input.author.trim();
  const activeRun =
    run.status === 'active'
      ? run
      : author === COORDINATOR_MEMBER_NAME || author === USER_ACTOR_NAME
        ? resumeSwarmRun(run, { now })
        : (assertSwarmActive(run), run);

  if (author !== USER_ACTOR_NAME) {
    const member = findMemberOrThrow(activeRun, author);
    if (member.status === 'stopped') {
      throw new SwarmError(
        'MEMBER_ALREADY_STOPPED',
        `Stopped member "${author}" cannot post to the board.`,
      );
    }
  }

  const { mentions, isBroadcast } = parseMentions(
    text,
    new Set(activeRun.members.map((member) => member.name)),
  );
  const markers = parseBoardMarkers(text);
  const artifacts = input.artifacts ?? [];
  const seq = activeRun.nextSeq;

  const post: SwarmBoardMessage = {
    seq,
    swarmId: activeRun.id,
    author,
    text,
    mentions,
    isBroadcast,
    markers,
    artifacts,
    createdAt: now,
  };

  const wakeTargets = input.suppressWake
    ? []
    : resolveWakeTargets(post, activeRun.members, activeRun.pendingDecisions).filter(
        (name) => !input.executing?.has(name),
      );
  const message = { ...post, wakeTargets };
  const wakeSet = new Set(wakeTargets);

  const members = activeRun.members.map((member) => {
    if (member.name === author) {
      const nextStatus = markers.includes('blocked')
        ? 'blocked'
        : markers.includes('done') && member.role === 'worker'
          ? 'done'
          : member.status;
      return {
        ...member,
        status: nextStatus,
        lastPostedSeq: seq,
        lastReadSeq: Math.max(member.lastReadSeq, seq),
        updatedAt: now,
      };
    }
    return wakeSet.has(member.name)
      ? { ...member, status: 'working' as const, updatedAt: now }
      : member;
  });

  return {
    run: {
      ...activeRun,
      nextSeq: seq + 1,
      members,
      board: appendBoundedBoard(activeRun.board, message, activeRun.maxBoardHistory),
      artifacts: mergeArtifacts(activeRun.artifacts, artifacts),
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
    members: updateMember(run.members, memberName, (item) => ({
      ...item,
      lastReadSeq: nextReadSeq,
    })),
  };
}

export function transitionMemberStatus(
  run: SwarmRun,
  memberName: string,
  nextStatus: SwarmMemberStatus,
  options?: { readonly statusNote?: string; readonly now?: number },
): SwarmRun {
  const member = findMemberOrThrow(run, memberName);
  if (member.status === 'stopped' && nextStatus !== 'stopped') {
    throw new SwarmError(
      'MEMBER_ALREADY_STOPPED',
      `Stopped member "${memberName}" is terminal and cannot transition to "${nextStatus}". Spawn a new worker name instead.`,
    );
  }
  if (!ALLOWED_TRANSITIONS[member.status].includes(nextStatus)) {
    throw new SwarmError(
      'INVALID_TRANSITION',
      `Invalid status transition for "${memberName}": ${member.status} -> ${nextStatus}.`,
    );
  }
  const now = options?.now ?? Date.now();
  return {
    ...run,
    members: updateMember(run.members, memberName, (item) => ({
      ...item,
      status: nextStatus,
      ...(options?.statusNote !== undefined ? { statusNote: options.statusNote } : {}),
      ...(nextStatus === 'stopped' ? { stoppedAt: now, stoppedAtSeq: run.nextSeq - 1 } : {}),
      updatedAt: now,
    })),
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
  const existing = run.pendingDecisions.find((item) => item.id === input.id);
  if (existing) return run;

  const now = input.now ?? Date.now();
  const title = input.title.trim();
  const decision: SwarmPendingDecision = {
    id: input.id,
    swarmId: run.id,
    memberName: input.memberName,
    kind: input.kind,
    title,
    ...(input.summary ? { summary: input.summary.trim() } : {}),
    ...(input.sessionId ? { sessionId: input.sessionId } : {}),
    ...(input.answerId ? { answerId: input.answerId } : {}),
    ...(input.requestId ? { requestId: input.requestId } : {}),
    createdAt: now,
    status: 'pending',
  };

  return {
    ...run,
    members: updateMember(run.members, input.memberName, (item) => ({
      ...item,
      status: 'blocked',
      statusNote: title,
      updatedAt: now,
    })),
    pendingDecisions: [...run.pendingDecisions, decision],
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
    item.id === input.decisionId
      ? { ...item, status: input.status, outcome: input.outcome, resolvedAt: now }
      : item,
  );
  const stillBlocked = pendingDecisions.some(
    (item) => item.memberName === target.memberName && item.status === 'pending',
  );

  return {
    ...run,
    members: updateMember(run.members, target.memberName, (member) =>
      member.status === 'stopped' || member.status === 'done'
        ? member
        : {
            ...member,
            status: stillBlocked ? 'blocked' : 'working',
            ...(stillBlocked ? {} : { statusNote: undefined }),
            updatedAt: now,
          },
    ),
    pendingDecisions,
    updatedAt: now,
  };
}

export function isSwarmCaller(run: SwarmRun, caller: SwarmCaller): boolean {
  if (caller.role !== 'worker')
    return (
      (caller.role === 'coordinator' || caller.role === 'user') &&
      caller.sessionId === run.parentSessionId
    );
  return (
    run.status === 'active' &&
    caller.parentSessionId === run.parentSessionId &&
    caller.swarmId === run.id &&
    isValidWorkerName(caller.memberName) &&
    Boolean(caller.answerId) &&
    run.members.some(
      (member) =>
        member.role === 'worker' &&
        member.status !== 'stopped' &&
        member.name === caller.memberName &&
        member.subagentSessionId === caller.sessionId &&
        member.subagentAnswerId === caller.answerId,
    )
  );
}

export type StopMemberResult = {
  readonly run: SwarmRun;
  readonly stoppedMember: SwarmMember;
};

/**
 * Stops a single named worker permanently.
 * Enforces coordinator protection, strict helper ownership, and anti-cyclic stop invariants.
 */
export function stopSwarmMember(run: SwarmRun, input: StopMemberInput): StopMemberResult {
  if (!isSwarmCaller(run, input.actor))
    throw new SwarmError('CYCLIC_OR_FORBIDDEN_STOP', 'Invalid caller identity.');
  const target = findMemberOrThrow(run, input.target);
  if (target.role === 'coordinator') {
    throw new SwarmError(
      'CYCLIC_OR_FORBIDDEN_STOP',
      'Cannot stop the coordinator individually; stop the entire swarm instead.',
    );
  }

  if (input.actor.role === 'worker') {
    const actor = input.actor.memberName;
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

  if (target.status === 'stopped') return { run, stoppedMember: target };

  const now = input.now ?? Date.now();
  const stoppedMember: SwarmMember = {
    ...target,
    status: 'stopped',
    ...(input.reason ? { statusNote: input.reason } : {}),
    stoppedAt: now,
    stoppedAtSeq: run.nextSeq - 1,
    updatedAt: now,
  };

  return {
    run: {
      ...run,
      members: updateMember(run.members, target.name, () => stoppedMember),
      pendingDecisions: cancelPendingDecisions(run.pendingDecisions, now, target.name),
      updatedAt: now,
    },
    stoppedMember,
  };
}

export function completeSwarmRun(run: SwarmRun, input: CompleteSwarmInput): SwarmRun {
  assertSwarmActive(run);
  const now = input.now ?? Date.now();
  const summary = requireNonEmpty(input.summary, 'Completion summary');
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
    roundCompleted: true,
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
    if (member.status === 'done' || member.status === 'waiting' || member.status === 'stopped') {
      return member;
    }
    if (
      member.status === 'blocked' &&
      !run.pendingDecisions.some(
        (item) => item.memberName === member.name && item.status === 'pending',
      )
    ) {
      return { ...member, status: 'waiting' as const, updatedAt: now };
    }
    return {
      ...member,
      status: 'stopped' as const,
      stoppedAt: now,
      stoppedAtSeq: seq,
      updatedAt: now,
    };
  });

  return {
    ...run,
    status: 'completed',
    summary,
    nextSeq: seq + 1,
    members,
    board: appendBoundedBoard(run.board, finalPost, run.maxBoardHistory),
    artifacts: mergeArtifacts(run.artifacts, artifacts),
    pendingDecisions: cancelPendingDecisions(run.pendingDecisions, now),
    updatedAt: now,
    endedAt: now,
  };
}

export function stopSwarmRun(run: SwarmRun, input: StopSwarmInput = {}): SwarmRun {
  if (run.status !== 'active') return run;
  const now = input.now ?? Date.now();
  const members = run.members.map((member) =>
    member.status === 'done' || member.status === 'stopped'
      ? member
      : {
          ...member,
          status: 'stopped' as const,
          ...(input.reason ? { statusNote: input.reason } : {}),
          stoppedAt: now,
          stoppedAtSeq: run.nextSeq - 1,
          updatedAt: now,
        },
  );

  return {
    ...run,
    status: input.status ?? 'stopped',
    lifecycle: [
      ...(run.lifecycle ?? []).filter((event) => event.seq >= (run.board[0]?.seq ?? 0)),
      {
        kind: input.status ?? 'stopped',
        seq: run.nextSeq - 1,
        timestamp: now,
        reason: input.reason,
      },
    ],
    ...(input.reason ? { summary: input.reason } : {}),
    members,
    pendingDecisions: cancelPendingDecisions(run.pendingDecisions, now),
    updatedAt: now,
    endedAt: now,
  };
}

/** Reconciles an active Swarm left behind after an OS kill or app restart. */
export function reconcileInterruptedSwarm(run: SwarmRun, now = Date.now()): SwarmRun {
  if (run.status !== 'active') return run;
  const stopped = stopSwarmRun(run, {
    reason: 'Interrupted by application restart.',
    status: 'stopped',
    now,
  });
  // Recovery has already checked the child turns. Idle workers have no turn to cancel.
  return {
    ...stopped,
    members: stopped.members.map((member, index) =>
      run.members[index]?.status === 'waiting' && member.role === 'worker'
        ? run.members[index]!
        : member,
    ),
  };
}
