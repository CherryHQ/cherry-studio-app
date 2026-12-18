import {
  COORDINATOR_MEMBER_NAME,
  type SwarmBoardMarker,
  type SwarmBoardMessage,
  type SwarmDecision,
  type SwarmMember,
  type SwarmMemberRole,
  type SwarmMemberStatus,
  type SwarmRun,
  type SwarmRunStatus,
  USER_ACTOR_NAME,
} from './types';

export const DEFAULT_REPLAY_BUCKET_COUNT = 44;

export type SwarmReplayEventKind =
  | 'resumed'
  | 'member_stopped'
  | 'brief'
  | 'handoff'
  | 'message'
  | 'decision_requested'
  | 'decision_resolved'
  | 'completed'
  | 'failed'
  | 'stopped';

export type SwarmReplayEvent = {
  readonly seq: number;
  readonly timestamp: number;
  readonly kind: SwarmReplayEventKind;
  readonly fromMember: string;
  readonly toMembers: readonly string[];
  readonly marker?: SwarmBoardMarker;
  readonly summary: string;
  readonly text: string;
  readonly decisionId?: string;
  readonly artifactPaths?: readonly string[];
};

export type SwarmReplayMilestone = {
  readonly seq: number;
  readonly label: string;
  readonly kind: SwarmReplayEventKind;
};

export type SwarmReplayTimeline = {
  readonly minSeq: number;
  readonly totalSeq: number;
  readonly events: readonly SwarmReplayEvent[];
  readonly densityBuckets: readonly number[];
  readonly milestones: readonly SwarmReplayMilestone[];
};

export type SwarmReplayMemberSnapshot = {
  readonly name: string;
  readonly role: SwarmMemberRole;
  readonly status: SwarmMemberStatus;
  readonly progressRatio: number;
  readonly isSpotlight: boolean;
  readonly isSender: boolean;
  readonly isRecipient: boolean;
  readonly latestText?: string;
};

export type SwarmReplayDelivery = {
  readonly from: string;
  readonly to: readonly string[];
  readonly summary: string;
  readonly seq: number;
};

export type SwarmReplaySnapshot = {
  readonly status: SwarmRunStatus;
  readonly mode: 'live' | 'replay';
  readonly atSeq: number;
  readonly maxSeq: number;
  readonly activeEvent?: SwarmReplayEvent;
  readonly activeDelivery?: SwarmReplayDelivery;
  readonly members: readonly SwarmReplayMemberSnapshot[];
  readonly visibleMessages: readonly SwarmBoardMessage[];
  readonly pendingDecisions: readonly SwarmDecision[];
};

export type SwarmAuditMemberSummary = {
  readonly name: string;
  readonly role: SwarmMemberRole;
  readonly status: SwarmMemberStatus;
  readonly messageCount: number;
  readonly doneCount: number;
  readonly blockedCount: number;
};

export type SwarmAuditDeliverable = {
  readonly seq: number;
  readonly author: string;
  readonly title: string;
  readonly detail: string;
};

export type SwarmAuditReport = {
  readonly goal: string;
  readonly status: SwarmRunStatus;
  readonly totalMessages: number;
  readonly memberSummaries: readonly SwarmAuditMemberSummary[];
  readonly decisions: readonly SwarmDecision[];
  readonly deliverables: readonly SwarmAuditDeliverable[];
};

const EVENT_KIND_ORDER: Readonly<Record<SwarmReplayEventKind, number>> = {
  resumed: -1,
  member_stopped: 4,
  brief: 0,
  message: 1,
  handoff: 2,
  decision_requested: 3,
  decision_resolved: 4,
  completed: 5,
  failed: 6,
  stopped: 7,
};

const MAX_SUMMARY_LENGTH = 96;

function summarizeBoardText(text: string): string {
  const stripped = text
    .replace(/^(?:@[a-z0-9][a-z0-9_-]{0,23}\s+)+/gi, '')
    .replace(/\[(done|blocked)\]/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  const base = stripped || text.replace(/\s+/g, ' ').trim();
  if (base.length <= MAX_SUMMARY_LENGTH) return base;
  return `${base.slice(0, MAX_SUMMARY_LENGTH - 1).trimEnd()}…`;
}

function resolveTotalSeq(run: SwarmRun): number {
  const lastBoardSeq = run.board.at(-1)?.seq ?? 0;
  return Math.max(0, run.nextSeq - 1, lastBoardSeq);
}

function anchorSeqForTimestamp(board: readonly SwarmBoardMessage[], timestamp: number): number {
  let anchored = 0;
  for (const message of board) {
    if (message.createdAt <= timestamp) {
      anchored = message.seq;
    } else {
      break;
    }
  }
  return anchored;
}

function classifyBoardEvent(message: SwarmBoardMessage): SwarmReplayEventKind {
  if (message.roundCompleted) return 'completed';
  if (message.brief) return 'brief';
  if (
    message.markers.includes('done') ||
    message.artifacts.length > 0 ||
    (message.author !== COORDINATOR_MEMBER_NAME &&
      message.author !== USER_ACTOR_NAME &&
      message.mentions.length > 0)
  ) {
    return 'handoff';
  }
  return 'message';
}

function buildDensityBuckets(
  events: readonly SwarmReplayEvent[],
  minSeq: number,
  totalSeq: number,
  bucketCount: number,
): readonly number[] {
  const count = Math.max(1, Math.min(128, Math.floor(bucketCount)));
  const buckets = Array.from({ length: count }, () => 0);
  if (events.length === 0) return buckets;

  const span = Math.max(1, totalSeq - minSeq + 1);
  let maxWeight = 0;

  for (const event of events) {
    const clampedSeq = Math.max(1, Math.min(span, event.seq - minSeq + 1));
    const bucketIndex =
      span === 1 ? count - 1 : Math.min(count - 1, Math.floor(((clampedSeq - 1) / span) * count));
    const weight = event.kind === 'message' ? 1 : 2;
    const nextValue = (buckets[bucketIndex] ?? 0) + weight;
    buckets[bucketIndex] = nextValue;
    if (nextValue > maxWeight) maxWeight = nextValue;
  }

  if (maxWeight === 0) return buckets;
  return buckets.map((value) => Math.round((value / maxWeight) * 1000) / 1000);
}

/**
 * Derives a pure, deterministic replay timeline (events, normalized activity buckets, and
 * milestones) from a `SwarmRun` without any React or platform dependencies.
 */
export function buildSwarmReplayTimeline(
  run: SwarmRun,
  bucketCount = DEFAULT_REPLAY_BUCKET_COUNT,
): SwarmReplayTimeline {
  const totalSeq = resolveTotalSeq(run);
  const memberNames = run.members.map((member) => member.name);
  const minSeq = run.board[0]?.seq ?? totalSeq;
  const events: SwarmReplayEvent[] = [];

  for (const message of run.board) {
    const toMembers = message.isBroadcast
      ? memberNames.filter((name) => name !== message.author)
      : [...message.mentions];
    const kind = classifyBoardEvent(message);
    const marker: SwarmBoardMarker | undefined = message.markers.includes('blocked')
      ? 'blocked'
      : message.markers.includes('done')
        ? 'done'
        : undefined;
    const artifactPaths =
      message.artifacts.length > 0 ? message.artifacts.map((item) => item.label) : undefined;

    events.push({
      seq: message.seq,
      timestamp: message.createdAt,
      kind,
      fromMember: message.author,
      toMembers,
      ...(marker ? { marker } : {}),
      summary: summarizeBoardText(message.text),
      text: message.text,
      ...(artifactPaths ? { artifactPaths } : {}),
    });
  }

  const sortedDecisions = [...run.pendingDecisions].sort(
    (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id),
  );
  for (const decision of sortedDecisions) {
    const requestedSeq = anchorSeqForTimestamp(run.board, decision.createdAt);
    if (requestedSeq >= minSeq)
      events.push({
        seq: requestedSeq,
        timestamp: decision.createdAt,
        kind: 'decision_requested',
        fromMember: decision.memberName,
        toMembers: [USER_ACTOR_NAME],
        summary: decision.title,
        text: decision.summary ?? decision.title,
        decisionId: decision.id,
      });

    if (decision.status !== 'pending') {
      const resolvedAt = decision.resolvedAt ?? decision.createdAt;
      const resolvedSeq = anchorSeqForTimestamp(run.board, resolvedAt);
      if (resolvedSeq >= minSeq)
        events.push({
          seq: resolvedSeq,
          timestamp: resolvedAt,
          kind: 'decision_resolved',
          fromMember: USER_ACTOR_NAME,
          toMembers: [decision.memberName],
          summary: decision.title,
          text: decision.title,
          decisionId: decision.id,
        });
    }
  }

  for (const event of run.lifecycle ?? []) {
    if (event.seq < minSeq || event.seq > totalSeq) continue;
    const text = event.reason || event.kind;
    events.push({
      ...event,
      fromMember: COORDINATOR_MEMBER_NAME,
      toMembers: [],
      summary: summarizeBoardText(text),
      text,
    });
  }
  for (const member of run.members) {
    if (
      member.role !== 'worker' ||
      member.stoppedAtSeq === undefined ||
      member.stoppedAtSeq < minSeq
    )
      continue;
    const text = member.statusNote || `@${member.name}`;
    events.push({
      kind: 'member_stopped',
      seq: member.stoppedAtSeq,
      timestamp: member.stoppedAt ?? member.updatedAt,
      fromMember: member.name,
      toMembers: [],
      summary: summarizeBoardText(text),
      text,
    });
  }

  events.sort(
    (a, b) =>
      a.seq - b.seq ||
      a.timestamp - b.timestamp ||
      EVENT_KIND_ORDER[a.kind] - EVENT_KIND_ORDER[b.kind],
  );

  const milestones: SwarmReplayMilestone[] = [];
  const seenMilestones = new Set<string>();
  for (const event of events) {
    if (event.kind === 'message') continue;
    const key = `${event.seq}:${event.kind}:${event.decisionId ?? ''}`;
    if (seenMilestones.has(key)) continue;
    seenMilestones.add(key);
    milestones.push({
      seq: event.seq,
      label: event.summary,
      kind: event.kind,
    });
  }

  return {
    minSeq,
    totalSeq,
    events,
    densityBuckets: buildDensityBuckets(events, minSeq, totalSeq, bucketCount),
    milestones,
  };
}

function estimateMemberProgress(
  member: SwarmMember,
  status: SwarmMemberStatus,
  authoredCount: number,
  settledWorkerRatio: number,
): number {
  if (status === 'done') return 1;
  if (status === 'stopped') return authoredCount > 0 ? 1 : 0;
  if (member.role === 'coordinator') {
    if (status === 'working') {
      return Math.max(0.15, Math.min(0.95, Math.round(settledWorkerRatio * 100) / 100 || 0.2));
    }
    return settledWorkerRatio;
  }
  if (status === 'working') return Math.min(0.85, 0.25 + authoredCount * 0.2);
  if (status === 'blocked') return Math.min(0.75, 0.35 + authoredCount * 0.15);
  return authoredCount > 0 ? 0.5 : 0;
}

function selectSpotlightMemberName(
  members: readonly Omit<SwarmReplayMemberSnapshot, 'isSpotlight'>[],
  mode: 'live' | 'replay',
  activeDelivery?: SwarmReplayDelivery,
  pendingDecisions: readonly SwarmDecision[] = [],
): string | undefined {
  const byName = new Map(members.map((member) => [member.name, member]));
  const isActive = (member?: Omit<SwarmReplayMemberSnapshot, 'isSpotlight'>) =>
    Boolean(member && (member.status === 'working' || member.status === 'blocked'));

  if (mode === 'replay' && activeDelivery) {
    const sender = byName.get(activeDelivery.from);
    if (sender) return sender.name;
    const recipient = activeDelivery.to.map((name) => byName.get(name)).find(Boolean);
    if (recipient) return recipient.name;
  }

  // Live mode: Rest = Silent when every member is settled.
  const waitingDecision = pendingDecisions[0];
  if (waitingDecision && isActive(byName.get(waitingDecision.memberName))) {
    return waitingDecision.memberName;
  }
  if (activeDelivery && isActive(byName.get(activeDelivery.from))) {
    return activeDelivery.from;
  }
  const activeWorker = members.find(
    (member) =>
      member.role === 'worker' && (member.status === 'working' || member.status === 'blocked'),
  );
  if (activeWorker) return activeWorker.name;
  const activeCoordinator = members.find(
    (member) => member.role === 'coordinator' && isActive(member),
  );
  return activeCoordinator?.name;
}

/**
 * Reconstructs a deterministic point-in-time Stage snapshot for `atSeq` (or live head when
 * `atSeq === null` or `atSeq >= maxSeq`). Guarantees at most one `isSpotlight` member.
 */
export function reconstructSwarmSnapshotAt(
  run: SwarmRun,
  atSeq: number | null,
  timeline = buildSwarmReplayTimeline(run),
): SwarmReplaySnapshot {
  const maxSeq = timeline.totalSeq;
  const isLive = atSeq === null || maxSeq === 0 || atSeq >= maxSeq;
  const clampedSeq = isLive
    ? maxSeq
    : Math.max(timeline.minSeq, Math.min(maxSeq, Math.floor(atSeq)));
  const mode: 'live' | 'replay' = isLive ? 'live' : 'replay';

  const visibleMessages = isLive ? run.board : run.board.filter((msg) => msg.seq <= clampedSeq);
  const visibleEvents = isLive
    ? timeline.events
    : timeline.events.filter((event) => event.seq <= clampedSeq);
  const activeEvent = visibleEvents.at(-1);

  const activeDelivery: SwarmReplayDelivery | undefined =
    activeEvent && activeEvent.toMembers.length > 0
      ? {
          from: activeEvent.fromMember,
          to: activeEvent.toMembers,
          summary: activeEvent.summary,
          seq: activeEvent.seq,
        }
      : undefined;

  const cutoffTimestamp =
    visibleEvents.at(-1)?.timestamp ?? visibleMessages.at(-1)?.createdAt ?? run.createdAt;
  const pendingDecisions = isLive
    ? [...run.pendingDecisions]
        .filter((decision) => decision.status === 'pending')
        .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
    : [...run.pendingDecisions]
        .filter(
          (decision) =>
            decision.createdAt <= cutoffTimestamp &&
            (decision.resolvedAt === undefined || decision.resolvedAt > cutoffTimestamp),
        )
        .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));

  const decisionBlockedMembers = new Set(pendingDecisions.map((decision) => decision.memberName));

  // Replay per-member status & latest text up to `clampedSeq`.
  let status: SwarmRunStatus = isLive ? run.status : 'active';
  const replayedStatus = new Map<string, SwarmMemberStatus>();
  const latestTextByMember = new Map<string, string>();
  const authoredCountByMember = new Map<string, number>();

  for (const member of run.members) {
    replayedStatus.set(member.name, member.role === 'coordinator' ? 'working' : 'waiting');
  }

  for (const message of visibleMessages) {
    latestTextByMember.set(message.author, summarizeBoardText(message.text));
    authoredCountByMember.set(message.author, (authoredCountByMember.get(message.author) ?? 0) + 1);

    if (!isLive) {
      if (message.markers.includes('blocked')) {
        replayedStatus.set(message.author, 'blocked');
      } else if (message.markers.includes('done') && message.author !== COORDINATOR_MEMBER_NAME) {
        replayedStatus.set(message.author, 'done');
      }
      if (message.roundCompleted) {
        for (const [name, status] of replayedStatus) {
          if (status === 'blocked') replayedStatus.set(name, 'waiting');
        }
      }
      for (const mentioned of message.wakeTargets ?? []) {
        if (replayedStatus.has(mentioned) && !decisionBlockedMembers.has(mentioned)) {
          replayedStatus.set(mentioned, 'working');
        }
      }
    }
  }

  if (!isLive) {
    for (const event of visibleEvents) {
      if (event.kind === 'resumed') {
        status = 'active';
        replayedStatus.set(COORDINATOR_MEMBER_NAME, 'working');
      } else if (event.kind === 'completed') {
        status = 'completed';
        replayedStatus.set(COORDINATOR_MEMBER_NAME, 'done');
      } else if (event.kind === 'stopped' || event.kind === 'failed') {
        status = event.kind;
        replayedStatus.set(COORDINATOR_MEMBER_NAME, 'stopped');
      } else if (event.fromMember === COORDINATOR_MEMBER_NAME && event.marker === 'blocked') {
        replayedStatus.set(COORDINATOR_MEMBER_NAME, 'blocked');
      }
    }
    for (const member of run.members) {
      if (
        member.role === 'worker' &&
        member.stoppedAtSeq !== undefined &&
        member.stoppedAtSeq <= clampedSeq
      )
        replayedStatus.set(member.name, 'stopped');
    }
    for (const memberName of decisionBlockedMembers) {
      if (replayedStatus.has(memberName)) {
        replayedStatus.set(memberName, 'blocked');
      }
    }
  }

  const orderedMembers = [...run.members].sort((a, b) => {
    if (a.role !== b.role) return a.role === 'coordinator' ? -1 : 1;
    return a.createdAt - b.createdAt || a.name.localeCompare(b.name);
  });

  const workers = orderedMembers.filter((member) => member.role === 'worker');
  const settledWorkers = workers.filter((worker) => {
    const status = isLive ? worker.status : (replayedStatus.get(worker.name) ?? 'waiting');
    return status === 'done' || status === 'stopped';
  }).length;
  const settledWorkerRatio = workers.length === 0 ? 0 : settledWorkers / workers.length;

  const baseMembers = orderedMembers.map((member) => {
    const status = isLive ? member.status : (replayedStatus.get(member.name) ?? 'waiting');
    const authoredCount = authoredCountByMember.get(member.name) ?? 0;
    const latestText = latestTextByMember.get(member.name);
    return {
      name: member.name,
      role: member.role,
      status,
      progressRatio: estimateMemberProgress(member, status, authoredCount, settledWorkerRatio),
      isSender: Boolean(activeDelivery && activeDelivery.from === member.name),
      isRecipient: Boolean(activeDelivery && activeDelivery.to.includes(member.name)),
      ...(latestText ? { latestText } : {}),
    };
  });

  const spotlightName = selectSpotlightMemberName(
    baseMembers,
    mode,
    activeDelivery,
    pendingDecisions,
  );

  return {
    mode,
    status,
    atSeq: clampedSeq,
    maxSeq,
    ...(activeEvent ? { activeEvent } : {}),
    ...(activeDelivery ? { activeDelivery } : {}),
    members: baseMembers.map((member) => ({
      ...member,
      isSpotlight: member.name === spotlightName,
    })),
    visibleMessages,
    pendingDecisions,
  };
}

/**
 * Produces a structured, UI-agnostic audit ledger covering member contributions,
 * full decision history, and deliverables from board artifacts and `[done]` posts.
 */
export function selectSwarmAuditReport(run: SwarmRun): SwarmAuditReport {
  const counts = new Map<string, { messages: number; done: number; blocked: number }>();
  for (const message of run.board) {
    const current = counts.get(message.author) ?? { messages: 0, done: 0, blocked: 0 };
    current.messages += 1;
    if (message.markers.includes('done')) current.done += 1;
    if (message.markers.includes('blocked')) current.blocked += 1;
    counts.set(message.author, current);
  }

  const orderedMembers = [...run.members].sort((a, b) => {
    if (a.role !== b.role) return a.role === 'coordinator' ? -1 : 1;
    return a.createdAt - b.createdAt || a.name.localeCompare(b.name);
  });

  const memberSummaries: SwarmAuditMemberSummary[] = orderedMembers.map((member) => {
    const entry = counts.get(member.name);
    return {
      name: member.name,
      role: member.role,
      status: member.status,
      messageCount: entry?.messages ?? 0,
      doneCount: entry?.done ?? 0,
      blockedCount: entry?.blocked ?? 0,
    };
  });

  const decisions = [...run.pendingDecisions].sort(
    (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id),
  );

  const deliverables: SwarmAuditDeliverable[] = [];
  const seenDeliverables = new Set<string>();

  for (const message of run.board) {
    for (const artifact of message.artifacts) {
      const key = `artifact:${artifact.id}`;
      if (seenDeliverables.has(key)) continue;
      seenDeliverables.add(key);
      deliverables.push({
        seq: message.seq,
        author: artifact.producedBy || message.author,
        title: artifact.label,
        detail: artifact.summary?.trim() || summarizeBoardText(message.text),
      });
    }
    if (message.markers.includes('done') && message.artifacts.length === 0) {
      const summary = summarizeBoardText(message.text);
      const key = `done:${message.seq}`;
      if (!seenDeliverables.has(key)) {
        seenDeliverables.add(key);
        deliverables.push({
          seq: message.seq,
          author: message.author,
          title: `@${message.author}`,
          detail: summary,
        });
      }
    }
  }

  const latestSeq = resolveTotalSeq(run);
  for (const artifact of run.artifacts) {
    const key = `artifact:${artifact.id}`;
    if (seenDeliverables.has(key)) continue;
    seenDeliverables.add(key);
    deliverables.push({
      seq: latestSeq,
      author: artifact.producedBy,
      title: artifact.label,
      detail: artifact.summary?.trim() || artifact.label,
    });
  }

  return {
    goal: run.goal,
    status: run.status,
    totalMessages: Math.max(0, run.nextSeq - 1),
    memberSummaries,
    decisions,
    deliverables,
  };
}
