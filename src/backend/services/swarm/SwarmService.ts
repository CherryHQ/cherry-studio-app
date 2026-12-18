import { v7 as uuidv7 } from 'uuid';

import type { SwarmModule, SwarmPostUserMessageInput } from '@/shared/contracts/swarm';
import { loggerService } from '@/shared/core/logger/LoggerService';
import {
  bindWorkerSession,
  completeSwarmRun,
  createSwarmRun,
  isSwarmCaller,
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
  type SwarmCaller,
  type SwarmContextMode,
  SwarmError,
  type SwarmMember,
  type SwarmRun,
  type SwarmTemplateId,
  transitionMemberStatus,
} from '@/shared/swarm';

import type { SwarmStore, SwarmWorkerContextMatch } from './SwarmStore';
import type {
  SwarmWorkerArtifactFile,
  SwarmWorkerDispatchResult,
  SwarmWorkerDecisionEvent,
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
  readonly caller: SwarmCaller;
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
  readonly caller: SwarmCaller;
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
  readonly caller: SwarmCaller;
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

type WorkerExecution = {
  readonly swarmId: string;
  readonly memberName: string;
  readonly controller: AbortController;
  sessionId?: string;
  answerId?: string;
  persistenceError?: unknown;
};

function actorName(caller: SwarmCaller): string {
  return caller.role === 'worker' ? caller.memberName : caller.role;
}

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

function resolveParentOrigin(run: SwarmRun, caller: SwarmCaller, callerOrigin?: string) {
  if (caller.role === 'user') return undefined;
  if (caller.role !== 'worker') return callerOrigin;
  return (
    run.members.find((item) => item.name === caller.memberName)?.delegation?.lastOriginId ??
    run.originMessageId
  );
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
  private readonly activeRuns = new Set<WorkerExecution>();
  private detached = false;
  private recovering = false;
  private executor: SwarmWorkerExecutor | undefined;

  constructor(private readonly store: SwarmStore) {}

  configureExecutor(executor: SwarmWorkerExecutor | undefined): void {
    this.detached = !executor;
    if (!executor) {
      for (const entry of this.activeRuns) entry.controller.abort();
      this.activeRuns.clear();
    }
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
    return (await this.store.get(run.id)) ?? run;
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

  private async requireRun(swarmId: string, caller: SwarmCaller): Promise<SwarmRun> {
    const run = await this.store.get(swarmId);
    if (!run || !isSwarmCaller(run, caller) || (this.recovering && caller.role === 'worker'))
      throw new SwarmError('SWARM_NOT_ACTIVE', 'Swarm unavailable in this conversation.');
    return run;
  }

  private async assertDispatchAllowed(parentSessionId: string) {
    if (this.detached || this.recovering)
      throw new SwarmError('SWARM_NOT_ACTIVE', 'Swarm executor is unavailable.');
    await this.executor?.assertStandardMode(parentSessionId);
  }

  async listBySession(parentSessionId: string): Promise<SwarmRun[]> {
    return this.store.listBySession(parentSessionId);
  }

  async getBySession(parentSessionId: string): Promise<SwarmRun | null> {
    const runs = await this.store.listBySession(parentSessionId);
    return runs[0] ?? null;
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
      await this.assertDispatchAllowed(params.parentSessionId);
      const existing = await this.getBySession(params.parentSessionId);
      if (existing) {
        return this.withSwarmLock(existing.id, async () => {
          const current = await this.requireRun(existing.id, {
            role: 'coordinator',
            sessionId: params.parentSessionId,
          });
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
      const current = await this.requireRun(params.swarmId, params.caller);
      await this.assertDispatchAllowed(current.parentSessionId);
      const result = spawnSwarmWorkers(current, {
        name: params.name,
        brief: params.brief,
        ownerName: actorName(params.caller),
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

    const originMessageId = resolveParentOrigin(run, params.caller, params.originMessageId);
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
      const current = await this.requireRun(params.swarmId, params.caller);
      await this.assertDispatchAllowed(current.parentSessionId);
      const posted = postSwarmMessage(current, {
        executing: new Set(this.executions(current.id).map((entry) => entry.memberName)),
        author: actorName(params.caller),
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
        result.run,
        params.caller,
        params.originMessageId,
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
    if (!this.executor) throw new SwarmError('SWARM_NOT_ACTIVE', 'Swarm executor unavailable.');
    return (
      await this.postBoardMessage({
        swarmId: input.swarmId,
        caller: { role: 'user', sessionId: input.sessionId },
        text: input.text,
      })
    ).run;
  }

  async getStatus(query: SwarmStatusQuery): Promise<SwarmStatusOutcome> {
    const run = await this.requireRun(query.swarmId, query.caller);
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

  private executions(swarmId: string, memberName?: string) {
    return [...this.activeRuns].filter(
      (entry) => entry.swarmId === swarmId && (!memberName || entry.memberName === memberName),
    );
  }

  // Stop admission as well as the actual child turn. A board marker is never
  // proof of termination. Keep the lock until the host has accepted cancellation.
  private async stopExecutions(run: SwarmRun, memberName?: string): Promise<SwarmRun> {
    if (
      this.detached ||
      this.recovering ||
      (!this.executor && run.members.some((member) => member.delegation))
    )
      throw new SwarmError('SWARM_NOT_ACTIVE', 'Swarm executor is unavailable.');
    const entries = this.executions(run.id, memberName);
    const executor = this.executor;
    await Promise.all(
      entries.map(async (entry) => {
        entry.controller.abort(new Error('Swarm stopped.'));
        if (entry.sessionId && entry.answerId)
          await executor?.stopWorker(run.parentSessionId, entry.sessionId, entry.answerId);
      }),
    );
    return entries.reduce(
      (next, entry) => transitionMemberStatus(next, entry.memberName, 'stopped'),
      run,
    );
  }

  async completeSwarm(params: {
    readonly swarmId: string;
    readonly caller: SwarmCaller;
    readonly summary: string;
    readonly artifacts?: readonly SwarmArtifactRef[];
  }): Promise<SwarmRun> {
    return this.withSwarmLock(params.swarmId, async () => {
      const current = await this.requireRun(params.swarmId, params.caller);
      if (params.caller.role !== 'coordinator')
        throw new SwarmError('SWARM_NOT_ACTIVE', 'Coordinator required.');
      const completed = completeSwarmRun(await this.stopExecutions(current), params);
      return this.commitRun(completed, completed.board.slice(-1));
    });
  }

  async stopMember(
    swarmId: string,
    memberName: string,
    caller: SwarmCaller,
    reason?: string,
  ): Promise<SwarmRun> {
    return this.withSwarmLock(swarmId, async () => {
      const current = await this.requireRun(swarmId, caller);
      const stopped = stopSwarmMember(current, { actor: caller, target: memberName, reason });
      await this.stopExecutions(current, memberName);
      return this.commitRun(stopped.run);
    });
  }

  async stopSwarm(swarmId: string, caller: SwarmCaller, reason?: string): Promise<SwarmRun> {
    return this.withSwarmLock(swarmId, async () => {
      const current = await this.requireRun(swarmId, caller);
      if (caller.role === 'worker')
        throw new SwarmError('CYCLIC_OR_FORBIDDEN_STOP', 'Worker cannot stop Swarm.');
      return this.commitRun(stopSwarmRun(await this.stopExecutions(current), { reason }));
    });
  }

  async reconcileInterrupted(): Promise<void> {
    const executor = this.executor;
    if (!executor) return;
    this.recovering = true;
    try {
      for (const active of await this.store.listActive()) {
        // Drain earlier writes, then release the lock while Pi aborts. A recovered
        // tool may itself need the lock to observe the recovery guard and exit.
        const current = await this.withSwarmLock(active.id, () => this.store.get(active.id));
        if (!current || current.status !== 'active' || this.executions(active.id).length) continue;
        let next = current;
        for (const member of current.members) {
          if (this.executor !== executor) return;
          if (!member.subagentSessionId || member.role !== 'worker') continue;
          const state = await executor.reconcileWorker(
            current.parentSessionId,
            member.subagentSessionId,
            {
              swarmId: current.id,
              memberName: member.name,
              delegation: member.delegation,
              previousAnswerId: member.subagentAnswerId,
            },
          );
          if (member.status === 'stopped') continue;
          if (state === 'stopped') next = transitionMemberStatus(next, member.name, 'stopped');
          else if (state === 'completed' && member.status === 'working')
            next = transitionMemberStatus(next, member.name, 'done');
          else if (member.status !== 'done')
            next = transitionMemberStatus(next, member.name, 'waiting');
        }
        await this.withSwarmLock(current.id, async () => {
          if (this.executor === executor) await this.commitRun(reconcileInterruptedSwarm(next));
        });
      }
    } finally {
      this.recovering = false;
    }
  }

  async stopSwarmsForSession(parentSessionId: string, reason?: string): Promise<void> {
    const active = (await this.store.listBySession(parentSessionId)).filter(
      (run) => run.status === 'active',
    );
    await Promise.all(
      active.map((run) =>
        this.stopSwarm(run.id, { role: 'coordinator', sessionId: parentSessionId }, reason),
      ),
    );
  }

  async deleteSwarmsForSession(parentSessionId: string): Promise<void> {
    await this.stopSwarmsForSession(parentSessionId, 'Parent conversation deleted.');
    await this.store.deleteBySession?.(parentSessionId);
    this.notify(parentSessionId);
  }

  async dispose(): Promise<void> {
    this.configureExecutor(undefined);
    this.listeners.clear();
  }

  recordWorkerDecision(event: SwarmWorkerDecisionEvent): void {
    const entry = [...this.activeRuns].find(
      (item) => item.sessionId === event.sessionId && item.answerId === event.answerId,
    );
    if (!entry) return;
    const { swarmId, memberName } = entry;
    const { sessionId, answerId, kind, requestId, status } = event;
    const id = JSON.stringify([sessionId, answerId, kind, requestId]);
    void this.withSwarmLock(swarmId, async () => {
      const current = await this.store.get(swarmId);
      if (
        !current ||
        current.status !== 'active' ||
        !this.activeRuns.has(entry) ||
        !current.members.some(
          (item) =>
            item.name === memberName &&
            item.status !== 'stopped' &&
            item.subagentSessionId === sessionId &&
            item.subagentAnswerId === answerId,
        )
      )
        return;
      const next =
        status === 'pending'
          ? registerSwarmDecision(current, {
              id,
              memberName,
              kind,
              sessionId,
              answerId,
              requestId,
              title:
                event.title ||
                (kind === 'approval'
                  ? `@${memberName} requested tool approval`
                  : `@${memberName} asked a question`),
            })
          : resolveSwarmDecision(current, {
              decisionId: id,
              status: status === 'cancelled' ? 'cancelled' : 'resolved',
              outcome: status === 'cancelled' ? undefined : status,
            });
      if (next !== current) await this.commitRun(next);
    }).catch((error: unknown) => {
      entry.persistenceError = error;
      logger.error('Failed to persist worker decision', error as Error);
    });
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
    const entry: WorkerExecution = {
      swarmId: params.swarmId,
      memberName: params.member.name,
      controller,
    };
    const executor = this.executor;
    this.activeRuns.add(entry);
    const onParentAbort = () => controller.abort(params.signal?.reason);
    params.signal?.addEventListener('abort', onParentAbort, { once: true });
    if (params.signal?.aborted) controller.abort(params.signal.reason);
    let result: SwarmWorkerDispatchResult;
    try {
      const current = await this.store.get(params.swarmId);
      if (
        !executor ||
        current?.status !== 'active' ||
        !current.members.some((item) => item.name === entry.memberName && item.status === 'working')
      ) {
        return { name: entry.memberName, status: 'stopped', files: [] };
      }
      const startedAtSeq = current.nextSeq;
      try {
        result = await executor.dispatchWorker(
          {
            parentSessionId: params.parentSessionId,
            originMessageId: params.originMessageId,
            swarmId: params.swarmId,
            memberName: params.member.name,
            prompt: params.prompt,
            contextMode: params.member.contextMode,
            modelId: params.member.modelId,
            existingSessionId: params.existingSessionId,
            previousAnswerId: params.member.subagentAnswerId,
            delegation: params.member.delegation,
            workspaceFolderId: params.workspaceFolderId,
          },
          controller.signal,
          async (binding) => {
            await this.withSwarmLock(params.swarmId, async () => {
              controller.signal.throwIfAborted();
              const run = await this.store.get(params.swarmId);
              if (!run || run.status !== 'active' || !this.activeRuns.has(entry))
                throw new Error('Swarm stopped.');
              try {
                await this.commitRun(bindWorkerSession(run, entry.memberName, binding));
              } catch (error) {
                entry.persistenceError = error;
                throw error;
              }
              entry.sessionId = binding.sessionId;
              entry.answerId = binding.answerId;
            });
          },
        );
      } catch (error) {
        result = {
          sessionId: entry.sessionId ?? params.existingSessionId ?? '',
          answerId: entry.answerId ?? '',
          state: controller.signal.aborted ? 'stopped' : 'failed',
          error: error instanceof Error ? error.message : 'Worker execution failed.',
          files: [],
        };
      }
      if (entry.persistenceError) throw entry.persistenceError;
      if (
        params.signal?.aborted &&
        this.activeRuns.has(entry) &&
        entry.sessionId &&
        entry.answerId
      ) {
        await executor.stopWorker(params.parentSessionId, entry.sessionId, entry.answerId);
      }
      return await this.settleWorkerOutcome(entry, startedAtSeq, result);
    } finally {
      params.signal?.removeEventListener('abort', onParentAbort);
      this.activeRuns.delete(entry);
    }
  }

  private async settleWorkerOutcome(
    entry: WorkerExecution,
    startedAtSeq: number,
    result: SwarmWorkerDispatchResult,
  ): Promise<SpawnWorkerReceipt> {
    const { swarmId, memberName } = entry;
    const finalStatus = await this.withSwarmLock(swarmId, async () => {
      const current = await this.store.get(swarmId);
      const member = current?.members.find((item) => item.name === memberName);
      if (
        !current ||
        !member ||
        !this.activeRuns.has(entry) ||
        (entry.answerId &&
          (member.subagentSessionId !== entry.sessionId ||
            member.subagentAnswerId !== entry.answerId ||
            result.answerId !== entry.answerId ||
            result.sessionId !== entry.sessionId))
      )
        return 'stopped' as const;
      if (entry.persistenceError) throw entry.persistenceError;

      const now = Date.now();
      let next = current;
      for (const decision of next.pendingDecisions) {
        if (
          decision.answerId === entry.answerId &&
          decision.memberName === memberName &&
          decision.status === 'pending'
        ) {
          next = resolveSwarmDecision(next, {
            decisionId: decision.id,
            status: 'cancelled',
            now,
          });
        }
      }

      if (next.status !== 'active' || member.status === 'stopped') {
        if (next !== current) await this.commitRun(next);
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
          suppressWake: true,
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
      this.activeRuns.delete(entry);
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
