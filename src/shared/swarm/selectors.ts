import { type MentionSegment, splitMentionSegments } from './mentions';
import type {
  SwarmArtifactRef,
  SwarmBoardMarker,
  SwarmBoardMessage,
  SwarmMember,
  SwarmMemberStatus,
  SwarmPendingDecision,
  SwarmRun,
  SwarmRunStatus,
} from './types';

export type SwarmCapsuleProjection = {
  readonly swarmId: string;
  readonly title: string;
  readonly status: SwarmRunStatus;
  readonly totalWorkers: number;
  readonly workingCount: number;
  readonly waitingCount: number;
  readonly blockedCount: number;
  readonly doneCount: number;
  readonly stoppedCount: number;
  readonly progressRatio: number;
  readonly pendingDecisions: readonly SwarmPendingDecision[];
  readonly pendingDecisionCount: number;
  readonly leadingDecision?: SwarmPendingDecision;
  readonly rosterNames: readonly string[];
  readonly latestSeq: number;
  readonly latestMessage?: SwarmBoardMessage;
};

export type SwarmOverviewProjection = {
  readonly swarmId: string;
  readonly title: string;
  readonly goal: string;
  readonly status: SwarmRunStatus;
  readonly summary?: string;
  readonly progressRatio: number;
  readonly completedWorkers: number;
  readonly activeWorkers: number;
  readonly blockedWorkers: number;
  readonly totalWorkers: number;
  readonly totalMessages: number;
  readonly pendingDecisions: readonly SwarmPendingDecision[];
  readonly artifacts: readonly SwarmArtifactRef[];
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly endedAt?: number;
};

export type SwarmRosterRowProjection = {
  readonly member: SwarmMember;
  readonly unreadCount: number;
  readonly pendingDecisionCount: number;
  readonly canStop: boolean;
};

export type SwarmBoardItemProjection = {
  readonly message: SwarmBoardMessage;
  readonly segments: readonly MentionSegment[];
  readonly hasDoneMarker: boolean;
  readonly hasBlockedMarker: boolean;
};

export type SwarmBoardFilter = {
  readonly author?: string;
  readonly mention?: string;
  readonly marker?: SwarmBoardMarker;
};

const STATUS_SORT_WEIGHT: Readonly<Record<SwarmMemberStatus, number>> = {
  blocked: 0,
  working: 1,
  waiting: 2,
  done: 3,
  stopped: 4,
};

export function selectPendingDecisionQueue(run: SwarmRun): readonly SwarmPendingDecision[] {
  return [...run.pendingDecisions]
    .filter((decision) => decision.status === 'pending')
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

export function selectSwarmCapsule(run: SwarmRun): SwarmCapsuleProjection {
  const workers = run.members.filter((member) => member.role === 'worker');
  let workingCount = 0;
  let waitingCount = 0;
  let blockedCount = 0;
  let doneCount = 0;
  let stoppedCount = 0;

  for (const worker of workers) {
    if (worker.status === 'working') workingCount += 1;
    else if (worker.status === 'waiting') waitingCount += 1;
    else if (worker.status === 'blocked') blockedCount += 1;
    else if (worker.status === 'done') doneCount += 1;
    else stoppedCount += 1;
  }

  const totalWorkers = workers.length;
  const settledWorkers = doneCount + stoppedCount;
  const progressRatio =
    run.status === 'completed'
      ? 1
      : totalWorkers === 0
        ? 0
        : Math.min(1, settledWorkers / totalWorkers);

  const pendingDecisions = selectPendingDecisionQueue(run);
  const latestMessage = run.board.at(-1);

  return {
    swarmId: run.id,
    title: run.title,
    status: run.status,
    totalWorkers,
    workingCount,
    waitingCount,
    blockedCount,
    doneCount,
    stoppedCount,
    progressRatio,
    pendingDecisions,
    pendingDecisionCount: pendingDecisions.length,
    ...(pendingDecisions[0] ? { leadingDecision: pendingDecisions[0] } : {}),
    rosterNames: run.members.map((member) => member.name),
    latestSeq: Math.max(0, run.nextSeq - 1),
    ...(latestMessage ? { latestMessage } : {}),
  };
}

export function selectSwarmOverview(run: SwarmRun): SwarmOverviewProjection {
  const capsule = selectSwarmCapsule(run);
  return {
    swarmId: run.id,
    title: run.title,
    goal: run.goal,
    status: run.status,
    ...(run.summary ? { summary: run.summary } : {}),
    progressRatio: capsule.progressRatio,
    completedWorkers: capsule.doneCount,
    activeWorkers: capsule.workingCount + capsule.waitingCount,
    blockedWorkers: capsule.blockedCount,
    totalWorkers: capsule.totalWorkers,
    totalMessages: Math.max(0, run.nextSeq - 1),
    pendingDecisions: capsule.pendingDecisions,
    artifacts: run.artifacts,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
    ...(run.endedAt ? { endedAt: run.endedAt } : {}),
  };
}

export function selectSwarmRoster(run: SwarmRun): readonly SwarmRosterRowProjection[] {
  const latestSeq = Math.max(0, run.nextSeq - 1);
  const pendingByMember = new Map<string, number>();
  for (const decision of run.pendingDecisions) {
    if (decision.status !== 'pending') continue;
    pendingByMember.set(decision.memberName, (pendingByMember.get(decision.memberName) ?? 0) + 1);
  }

  const ordered = [...run.members].sort((a, b) => {
    if (a.role !== b.role) return a.role === 'coordinator' ? -1 : 1;
    const statusDelta = STATUS_SORT_WEIGHT[a.status] - STATUS_SORT_WEIGHT[b.status];
    if (statusDelta !== 0) return statusDelta;
    return a.createdAt - b.createdAt || a.name.localeCompare(b.name);
  });

  return ordered.map((member) => ({
    member,
    unreadCount: Math.max(0, latestSeq - member.lastReadSeq),
    pendingDecisionCount: pendingByMember.get(member.name) ?? 0,
    canStop:
      run.status === 'active' &&
      member.role === 'worker' &&
      member.status !== 'stopped' &&
      member.status !== 'done',
  }));
}

export function selectSwarmBoard(
  run: SwarmRun,
  filter?: SwarmBoardFilter,
): readonly SwarmBoardItemProjection[] {
  return run.board
    .filter((message) => {
      if (filter?.author && message.author !== filter.author) return false;
      if (filter?.mention && !message.isBroadcast && !message.mentions.includes(filter.mention)) {
        return false;
      }
      if (filter?.marker && !message.markers.includes(filter.marker)) return false;
      return true;
    })
    .map((message) => ({
      message,
      segments: splitMentionSegments(message.text),
      hasDoneMarker: message.markers.includes('done'),
      hasBlockedMarker: message.markers.includes('blocked'),
    }));
}
