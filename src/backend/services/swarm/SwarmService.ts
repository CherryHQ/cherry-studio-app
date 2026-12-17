import { v7 as uuidv7 } from 'uuid';

import type {
  SwarmModule,
  SwarmPostUserMessageInput,
  SwarmResolveDecisionInput,
} from '@/shared/contracts/swarm';
import { loggerService } from '@/shared/core/logger/LoggerService';
import {
  bindWorkerSession,
  COORDINATOR_MEMBER_NAME,
  completeSwarmRun,
  createSwarmRun,
  postSwarmMessage,
  readSwarmBoard,
  reconcileInterruptedSwarm,
  registerSwarmDecision,
  resolveSwarmDecision,
  resumeSwarmRun,
  selectSwarmOverview,
  selectSwarmRoster,
  spawnSwarmWorkers,
  stopSwarmMember,
  stopSwarmRun,
  type SwarmArtifactRef,
  type SwarmBoardMessage,
  type SwarmContextMode,
  SwarmError,
  type SwarmMember,
  type SwarmRun,
  type SwarmTemplateId,
  transitionMemberStatus,
  USER_ACTOR_NAME,
} from '@/shared/swarm';

import type { SwarmStore, SwarmWorkerContextMatch } from './SwarmStore';
import type {
  SwarmWorkerArtifactFile,
  SwarmWorkerDispatchResult,
  SwarmWorkerExecutor,
} from './SwarmWorkerExecutor';

const logger = loggerService.withContext('SwarmService');

export type CreateSwarmParams = {
  readonly parentSessionId: string;
  readonly originMessageId?: string;
  readonly title: string;
  readonly goal: string;
  readonly templateId?: SwarmTemplateId;
  readonly coordinatorModelId?: string;
  readonly maxBoardHistory?: number;
};

export type SpawnSwarmWorkersParams = {
  readonly swarmId: string;
  readonly name: string;
  readonly brief: string;
  readonly ownerName?: string;
  readonly n?: number;
  readonly tasks?: readonly string[];
  readonly contextMode?: SwarmContextMode;
  readonly modelId?: string;
  readonly originMessageId?: string;
  readonly workspaceFolderId?: string | null;
  readonly signal?: AbortSignal;
};

export type SpawnWorkerReceipt = {
  readonly name: string;
  readonly status: SwarmMember['status'];
  readonly sessionId?: string;
  readonly report?: string;
  readonly error?: string;
  readonly files: readonly SwarmWorkerArtifactFile[];
};

export type SpawnSwarmWorkersOutcome = {
  readonly run: SwarmRun;
  readonly spawned: readonly SpawnWorkerReceipt[];
  readonly files: readonly SwarmWorkerArtifactFile[];
};

export type PostSwarmMessageParams = {
  readonly swarmId: string;
  readonly author: string;
  readonly text: string;
  readonly artifacts?: readonly SwarmArtifactRef[];
  readonly readSince?: number;
  readonly originMessageId?: string;
  readonly workspaceFolderId?: string | null;
  readonly signal?: AbortSignal;
};

export type PostSwarmMessageOutcome = {
  readonly run: SwarmRun;
  readonly message: SwarmBoardMessage;
  readonly wakeTargets: readonly string[];
  readonly recentMessages: readonly SwarmBoardMessage[];
  readonly wokenReceipts: readonly SpawnWorkerReceipt[];
  readonly files: readonly SwarmWorkerArtifactFile[];
};

export type SwarmStatusQuery = {
  readonly swarmId: string;
  readonly since?: number;
  readonly seqs?: readonly number[];
  readonly limit?: number;
};

export type SwarmStatusOutcome = {
  readonly run: SwarmRun;
  readonly overview: ReturnType<typeof selectSwarmOverview>;
  readonly roster: ReturnType<typeof selectSwarmRoster>;
  readonly messages: readonly SwarmBoardMessage[];
};

type WorkerSessionRef = { readonly sessionId: string; readonly answerId?: string };

function buildWorkerBootstrapPrompt(run: SwarmRun, member: SwarmMember): string {
  const peers = run.members
    .filter((item) => item.name !== member.name)
    .map((item) => `@${item.name} (${item.role}, ${item.status})`)
    .join(', ');

  return [
    `You are @${member.name}, a named worker in Agent Swarm "${run.title}" (swarmId: ${run.id}).`,
    `Swarm Goal: ${run.goal}`,
    `Assigned By: @${member.ownerName}`,
    peers ? `Current Roster: ${peers}` : '',
    '',
    'Your Assignment:',
    member.brief,
    '',
    'Swarm Board Protocol:',
    `- Use \`swarm_status\` to check board updates for swarmId "${run.id}" when needed (never poll in a loop).`,
    `- Use \`swarm_post\` to report concrete findings to @${member.ownerName}. End your final report post with \`[done]\` or \`[blocked]\` if waiting on a missing prerequisite.`,
    '- Keep outputs concise, factual, and self-contained so the Coordinator can synthesize cleanly.',
  ]
    .filter(Boolean)
    .join('\n');
}

function buildWorkerFollowUpPrompt(
  run: SwarmRun,
  member: SwarmMember,
  message: SwarmBoardMessage,
): string {
  return [
    `New Swarm board message #${message.seq} from @${message.author} addressing @${member.name} (swarmId: ${run.id}):`,
    message.text,
    '',
    'Respond on the shared board with `swarm_post` (include `[done]` when your slice is complete) or report your answer directly.',
  ].join('\n');
}

function toArtifactRefs(
  memberName: string,
  files: readonly SwarmWorkerArtifactFile[],
  now: number,
): SwarmArtifactRef[] {
  return files.map((file) => ({
    id: `artifact:${file.fileEntryId}`,
    fileEntryId: file.fileEntryId,
    label: file.filename ?? file.fileEntryId,
    mediaType: file.mediaType,
    producedBy: memberName,
    createdAt: now,
  }));
}

function resolveParentOrigin(
  actor: string,
  callerOrigin?: string,
  runOrigin?: string,
): string | undefined {
  return actor === COORDINATOR_MEMBER_NAME ? (callerOrigin ?? runOrigin) : runOrigin;
}

function collectActiveWorkerSessions(run: SwarmRun): WorkerSessionRef[] {
  return run.members
    .filter(
      (member) =>
        member.role === 'worker' &&
        member.subagentSessionId &&
        member.status !== 'done' &&
        member.status !== 'stopped',
    )
    .map((worker) => ({
      sessionId: worker.subagentSessionId!,
      answerId: worker.subagentAnswerId,
    }));
}

function findLatestWorkerMarker(
  board: readonly SwarmBoardMessage[],
  memberName: string,
  minSeq: number,
): SwarmBoardMessage | undefined {
  for (let index = board.length - 1; index >= 0; index -= 1) {
    const entry = board[index];
    if (
      entry &&
      entry.author === memberName &&
      entry.seq >= minSeq &&
      (entry.markers.includes('done') || entry.markers.includes('blocked'))
    ) {
      return entry;
    }
  }
  return undefined;
}

export class SwarmService implements SwarmModule {
  private readonly locks = new Map<string, Promise<void>>();
  private readonly listeners = new Map<string, Set<() => void>>();
  private readonly workerSubscriptions = new Map<string, () => void>();
  private readonly activeRuns = new Set<{
    readonly swarmId: string;
    readonly memberName: string;
    readonly controller: AbortController;
  }>();
  private executor: SwarmWorkerExecutor | undefined;

  constructor(private readonly store: SwarmStore) {}

  configureExecutor(executor: SwarmWorkerExecutor | undefined): void {
    this.executor = executor;
  }

  subscribe = (parentSessionId: string, listener: () => void): (() => void) => {
    const group = this.listeners.get(parentSessionId) ?? new Set<() => void>();
    group.add(listener);
    this.listeners.set(parentSessionId, group);
    return () => {
      group.delete(listener);
      if (group.size === 0) this.listeners.delete(parentSessionId);
    };
  };

  private notify(parentSessionId: string): void {
    const group = this.listeners.get(parentSessionId);
    if (!group) return;
    for (const listener of [...group]) {
      try {
        listener();
      } catch (error) {
        logger.warn('Swarm listener failed', error as Error);
      }
    }
  }

  private async commitRun(
    run: SwarmRun,
    newMessages: readonly SwarmBoardMessage[] = [],
  ): Promise<SwarmRun> {
    await this.store.saveRun(run, newMessages);
    this.notify(run.parentSessionId);
    return run;
  }

  private async withSwarmLock<T>(swarmId: string, operation: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(swarmId) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => gate);
    this.locks.set(swarmId, tail);

    await previous;
    try {
      return await operation();
    } finally {
      release();
      if (this.locks.get(swarmId) === tail) this.locks.delete(swarmId);
    }
  }

  private async requireRun(swarmId: string): Promise<SwarmRun> {
    const run = await this.store.get(swarmId);
    if (!run) throw new SwarmError('SWARM_NOT_ACTIVE', `Swarm "${swarmId}" does not exist.`);
    return run;
  }

  async listBySession(parentSessionId: string): Promise<SwarmRun[]> {
    return this.store.listBySession(parentSessionId);
  }

  async getBySession(parentSessionId: string): Promise<SwarmRun | null> {
    const runs = await this.store.listBySession(parentSessionId);
    return runs[0] ?? null;
  }

  async get(swarmId: string): Promise<SwarmRun | null> {
    return this.store.get(swarmId);
  }

  async resolveWorkerContext(workerSessionId: string): Promise<SwarmWorkerContextMatch | null> {
    return this.store.findWorkerContext(workerSessionId);
  }

  /**
   * Enforces Antigravity's 1-Conversation = 1-Persistent-Swarm invariant:
   * if `parentSessionId` already has a Swarm, resumes and returns it instead of creating a duplicate.
   */
  async createSwarm(params: CreateSwarmParams): Promise<SwarmRun> {
    return this.withSwarmLock(`session:${params.parentSessionId}`, async () => {
      const existing = await this.getBySession(params.parentSessionId);
      if (existing) {
        return this.withSwarmLock(existing.id, async () => {
          const current = (await this.store.get(existing.id)) ?? existing;
          const resumed = resumeSwarmRun(current, {
            title: params.title,
            goal: params.goal,
            templateId: params.templateId,
            originMessageId: params.originMessageId,
          });
          return this.commitRun(resumed);
        });
      }
      const swarmId = uuidv7();
      return this.withSwarmLock(swarmId, () =>
        this.commitRun(createSwarmRun({ id: swarmId, ...params })),
      );
    });
  }

  async spawnWorkers(params: SpawnSwarmWorkersParams): Promise<SpawnSwarmWorkersOutcome> {
    const { run, spawned } = await this.withSwarmLock(params.swarmId, async () => {
      const result = spawnSwarmWorkers(await this.requireRun(params.swarmId), {
        name: params.name,
        brief: params.brief,
        ownerName: params.ownerName,
        n: params.n,
        tasks: params.tasks,
        contextMode: params.contextMode,
        modelId: params.modelId,
      });
      await this.commitRun(result.run, result.boardMessages);
      return result;
    });

    if (!this.executor) {
      return {
        run,
        spawned: spawned.map((member) => ({ name: member.name, status: member.status, files: [] })),
        files: [],
      };
    }

    const originMessageId = resolveParentOrigin(
      params.ownerName?.trim() || COORDINATOR_MEMBER_NAME,
      params.originMessageId,
      run.originMessageId,
    );
    const receipts = await Promise.all(
      spawned.map((member) =>
        this.executeWorkerRun({
          swarmId: run.id,
          parentSessionId: run.parentSessionId,
          originMessageId,
          workspaceFolderId: params.workspaceFolderId,
          member,
          prompt: buildWorkerBootstrapPrompt(run, member),
          signal: params.signal,
        }),
      ),
    );

    return {
      run: (await this.store.get(run.id)) ?? run,
      spawned: receipts,
      files: receipts.flatMap((item) => item.files),
    };
  }

  async postBoardMessage(params: PostSwarmMessageParams): Promise<PostSwarmMessageOutcome> {
    const result = await this.withSwarmLock(params.swarmId, async () => {
      const posted = postSwarmMessage(await this.requireRun(params.swarmId), {
        author: params.author,
        text: params.text,
        artifacts: params.artifacts,
      });
      await this.commitRun(posted.run, [posted.message]);
      return posted;
    });

    let wokenReceipts: SpawnWorkerReceipt[] = [];
    if (this.executor && result.wakeTargets.length > 0) {
      const targets = result.wakeTargets
        .map((name) => result.run.members.find((member) => member.name === name))
        .filter((member): member is SwarmMember => Boolean(member && member.role === 'worker'));
      const originMessageId = resolveParentOrigin(
        params.author,
        params.originMessageId,
        result.run.originMessageId,
      );
      wokenReceipts = await Promise.all(
        targets.map((member) =>
          this.executeWorkerRun({
            swarmId: result.run.id,
            parentSessionId: result.run.parentSessionId,
            originMessageId,
            workspaceFolderId: params.workspaceFolderId,
            member,
            prompt: buildWorkerFollowUpPrompt(result.run, member, result.message),
            existingSessionId: member.subagentSessionId,
            signal: params.signal,
          }),
        ),
      );
    }

    const latest = (await this.store.get(result.run.id)) ?? result.run;
    return {
      run: latest,
      message: result.message,
      wakeTargets: result.wakeTargets,
      recentMessages:
        params.readSince !== undefined ? readSwarmBoard(latest, { since: params.readSince }) : [],
      wokenReceipts,
      files: wokenReceipts.flatMap((item) => item.files),
    };
  }

  async postUserMessage(input: SwarmPostUserMessageInput): Promise<SwarmRun | null> {
    if (!(await this.store.get(input.swarmId))) return null;
    return (
      await this.postBoardMessage({
        swarmId: input.swarmId,
        author: USER_ACTOR_NAME,
        text: input.text,
      })
    ).run;
  }

  async getStatus(query: SwarmStatusQuery): Promise<SwarmStatusOutcome> {
    const run = await this.requireRun(query.swarmId);
    return {
      run,
      overview: selectSwarmOverview(run),
      roster: selectSwarmRoster(run),
      messages: readSwarmBoard(run, {
        since: query.since,
        seqs: query.seqs,
        limit: query.limit,
      }),
    };
  }

  private async teardownRun(
    swarmId: string,
    transition: (current: SwarmRun) => {
      readonly run: SwarmRun;
      readonly newMessages?: readonly SwarmBoardMessage[];
    },
  ): Promise<SwarmRun> {
    const { run, sessionsToStop } = await this.withSwarmLock(swarmId, async () => {
      const current = await this.requireRun(swarmId);
      const sessionsToStop = collectActiveWorkerSessions(current);
      const next = transition(current);
      await this.commitRun(next.run, next.newMessages);
      return { run: next.run, sessionsToStop };
    });

    this.abortRuns(run.id);
    await this.stopWorkerSessions(run.parentSessionId, sessionsToStop);
    return run;
  }

  async completeSwarm(params: {
    readonly swarmId: string;
    readonly summary: string;
    readonly artifacts?: readonly SwarmArtifactRef[];
  }): Promise<SwarmRun> {
    return this.teardownRun(params.swarmId, (current) => {
      const completed = completeSwarmRun(current, {
        summary: params.summary,
        artifacts: params.artifacts,
      });
      const finalMessage = completed.board.at(-1);
      return { run: completed, newMessages: finalMessage ? [finalMessage] : [] };
    });
  }

  async stopMember(
    swarmId: string,
    memberName: string,
    reason?: string,
    actor: string = USER_ACTOR_NAME,
  ): Promise<SwarmRun | null> {
    if (!(await this.store.get(swarmId))) return null;

    const { run, stoppedMember } = await this.withSwarmLock(swarmId, async () => {
      const stopped = stopSwarmMember(await this.requireRun(swarmId), {
        actor,
        target: memberName,
        reason,
      });
      await this.commitRun(stopped.run);
      return stopped;
    });

    this.abortRuns(run.id, memberName, `Swarm worker @${memberName} stopped.`);
    if (stoppedMember.subagentSessionId) {
      this.unsubscribeWorkerStatus(stoppedMember.subagentSessionId);
      await this.stopWorkerSessions(run.parentSessionId, [
        { sessionId: stoppedMember.subagentSessionId, answerId: stoppedMember.subagentAnswerId },
      ]);
    }
    return run;
  }

  async stopSwarm(
    swarmId: string,
    reason?: string,
    actor: string = USER_ACTOR_NAME,
  ): Promise<SwarmRun | null> {
    if (!(await this.store.get(swarmId))) return null;
    return this.teardownRun(swarmId, (current) => ({
      run: stopSwarmRun(current, { actor, reason, status: 'stopped' }),
    }));
  }

  async resolveDecision(input: SwarmResolveDecisionInput): Promise<SwarmRun | null> {
    if (!(await this.store.get(input.swarmId))) return null;
    return this.withSwarmLock(input.swarmId, async () =>
      this.commitRun(
        resolveSwarmDecision(await this.requireRun(input.swarmId), {
          decisionId: input.decisionId,
          status: input.status,
        }),
      ),
    );
  }

  async reconcileInterrupted(): Promise<void> {
    for (const active of await this.store.listActive()) {
      await this.withSwarmLock(active.id, async () => {
        const current = await this.store.get(active.id);
        if (!current || current.status !== 'active') return;
        await this.commitRun(reconcileInterruptedSwarm(current));
      });
    }
  }

  async stopSwarmsForSession(parentSessionId: string, reason?: string): Promise<void> {
    const active = (await this.store.listBySession(parentSessionId)).filter(
      (run) => run.status === 'active',
    );
    await Promise.all(
      active.map((run) =>
        this.stopSwarm(run.id, reason, COORDINATOR_MEMBER_NAME).catch(() => null),
      ),
    );
  }

  async deleteSwarmsForSession(parentSessionId: string): Promise<void> {
    await this.stopSwarmsForSession(parentSessionId, 'Parent conversation deleted.');
    await this.store.deleteBySession?.(parentSessionId);
    this.notify(parentSessionId);
  }

  async dispose(): Promise<void> {
    for (const entry of [...this.activeRuns]) entry.controller.abort(new Error('Swarm disposed.'));
    this.activeRuns.clear();
    for (const unsubscribe of [...this.workerSubscriptions.values()]) unsubscribe();
    this.workerSubscriptions.clear();
    this.listeners.clear();
    this.executor = undefined;
  }

  private registerRun(
    swarmId: string,
    memberName: string,
    controller: AbortController,
  ): () => void {
    const entry = { swarmId, memberName, controller };
    this.activeRuns.add(entry);
    return () => {
      this.activeRuns.delete(entry);
    };
  }

  private abortRuns(swarmId: string, memberName?: string, reason = 'Swarm stopped.'): void {
    for (const entry of [...this.activeRuns]) {
      if (entry.swarmId === swarmId && (!memberName || entry.memberName === memberName)) {
        this.activeRuns.delete(entry);
        entry.controller.abort(new Error(reason));
      }
    }
  }

  private unsubscribeWorkerStatus(sessionId: string): void {
    const release = this.workerSubscriptions.get(sessionId);
    if (!release) return;
    this.workerSubscriptions.delete(sessionId);
    release();
  }

  private observeWorkerDecisions(swarmId: string, memberName: string, sessionId: string): void {
    const executor = this.executor;
    if (!executor) return;
    this.unsubscribeWorkerStatus(sessionId);

    let activeDecisionId: string | undefined;
    const syncStatus = () => {
      const status = executor.getSessionStatus(sessionId);
      const awaiting = status === 'awaiting-approval' || status === 'awaiting-input';
      const kind = status === 'awaiting-approval' ? 'approval' : 'question';
      const nextId = awaiting ? `swarm-decision:${sessionId}:${kind}` : undefined;
      if (nextId === activeDecisionId) return;

      const prevId = activeDecisionId;
      activeDecisionId = nextId;
      void this.withSwarmLock(swarmId, async () => {
        const current = await this.store.get(swarmId);
        if (!current) return;
        let next = current;
        if (prevId && next.pendingDecisions.some((item) => item.id === prevId)) {
          next = resolveSwarmDecision(next, { decisionId: prevId, status: 'resolved' });
        }
        if (nextId) {
          const member = next.members.find((item) => item.name === memberName);
          if (next.status === 'active' && member && member.status !== 'stopped') {
            next = registerSwarmDecision(next, {
              id: nextId,
              memberName,
              kind,
              title:
                kind === 'approval'
                  ? `@${memberName} requested tool approval`
                  : `@${memberName} asked a question`,
              sessionId,
            });
          }
        }
        if (next !== current) await this.commitRun(next);
      }).catch((error: unknown) => {
        logger.warn('Failed to sync worker decision state', error as Error);
      });
    };

    this.workerSubscriptions.set(sessionId, executor.subscribeSessionStatus(sessionId, syncStatus));
    syncStatus();
  }

  private async stopWorkerSessions(
    parentSessionId: string,
    sessions: readonly WorkerSessionRef[],
  ): Promise<void> {
    if (!this.executor || sessions.length === 0) return;
    await Promise.allSettled(
      sessions.map((item) =>
        this.executor!.stopWorker(parentSessionId, item.sessionId, item.answerId),
      ),
    );
  }

  private async executeWorkerRun(params: {
    readonly swarmId: string;
    readonly parentSessionId: string;
    readonly originMessageId?: string;
    readonly workspaceFolderId?: string | null;
    readonly member: SwarmMember;
    readonly prompt: string;
    readonly existingSessionId?: string;
    readonly signal?: AbortSignal;
  }): Promise<SpawnWorkerReceipt> {
    const controller = new AbortController();
    const unregisterController = this.registerRun(params.swarmId, params.member.name, controller);
    const onParentAbort = () => controller.abort(params.signal?.reason);
    params.signal?.addEventListener('abort', onParentAbort, { once: true });
    if (params.signal?.aborted) controller.abort(params.signal.reason);

    let boundSessionId = params.existingSessionId;
    const startedAtSeq = (await this.store.get(params.swarmId))?.nextSeq ?? 1;

    try {
      const dispatchResult = await this.executor!.dispatchWorker(
        {
          parentSessionId: params.parentSessionId,
          originMessageId: params.originMessageId,
          swarmId: params.swarmId,
          memberName: params.member.name,
          prompt: params.prompt,
          contextMode: params.member.contextMode,
          modelId: params.member.modelId,
          existingSessionId: params.existingSessionId,
          workspaceFolderId: params.workspaceFolderId,
        },
        controller.signal,
        async (binding) => {
          boundSessionId = binding.sessionId;
          this.observeWorkerDecisions(params.swarmId, params.member.name, binding.sessionId);
          await this.withSwarmLock(params.swarmId, async () => {
            const current = await this.store.get(params.swarmId);
            if (!current) return;
            await this.commitRun(bindWorkerSession(current, params.member.name, binding));
          });
        },
      );
      boundSessionId = dispatchResult.sessionId;
      return await this.settleWorkerOutcome(
        params.swarmId,
        params.member.name,
        startedAtSeq,
        dispatchResult,
      );
    } catch (error) {
      return await this.settleWorkerOutcome(params.swarmId, params.member.name, startedAtSeq, {
        sessionId: boundSessionId ?? '',
        answerId: '',
        state: controller.signal.aborted ? 'stopped' : 'failed',
        error: error instanceof Error ? error.message : 'Worker execution failed.',
        files: [],
      });
    } finally {
      if (boundSessionId) this.unsubscribeWorkerStatus(boundSessionId);
      params.signal?.removeEventListener('abort', onParentAbort);
      unregisterController();
    }
  }

  private async settleWorkerOutcome(
    swarmId: string,
    memberName: string,
    startedAtSeq: number,
    result: SwarmWorkerDispatchResult,
  ): Promise<SpawnWorkerReceipt> {
    const finalStatus = await this.withSwarmLock(swarmId, async () => {
      const current = await this.store.get(swarmId);
      const member = current?.members.find((item) => item.name === memberName);
      if (!current || !member) return 'stopped' as const;

      const now = Date.now();
      let next = current;
      for (const decision of next.pendingDecisions) {
        if (decision.memberName === memberName && decision.status === 'pending') {
          next = resolveSwarmDecision(next, {
            decisionId: decision.id,
            status: 'cancelled',
            now,
          });
        }
      }

      if (next.status !== 'active' || member.status === 'stopped') {
        await this.commitRun(next);
        return member.status;
      }

      const lastMarker = findLatestWorkerMarker(next.board, memberName, startedAtSeq);
      const artifacts = toArtifactRefs(memberName, result.files, now);
      let newMessage: SwarmBoardMessage | undefined;

      if (result.state === 'stopped') {
        next = transitionMemberStatus(next, memberName, 'stopped', {
          statusNote: result.error,
          now,
        });
      } else if (!lastMarker) {
        const isCompleted = result.state === 'completed';
        const markerText = isCompleted
          ? `[done] ${result.report?.trim() || 'Completed assigned slice without additional notes.'}`
          : `[blocked] ${result.error?.trim() || 'Worker execution failed.'}`;
        const posted = postSwarmMessage(next, {
          author: memberName,
          text: `@${member.ownerName} ${markerText}`,
          artifacts,
          now,
        });
        next = posted.run;
        newMessage = posted.message;
      } else {
        const postedBlocked = lastMarker.markers.includes('blocked');
        if (result.state === 'completed' && !postedBlocked && member.status !== 'done') {
          next = transitionMemberStatus(next, memberName, 'done', { now });
        } else if (result.state !== 'completed' && member.status !== 'blocked') {
          next = transitionMemberStatus(next, memberName, 'blocked', {
            statusNote: result.error,
            now,
          });
        }
        if (artifacts.length > 0) {
          const seen = new Set(next.artifacts.map((item) => item.id));
          const additions = artifacts.filter((item) => !seen.has(item.id));
          if (additions.length > 0) {
            next = { ...next, artifacts: [...next.artifacts, ...additions], updatedAt: now };
          }
        }
      }

      await this.commitRun(next, newMessage ? [newMessage] : []);
      return next.members.find((item) => item.name === memberName)?.status ?? member.status;
    });

    return {
      name: memberName,
      status: finalStatus,
      ...(result.sessionId ? { sessionId: result.sessionId } : {}),
      ...(result.report ? { report: result.report } : {}),
      ...(result.error ? { error: result.error } : {}),
      files: result.files,
    };
  }
}
