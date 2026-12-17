import { createOrderedUuid } from '@/backend/data/db/schemas';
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
    `Respond on the shared board with \`swarm_post\` (include \`[done]\` when your slice is complete) or report your answer directly.`,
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

export class SwarmService implements SwarmModule {
  private readonly locks = new Map<string, Promise<void>>();
  private readonly listeners = new Map<string, Set<() => void>>();
  private readonly workerSubscriptions = new Map<string, () => void>();
  private readonly activeControllers = new Map<string, Map<string, Set<AbortController>>>();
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
      if (this.locks.get(swarmId) === tail) {
        this.locks.delete(swarmId);
      }
    }
  }

  private async requireRun(swarmId: string): Promise<SwarmRun> {
    const run = await this.store.get(swarmId);
    if (!run) {
      throw new SwarmError('SWARM_NOT_ACTIVE', `Swarm "${swarmId}" does not exist.`);
    }
    return run;
  }

  async listBySession(parentSessionId: string): Promise<SwarmRun[]> {
    return this.store.listBySession(parentSessionId);
  }

  async get(swarmId: string): Promise<SwarmRun | null> {
    return this.store.get(swarmId);
  }

  async resolveWorkerContext(workerSessionId: string): Promise<SwarmWorkerContextMatch | null> {
    return this.store.findWorkerContext(workerSessionId);
  }

  async createSwarm(params: CreateSwarmParams): Promise<SwarmRun> {
    const swarmId = createOrderedUuid();
    return this.withSwarmLock(swarmId, async () => {
      const run = createSwarmRun({
        id: swarmId,
        parentSessionId: params.parentSessionId,
        originMessageId: params.originMessageId,
        title: params.title,
        goal: params.goal,
        templateId: params.templateId,
        coordinatorModelId: params.coordinatorModelId,
        maxBoardHistory: params.maxBoardHistory,
      });
      await this.store.saveRun(run);
      this.notify(run.parentSessionId);
      return run;
    });
  }

  async spawnWorkers(params: SpawnSwarmWorkersParams): Promise<SpawnSwarmWorkersOutcome> {
    const { run, spawned } = await this.withSwarmLock(params.swarmId, async () => {
      const current = await this.requireRun(params.swarmId);
      const result = spawnSwarmWorkers(current, {
        name: params.name,
        brief: params.brief,
        ownerName: params.ownerName,
        n: params.n,
        tasks: params.tasks,
        contextMode: params.contextMode,
        modelId: params.modelId,
      });
      await this.store.saveRun(result.run, result.boardMessages);
      this.notify(result.run.parentSessionId);
      return result;
    });

    if (!this.executor) {
      return {
        run,
        spawned: spawned.map((member) => ({
          name: member.name,
          status: member.status,
          files: [],
        })),
        files: [],
      };
    }

    const isCoordinatorCaller =
      (params.ownerName?.trim() || COORDINATOR_MEMBER_NAME) === COORDINATOR_MEMBER_NAME;
    const parentOriginMessageId = isCoordinatorCaller
      ? (params.originMessageId ?? run.originMessageId)
      : run.originMessageId;

    const receipts = await Promise.all(
      spawned.map((member) =>
        this.executeWorkerRun({
          swarmId: run.id,
          parentSessionId: run.parentSessionId,
          originMessageId: parentOriginMessageId,
          workspaceFolderId: params.workspaceFolderId,
          member,
          prompt: buildWorkerBootstrapPrompt(run, member),
          signal: params.signal,
        }),
      ),
    );

    const latest = (await this.store.get(run.id)) ?? run;
    const files = receipts.flatMap((item) => item.files);
    return { run: latest, spawned: receipts, files };
  }

  async postBoardMessage(params: PostSwarmMessageParams): Promise<PostSwarmMessageOutcome> {
    const result = await this.withSwarmLock(params.swarmId, async () => {
      const current = await this.requireRun(params.swarmId);
      const posted = postSwarmMessage(current, {
        author: params.author,
        text: params.text,
        artifacts: params.artifacts,
      });
      await this.store.saveRun(posted.run, [posted.message]);
      this.notify(posted.run.parentSessionId);
      return posted;
    });

    const wokenReceipts: SpawnWorkerReceipt[] = [];
    if (this.executor && result.wakeTargets.length > 0) {
      const targets = result.wakeTargets
        .map((name) => result.run.members.find((member) => member.name === name))
        .filter((member): member is SwarmMember => Boolean(member && member.role === 'worker'));

      const parentOriginMessageId =
        params.author === COORDINATOR_MEMBER_NAME
          ? (params.originMessageId ?? result.run.originMessageId)
          : result.run.originMessageId;
      const settled = await Promise.all(
        targets.map((member) =>
          this.executeWorkerRun({
            swarmId: result.run.id,
            parentSessionId: result.run.parentSessionId,
            originMessageId: parentOriginMessageId,
            workspaceFolderId: params.workspaceFolderId,
            member,
            prompt: buildWorkerFollowUpPrompt(result.run, member, result.message),
            existingSessionId: member.subagentSessionId,
            signal: params.signal,
          }),
        ),
      );
      wokenReceipts.push(...settled);
    }

    const latest = (await this.store.get(result.run.id)) ?? result.run;
    const recentMessages =
      params.readSince !== undefined ? readSwarmBoard(latest, { since: params.readSince }) : [];

    return {
      run: latest,
      message: result.message,
      wakeTargets: result.wakeTargets,
      recentMessages,
      wokenReceipts,
      files: wokenReceipts.flatMap((item) => item.files),
    };
  }

  async postUserMessage(input: SwarmPostUserMessageInput): Promise<SwarmRun | null> {
    const existing = await this.store.get(input.swarmId);
    if (!existing) return null;
    const outcome = await this.postBoardMessage({
      swarmId: input.swarmId,
      author: USER_ACTOR_NAME,
      text: input.text,
    });
    return outcome.run;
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

  async completeSwarm(params: {
    readonly swarmId: string;
    readonly summary: string;
    readonly artifacts?: readonly SwarmArtifactRef[];
  }): Promise<SwarmRun> {
    const { run, sessionsToStop } = await this.withSwarmLock(params.swarmId, async () => {
      const current = await this.requireRun(params.swarmId);
      const activeWorkers = current.members.filter(
        (member) =>
          member.role === 'worker' &&
          member.subagentSessionId &&
          member.status !== 'done' &&
          member.status !== 'stopped',
      );
      const completed = completeSwarmRun(current, {
        summary: params.summary,
        artifacts: params.artifacts,
      });
      const finalMessage = completed.board.at(-1);
      await this.store.saveRun(completed, finalMessage ? [finalMessage] : []);
      this.notify(completed.parentSessionId);
      return {
        run: completed,
        sessionsToStop: activeWorkers.map((worker) => ({
          sessionId: worker.subagentSessionId!,
          answerId: worker.subagentAnswerId,
        })),
      };
    });

    this.abortSwarmControllers(run.id);
    await this.stopWorkerSessions(run.parentSessionId, sessionsToStop);
    return run;
  }

  async stopMember(
    swarmId: string,
    memberName: string,
    reason?: string,
    actor: string = USER_ACTOR_NAME,
  ): Promise<SwarmRun | null> {
    const existing = await this.store.get(swarmId);
    if (!existing) return null;

    const { run, stoppedMember } = await this.withSwarmLock(swarmId, async () => {
      const current = await this.requireRun(swarmId);
      const stopped = stopSwarmMember(current, {
        actor,
        target: memberName,
        reason,
      });
      await this.store.saveRun(stopped.run);
      this.notify(stopped.run.parentSessionId);
      return stopped;
    });

    this.abortMemberControllers(run.id, memberName);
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
    const existing = await this.store.get(swarmId);
    if (!existing) return null;

    const { run, sessionsToStop } = await this.withSwarmLock(swarmId, async () => {
      const current = await this.requireRun(swarmId);
      const activeWorkers = current.members.filter(
        (member) =>
          member.role === 'worker' &&
          member.subagentSessionId &&
          member.status !== 'done' &&
          member.status !== 'stopped',
      );
      const stopped = stopSwarmRun(current, { actor, reason, status: 'stopped' });
      await this.store.saveRun(stopped);
      this.notify(stopped.parentSessionId);
      return {
        run: stopped,
        sessionsToStop: activeWorkers.map((worker) => ({
          sessionId: worker.subagentSessionId!,
          answerId: worker.subagentAnswerId,
        })),
      };
    });

    this.abortSwarmControllers(run.id);
    await this.stopWorkerSessions(run.parentSessionId, sessionsToStop);
    return run;
  }

  async resolveDecision(input: SwarmResolveDecisionInput): Promise<SwarmRun | null> {
    const existing = await this.store.get(input.swarmId);
    if (!existing) return null;

    return this.withSwarmLock(input.swarmId, async () => {
      const current = await this.requireRun(input.swarmId);
      const next = resolveSwarmDecision(current, {
        decisionId: input.decisionId,
        status: input.status,
      });
      await this.store.saveRun(next);
      this.notify(next.parentSessionId);
      return next;
    });
  }

  async reconcileInterrupted(): Promise<void> {
    const activeRuns = await this.store.listActive();
    for (const active of activeRuns) {
      await this.withSwarmLock(active.id, async () => {
        const current = await this.store.get(active.id);
        if (!current || current.status !== 'active') return;
        const reconciled = reconcileInterruptedSwarm(current);
        await this.store.saveRun(reconciled);
        this.notify(reconciled.parentSessionId);
      });
    }
  }

  async stopSwarmsForSession(parentSessionId: string, reason?: string): Promise<void> {
    const runs = await this.store.listBySession(parentSessionId);
    const active = runs.filter((run) => run.status === 'active');
    await Promise.all(
      active.map((run) =>
        this.stopSwarm(run.id, reason, COORDINATOR_MEMBER_NAME).catch(() => null),
      ),
    );
  }

  async dispose(): Promise<void> {
    for (const swarmId of [...this.activeControllers.keys()]) {
      this.abortSwarmControllers(swarmId);
    }
    for (const unsubscribe of [...this.workerSubscriptions.values()]) {
      unsubscribe();
    }
    this.workerSubscriptions.clear();
    this.listeners.clear();
    this.executor = undefined;
  }

  private registerController(
    swarmId: string,
    memberName: string,
    controller: AbortController,
  ): () => void {
    const byMember = this.activeControllers.get(swarmId) ?? new Map<string, Set<AbortController>>();
    const set = byMember.get(memberName) ?? new Set<AbortController>();
    set.add(controller);
    byMember.set(memberName, set);
    this.activeControllers.set(swarmId, byMember);
    return () => {
      set.delete(controller);
      if (set.size === 0) byMember.delete(memberName);
      if (byMember.size === 0) this.activeControllers.delete(swarmId);
    };
  }

  private abortMemberControllers(swarmId: string, memberName: string): void {
    const byMember = this.activeControllers.get(swarmId);
    const controllers = byMember?.get(memberName);
    if (!controllers) return;
    for (const controller of [...controllers]) {
      controller.abort(new Error(`Swarm worker @${memberName} stopped.`));
    }
    byMember?.delete(memberName);
    if (byMember?.size === 0) this.activeControllers.delete(swarmId);
  }

  private abortSwarmControllers(swarmId: string): void {
    const byMember = this.activeControllers.get(swarmId);
    if (!byMember) return;
    for (const controllers of [...byMember.values()]) {
      for (const controller of [...controllers]) {
        controller.abort(new Error('Swarm stopped.'));
      }
    }
    this.activeControllers.delete(swarmId);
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
      if (status === 'awaiting-approval' || status === 'awaiting-input') {
        const kind = status === 'awaiting-approval' ? 'approval' : 'question';
        const decisionId = `swarm-decision:${sessionId}:${kind}`;
        if (activeDecisionId === decisionId) return;
        activeDecisionId = decisionId;
        void this.withSwarmLock(swarmId, async () => {
          const current = await this.store.get(swarmId);
          if (!current || current.status !== 'active') return;
          const member = current.members.find((item) => item.name === memberName);
          if (!member || member.status === 'stopped') return;
          const next = registerSwarmDecision(current, {
            id: decisionId,
            memberName,
            kind,
            title:
              kind === 'approval'
                ? `@${memberName} requested tool approval`
                : `@${memberName} asked a question`,
            sessionId,
          });
          await this.store.saveRun(next);
          this.notify(next.parentSessionId);
        }).catch((error: unknown) => {
          logger.warn('Failed to project worker decision', error as Error);
        });
      } else if (activeDecisionId) {
        const toResolve = activeDecisionId;
        activeDecisionId = undefined;
        void this.withSwarmLock(swarmId, async () => {
          const current = await this.store.get(swarmId);
          if (!current) return;
          if (!current.pendingDecisions.some((item) => item.id === toResolve)) return;
          const next = resolveSwarmDecision(current, {
            decisionId: toResolve,
            status: 'resolved',
          });
          await this.store.saveRun(next);
          this.notify(next.parentSessionId);
        }).catch((error: unknown) => {
          logger.warn('Failed to clear resolved worker decision', error as Error);
        });
      }
    };

    const release = executor.subscribeSessionStatus(sessionId, syncStatus);
    this.workerSubscriptions.set(sessionId, release);
    syncStatus();
  }

  private async stopWorkerSessions(
    parentSessionId: string,
    sessions: readonly { sessionId: string; answerId?: string }[],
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
    const executor = this.executor!;
    const controller = new AbortController();
    const unregisterController = this.registerController(
      params.swarmId,
      params.member.name,
      controller,
    );
    const onParentAbort = () => controller.abort(params.signal?.reason);
    params.signal?.addEventListener('abort', onParentAbort, { once: true });
    if (params.signal?.aborted) controller.abort(params.signal.reason);

    let boundSessionId = params.existingSessionId;
    const startedAtSeq = (await this.store.get(params.swarmId))?.nextSeq ?? 1;

    try {
      const dispatchResult: SwarmWorkerDispatchResult = await executor.dispatchWorker(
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
            const bound = bindWorkerSession(current, params.member.name, binding);
            await this.store.saveRun(bound);
            this.notify(bound.parentSessionId);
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
      const errorMessage = error instanceof Error ? error.message : 'Worker execution failed.';
      return await this.settleWorkerOutcome(params.swarmId, params.member.name, startedAtSeq, {
        sessionId: boundSessionId ?? '',
        answerId: '',
        state: controller.signal.aborted ? 'stopped' : 'failed',
        error: errorMessage,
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
      if (!current) return 'stopped' as const;
      const member = current.members.find((item) => item.name === memberName);
      if (!member) return 'stopped' as const;

      let next = current;
      const now = Date.now();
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
        await this.store.saveRun(next);
        this.notify(next.parentSessionId);
        return member.status;
      }

      let lastWorkerMarkerPost: SwarmBoardMessage | undefined;
      for (let index = next.board.length - 1; index >= 0; index -= 1) {
        const entry = next.board[index];
        if (
          entry &&
          entry.author === memberName &&
          entry.seq >= startedAtSeq &&
          (entry.markers.includes('done') || entry.markers.includes('blocked'))
        ) {
          lastWorkerMarkerPost = entry;
          break;
        }
      }
      const postedDuringRun = Boolean(lastWorkerMarkerPost);
      const postedBlocked = Boolean(lastWorkerMarkerPost?.markers.includes('blocked'));
      const artifacts = toArtifactRefs(memberName, result.files, now);
      let newMessage: SwarmBoardMessage | undefined;

      if (result.state === 'completed') {
        if (!postedDuringRun) {
          const summaryText =
            result.report?.trim() || 'Completed assigned slice without additional notes.';
          const posted = postSwarmMessage(next, {
            author: memberName,
            text: `@${member.ownerName} [done] ${summaryText}`,
            artifacts,
            now,
          });
          next = posted.run;
          newMessage = posted.message;
        } else {
          if (!postedBlocked && member.status !== 'done') {
            next = transitionMemberStatus(next, memberName, 'done', { now });
          }
          if (artifacts.length > 0) {
            const seen = new Set(next.artifacts.map((item) => item.id));
            const additions = artifacts.filter((item) => !seen.has(item.id));
            if (additions.length > 0) {
              next = { ...next, artifacts: [...next.artifacts, ...additions], updatedAt: now };
            }
          }
        }
      } else if (result.state === 'stopped') {
        next = transitionMemberStatus(next, memberName, 'stopped', {
          statusNote: result.error,
          now,
        });
      } else {
        if (!postedDuringRun) {
          const failureNote = result.error?.trim() || 'Worker execution failed.';
          const posted = postSwarmMessage(next, {
            author: memberName,
            text: `@${member.ownerName} [blocked] ${failureNote}`,
            artifacts,
            now,
          });
          next = posted.run;
          newMessage = posted.message;
        } else {
          next = transitionMemberStatus(next, memberName, 'blocked', {
            statusNote: result.error,
            now,
          });
        }
      }

      await this.store.saveRun(next, newMessage ? [newMessage] : []);
      this.notify(next.parentSessionId);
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
