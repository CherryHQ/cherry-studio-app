/**
 * App-owned job orchestrator: durable enqueue, atomic claim, bounded dispatch,
 * retry backoff, cooperative cancellation, startup recovery, and GC over the
 * `job` ledger.
 *
 * Keep aligned with desktop src/main/core/job/JobManager.ts for domain
 * semantics (validation, error classification, finalize side-effect order,
 * cancel flow, recovery). The runtime shell is mobile-specific by design:
 *
 * - One coalescing pump replaces the per-queue DispatchQueue/mutex fleet —
 *   `DbService.withWriteTx` already serializes every write transaction and
 *   mobile throughput is orders of magnitude below desktop's.
 * - No 60 s quiet window: the handler registry is frozen at construction, and
 *   recovery runs lazily once before the first claim of this runtime.
 * - Claims are fenced by conditional UPDATEs (`WHERE status='running'`, the
 *   "weak fence"): within a single JS runtime and cold-start-only recovery, a
 *   stale attempt cannot outlive its process. A second execution entry point
 *   requires stronger persisted fencing; see docs/references/job-runtime.md.
 * - Delayed promotion rides one foreground timer plus every pump — timers are
 *   a latency optimization, never a correctness mechanism.
 *
 * Invariant: at most ONE live JobRuntime per process per database. Recovery
 * treats every active row outside this instance's in-flight and
 * startup-created sets as a prior-process leftover, so a second live instance
 * would reset/cancel the first one's active work. The container holds that
 * invariant.
 */
import { loggerService } from '@logger';

import { application } from '@/backend/core/application';
import {
  AppStatePolicy,
  BaseService,
  DependsOn,
  Injectable,
  Phase,
  ServicePhase,
} from '@/backend/core/lifecycle';
import type { OperationHandle } from '@/backend/core/resources/types';
import { ScopeFencedError } from '@/backend/core/resources/types';
import { storageMutationGate } from '@/backend/core/storage/StorageMutationGate';
import type { Database, DbService } from '@/backend/data/db/DbService';
import type { InsertJobRow, JobRow } from '@/backend/data/db/schemas/job';
import {
  jobService as hostJobService,
  type JobService,
  type TerminalJobStatus,
} from '@/backend/data/services/job';
import type { KeepAliveLease, KeepAliveSource, KeepAliveTask } from '@/backend/services/keepAlive';
import { KeepAliveInterruptionError } from '@/backend/services/keepAlive/KeepAliveInterruptionError';
import { reportAppFailure } from '@/shared/core/logger/appFailureReporting';
import {
  isTerminalStatus,
  JOB_ERROR_CODES,
  type JobError,
  type JobProgress,
  type JobSnapshot,
  type JobStatus,
} from '@/shared/data/api/schemas/jobs';

import type { JobPayloadOf, JobType } from '../definitions';
import { JobExecutionError } from '../JobExecutionError';
import type { JobHandlerRegistry } from '../registry';
import {
  DEFAULT_CANCEL_TIMEOUT_MS,
  DEFAULT_GLOBAL_MAX_CONCURRENCY,
  DEFAULT_RETRY_POLICY,
  type EnqueueOptions,
  GC_KEEP_PER_TYPE,
  GC_TERMINAL_TTL_MS,
  type JobCancelResult,
  type JobContext,
  type JobHandle,
  type JobHandler,
  type JobExecutionClass,
  MAX_CANCEL_REASON_CHARS,
  MAX_INPUT_BYTES,
  type PumpRequest,
  type PumpResult,
} from '../types';
import { computeBackoff } from './backoff';
import { type RecoveryRepo, runStartupRecovery } from './recovery';

const logger = loggerService.withContext('JobRuntime');

/** Page size while scanning dispatch-ordered candidates past queue-capped rows. */
const CLAIM_CANDIDATE_WINDOW = 10;
const DELAYED_TIMER_READ_RETRY_MS = 1_000;

/**
 * `user-continued` states the product promise ("keeps running while you do
 * something else"); a keep-alive lease around `execute` is the mechanism
 * requesting official iOS continued processing with finite/audio fallback, or Android's dataSync foreground
 * service. The execution class does not bypass OS background-start restrictions.
 */
const DISPATCHABLE_EXECUTION_CLASSES: ReadonlySet<JobExecutionClass> = new Set([
  'foreground-only',
  'user-continued',
]);

/**
 * Bounded drain on teardown: long enough for an aborted handler to reject and
 * write one terminal transaction, short enough not to stall a Fast Refresh
 * unmount. Handlers may legitimately ignore the signal, so this can never be
 * an unbounded wait.
 */
export const DISPOSE_DRAIN_TIMEOUT_MS = 5_000;

/** setTimeout clamps above 2^31-1 ms; the pump re-arms long waits anyway. */
const MAX_TIMER_DELAY_MS = 2 ** 31 - 1;

/**
 * Timeout is dispatched by aborting with this sentinel and matched with
 * `instanceof` on the abort reason — never by message text, so a handler
 * throwing `new Error('request timeout')` still classifies as HANDLER_THREW.
 */
export class JobHandlerTimeoutError extends Error {
  constructor() {
    super('JobHandlerTimeout');
    this.name = 'JobHandlerTimeoutError';
  }
}

/** Optional test/runtime policy layered after the container-injected dependencies. */
export type JobRuntimeOptions = {
  /** Complete registry override for tests; production uses `JobHandlerRegistry`. */
  handlers?: readonly (readonly [string, JobHandler])[];
  jobService?: JobService;
  globalMaxConcurrency?: number;
  /**
   * Keep-alive lease source for `user-continued` handlers: the dispatch loop
   * wraps their `execute` in acquire/release so the work survives
   * backgrounding, and neither the coordinator observes job state nor the
   * handler owns the platform execution window. Optional so tests without one keep exercising the
   * pipeline.
   */
  keepAlive?: KeepAliveSource;
  /** Injectable clock for tests. */
  now?: () => number;
  /** Progress sink; defaults to a no-op until a consumer exists. */
  onProgress?: (jobId: string, progress: JobProgress) => void;
};

type FinishedResolver = {
  promise: Promise<JobSnapshot>;
  resolve: (snapshot: JobSnapshot) => void;
};

type PreparedExecution = {
  controller: AbortController;
  executed: Promise<void>;
  release(): void;
};

type ClaimResult =
  | { binding: PreparedExecution; handler: JobHandler; kind: 'claimed'; row: JobRow }
  | { error: ScopeFencedError; jobId: string; kind: 'scope-fenced' };

function makeError(code: string, message: string, params?: Record<string, unknown>): Error {
  return Object.assign(new Error(`${code}: ${message}`), { code, params, retryable: false });
}

function toErrorMessage(reason: unknown): string | undefined {
  if (reason instanceof Error) return reason.message;
  return typeof reason === 'string' && reason.length > 0 ? reason : undefined;
}

/**
 * `PostReady`: the cold-start pump runs recovery and a GC sweep over the whole
 * ledger, which must never sit in front of first paint. The Data API reaches
 * `enqueueTx`/`cancel` synchronously, but those need only the instance — which
 * composition resolves before the gate opens — not its initialization.
 *
 * `liveRuntimesByDb`, the WeakMap that used to reject a second runtime over one
 * database, is gone. The container memoizes one instance per host, and
 * `application.install()` fences outgoing initialization before the incoming
 * host starts. Cold-start recovery checks that fence before further work.
 * The guard could not have caught the cross-host case anyway once
 * `DbService` itself became per-host: two hosts key two different instances.
 */
@Injectable('JobRuntime')
@ServicePhase(Phase.PostReady)
@DependsOn(['DbService', 'JobHandlerRegistry', 'KeepAliveCoordinator'])
@AppStatePolicy('continue')
export class JobRuntime extends BaseService {
  private readonly dbService: DbService;
  private readonly jobService: JobService;
  private readonly handlers: ReadonlyMap<string, JobHandler>;
  private readonly dispatchableTypes: readonly string[];
  private readonly globalMaxConcurrency: number;
  private readonly keepAlive?: KeepAliveSource;
  private readonly now: () => number;
  private readonly onProgress: (jobId: string, progress: JobProgress) => void;

  private readonly abortControllers = new Map<string, AbortController>();
  private readonly activeKeepAliveLeases = new Map<string, KeepAliveLease>();
  /** Process-local user intent; restored rows and automatic retries cannot inherit it. */
  private readonly continuedTasks = new Map<string, KeepAliveTask>();
  private readonly inFlightExecuted = new Map<string, Promise<void>>();
  private readonly finishedResolvers = new Map<string, FinishedResolver>();
  private readonly timeoutHandles = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly timeoutGraceHandles = new Map<string, ReturnType<typeof setTimeout>>();
  /** enqueueTx rows awaiting post-commit existence verification. */
  private readonly pendingTxVerifications = new Set<string>();
  /**
   * Rows this instance created before lazy startup recovery ran — they are not
   * prior-process leftovers, so recovery must not apply strategies to them.
   * (An idempotency HIT is deliberately unprotected: the row it returns IS a
   * prior-process leftover.) Cleared once recovery settles.
   */
  private startupLocalIds: Set<string> | null = new Set();

  /**
   * Resolved per call rather than injected, so no execution pins a host
   * generation. Not a declared dependency either: the coordinator is a `Gate`
   * service and this one is `PostReady`, so it is always Ready by the time an
   * execution spawns, and shutdown deliberately does not route through it — the
   * edge would order nothing.
   */
  private get scopes() {
    return application.get('ResourceScopeCoordinator');
  }

  private pumpRunning = false;
  private pumpDirty = false;
  private gcRequested = false;
  private currentLoop: Promise<PumpResult> | null = null;
  private recoveryDone: Promise<void> | null = null;
  private delayedTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  private executionWritesRetired = false;

  constructor(
    dbService: DbService,
    registry: Pick<JobHandlerRegistry, 'entries'>,
    keepAlive: KeepAliveSource,
    options: JobRuntimeOptions = {},
  ) {
    super();
    this.dbService = dbService;
    this.jobService = options.jobService ?? hostJobService;
    const handlers = new Map<string, JobHandler>();
    for (const [type, handler] of options.handlers ?? registry.entries) {
      if (handlers.has(type)) {
        throw new Error(`Duplicate job handler registration for type "${type}"`);
      }
      handlers.set(type, handler);
    }
    this.handlers = handlers;
    this.dispatchableTypes = Object.freeze(
      [...handlers]
        .filter(([, handler]) => DISPATCHABLE_EXECUTION_CLASSES.has(handler.executionClass))
        .map(([type]) => type),
    );
    this.globalMaxConcurrency = options.globalMaxConcurrency ?? DEFAULT_GLOBAL_MAX_CONCURRENCY;
    this.keepAlive = options.keepAlive ?? keepAlive;
    this.now = options.now ?? Date.now;
    this.onProgress = options.onProgress ?? (() => {});
  }

  /**
   * The cold-start pump: lazy startup recovery over prior-process leftovers,
   * the terminal-row GC sweep, and whatever is already runnable.
   */
  protected override async onInit(signal?: AbortSignal): Promise<void> {
    const cancel = () => this.stopDispatch();
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      await this.pump({ reason: 'cold-start' });
    } finally {
      signal?.removeEventListener('abort', cancel);
    }
  }

  async enqueue<K extends JobType>(
    type: K,
    input: JobPayloadOf<K>,
    opts: EnqueueOptions = {},
  ): Promise<JobHandle> {
    this.assertNotDisposed();
    const insertRow = this.prepareEnqueue(type, input, opts);
    const snapshot = await this.dbService.withWriteTx(async (tx) => {
      if (opts.idempotencyKey) {
        const existing = await this.jobService.findActiveByIdempotencyKeyTx(
          tx,
          opts.idempotencyKey,
        );
        if (existing) return existing;
      }
      const created = await this.jobService.createTx(tx, insertRow);
      this.startupLocalIds?.add(created.id);
      this.recordContinuedTask(created);
      return created;
    });
    const handle = this.handleFor(snapshot);
    if (snapshot.status === 'pending') this.schedulePump();
    else if (snapshot.status === 'delayed') void this.armDelayedTimer();
    return handle;
  }

  /**
   * Transactional enqueue: the INSERT rides the caller's `withWriteTx`
   * transaction so a business write and the job commit atomically. On rollback
   * the row never existed — the handle's `finished` never settles (the next
   * pump drops the resolver) and an idempotency-key collision aborts the whole
   * caller transaction.
   */
  async enqueueTx<K extends JobType>(
    tx: Database,
    type: K,
    input: JobPayloadOf<K>,
    opts: EnqueueOptions = {},
  ): Promise<JobHandle> {
    this.assertNotDisposed();
    const insertRow = this.prepareEnqueue(type, input, opts);
    if (opts.idempotencyKey) {
      const existing = await this.jobService.findActiveByIdempotencyKeyTx(tx, opts.idempotencyKey);
      if (existing) return this.handleFor(existing);
    }
    const snapshot = await this.jobService.createTx(tx, insertRow);
    this.startupLocalIds?.add(snapshot.id);
    this.recordContinuedTask(snapshot);
    this.pendingTxVerifications.add(snapshot.id);
    const handle = this.handleFor(snapshot);
    // The pump's claim transaction queues behind the caller's transaction in
    // DbService's serialized write queue, so it observes committed truth: a
    // rolled-back row simply won't exist and its resolver is dropped there.
    this.schedulePump();
    return handle;
  }

  async cancel(jobId: string, reason?: string): Promise<JobCancelResult> {
    if (this.disposed) return { outcome: 'not-cancellable' };
    if (reason !== undefined && reason.length > MAX_CANCEL_REASON_CHARS) {
      throw makeError(
        JOB_ERROR_CODES.CANCEL_REASON_TOO_LONG,
        `Cancel reason exceeds ${MAX_CANCEL_REASON_CHARS} characters`,
        { length: reason.length },
      );
    }

    // Persist the intent first — it survives a crash mid-cancellation and
    // overrides every recovery strategy on the next cold start.
    await this.dbService.withWriteTx((tx) => this.jobService.setCancelRequestedTx(tx, jobId));

    const controller = this.abortControllers.get(jobId);
    if (controller) {
      controller.abort(new Error(`Job cancelled${reason ? `: ${reason}` : ''}`));
      const snapshot = await this.jobService.getById(jobId);
      const handler = snapshot ? this.handlers.get(snapshot.type) : undefined;
      const graceMs = handler?.cancelTimeoutMs ?? DEFAULT_CANCEL_TIMEOUT_MS;
      const executed = this.inFlightExecuted.get(jobId);
      if (executed) {
        const winner = await new Promise<'done' | 'timeout'>((resolve) => {
          const timer = setTimeout(() => resolve('timeout'), graceMs);
          void executed.then(() => {
            clearTimeout(timer);
            resolve('done');
          });
        });
        if (winner === 'timeout') {
          logger.warn('cancel timed out — forcing terminal state', {
            operation: 'job.cancel.timeout',
            durationMs: graceMs,
            jobId,
          });
          try {
            const interrupted = controller.signal.reason instanceof KeepAliveInterruptionError;
            await this.finalizeJob(
              jobId,
              interrupted ? 'failed' : 'cancelled',
              undefined,
              {
                code: interrupted ? JOB_ERROR_CODES.INTERRUPTED : JOB_ERROR_CODES.CANCELLED,
                message: `Cancel timed out after ${graceMs}ms${reason ? ` (reason: ${reason})` : ''}`,
                retryable: false,
              },
              ['running'],
            );
          } finally {
            await this.releaseKeepAliveAfterPump(this.activeKeepAliveLeases.get(jobId));
          }
          return { outcome: 'timed-out' };
        }
      }
      return { outcome: 'cancelled' };
    }

    const snapshot = await this.jobService.getById(jobId);
    if (snapshot && (snapshot.status === 'pending' || snapshot.status === 'delayed')) {
      await this.finalizeJob(
        jobId,
        'cancelled',
        undefined,
        {
          code: JOB_ERROR_CODES.CANCELLED,
          message: reason ?? 'Cancelled by user',
          retryable: false,
        },
        ['pending', 'delayed'],
      );
      return { outcome: 'cancelled' };
    }
    return { outcome: 'not-cancellable' };
  }

  hasPendingStorageWork(): boolean {
    return (
      this.pumpRunning || this.inFlightExecuted.size > 0 || this.pendingTxVerifications.size > 0
    );
  }

  pump(request: PumpRequest): Promise<PumpResult> {
    if (storageMutationGate.isFrozen) return Promise.resolve({ claimed: 0 });
    if (this.disposed) return Promise.resolve({ claimed: 0 });
    if (request.reason === 'cold-start') this.gcRequested = true;
    if (this.pumpRunning) {
      this.pumpDirty = true;
      return this.currentLoop ?? Promise.resolve({ claimed: 0 });
    }
    this.pumpRunning = true;
    this.currentLoop = this.runPumpLoop();
    return this.currentLoop;
  }

  /**
   * Stop dispatch, abort every in-flight handler, then wait (bounded) for the
   * pump and executions to write their terminal rows before `DbService` — a
   * declared dependency, so it stops later — closes SQLite. Rows still
   * `running` when the drain times out are left for the next cold start's
   * recovery.
   */
  protected override async onStop(): Promise<void> {
    this.stopDispatch();

    // Snapshot before awaiting: each task removes itself in its `finally`.
    // Executions resolve *after* `finalizeJob`; the pump covers a claim or
    // recovery transaction already in progress when disposal began.
    const inFlight: Promise<unknown>[] = [...this.inFlightExecuted.values()];
    if (this.currentLoop) inFlight.push(this.currentLoop);
    if (inFlight.length > 0) {
      let drainTimer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        Promise.allSettled(inFlight),
        new Promise<void>((resolve) => {
          drainTimer = setTimeout(resolve, DISPOSE_DRAIN_TIMEOUT_MS);
        }),
      ]);
      clearTimeout(drainTimer);
    }
    // A replacement can reclaim the same row after the drain. From here on,
    // status='running' alone cannot authorize writes from this generation
    // (in-process fence; assumes single-process mobile SQLite access).
    this.executionWritesRetired = true;
  }

  /** Synchronous cancellation also fences a cold-start pump that has not returned yet. */
  private stopDispatch(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.delayedTimer) {
      clearTimeout(this.delayedTimer);
      this.delayedTimer = null;
    }
    for (const handle of this.timeoutHandles.values()) clearTimeout(handle);
    this.timeoutHandles.clear();
    for (const handle of this.timeoutGraceHandles.values()) clearTimeout(handle);
    this.timeoutGraceHandles.clear();
    for (const controller of this.abortControllers.values()) {
      controller.abort(new Error('Job runtime disposed'));
    }

    // Drop resolvers BEFORE draining, not after. The drain lets handlers land
    // their terminal rows, and `finalizeJob` would otherwise resolve `finished`
    // for whichever ones happen to finish inside the window — making the
    // "never settles after dispose()" contract depend on a race. Callers get a
    // deterministic guarantee instead; the ledger is the way to observe
    // outcomes across teardown.
    this.finishedResolvers.clear();
    this.pendingTxVerifications.clear();
    this.continuedTasks.clear();
  }

  private recordContinuedTask(snapshot: JobSnapshot): void {
    const handler = this.handlers.get(snapshot.type);
    if (
      this.disposed ||
      snapshot.status !== 'pending' ||
      snapshot.parentId !== null ||
      handler?.executionClass !== 'user-continued'
    )
      return;
    const labels = handler.continuedProcessing?.(snapshot.input);
    if (labels)
      this.continuedTasks.set(snapshot.id, {
        ...labels,
        completedUnitCount: 0,
        totalUnitCount: 100,
      });
  }

  // -------------------------------------------------------------------------
  // Enqueue internals
  // -------------------------------------------------------------------------

  private prepareEnqueue(type: string, input: unknown, opts: EnqueueOptions): InsertJobRow {
    const handler = this.handlers.get(type);
    if (!handler) {
      throw makeError(JOB_ERROR_CODES.UNKNOWN_TYPE, `No handler registered for type "${type}"`, {
        type,
      });
    }

    const inputForSizing = input === undefined ? null : input;
    const inputJsonLength = JSON.stringify(inputForSizing).length;
    if (inputJsonLength > MAX_INPUT_BYTES) {
      throw makeError(JOB_ERROR_CODES.PAYLOAD_TOO_LARGE, 'Job input payload exceeds 1MB', {
        sizeBytes: inputJsonLength,
        type,
      });
    }
    if (
      opts.maxAttempts !== undefined &&
      (!Number.isInteger(opts.maxAttempts) || opts.maxAttempts < 1)
    ) {
      throw makeError('JOB_INVALID_MAX_ATTEMPTS', 'maxAttempts must be an integer >= 1', {
        maxAttempts: opts.maxAttempts,
      });
    }
    if (opts.timeoutMs !== undefined && (!Number.isInteger(opts.timeoutMs) || opts.timeoutMs < 1)) {
      throw makeError('JOB_INVALID_TIMEOUT_MS', 'timeoutMs must be an integer >= 1', {
        timeoutMs: opts.timeoutMs,
      });
    }

    const now = this.now();
    const scheduledAt = opts.scheduledAt ?? now;
    return {
      attempt: 0,
      cancelRequested: false,
      idempotencyKey: opts.idempotencyKey ?? null,
      input: inputForSizing,
      maxAttempts:
        opts.maxAttempts ??
        handler.defaultRetryPolicy?.maxAttempts ??
        DEFAULT_RETRY_POLICY.maxAttempts,
      metadata: opts.metadata ?? {},
      parentId: opts.parentId ?? null,
      priority: opts.priority ?? 0,
      queue: opts.queue ?? handler.defaultQueue?.(input as never) ?? type,
      scheduledAt,
      status: scheduledAt > now ? 'delayed' : 'pending',
      timeoutMs: opts.timeoutMs ?? handler.defaultTimeoutMs ?? null,
      type,
    };
  }

  private handleFor(snapshot: JobSnapshot): JobHandle {
    const existing = this.finishedResolvers.get(snapshot.id);
    if (existing) return { finished: existing.promise, id: snapshot.id, snapshot };
    if (isTerminalStatus(snapshot.status)) {
      return { finished: Promise.resolve(snapshot), id: snapshot.id, snapshot };
    }
    let resolve!: (value: JobSnapshot) => void;
    const promise = new Promise<JobSnapshot>((res) => {
      resolve = res;
    });
    this.finishedResolvers.set(snapshot.id, { promise, resolve });
    return { finished: promise, id: snapshot.id, snapshot };
  }

  // -------------------------------------------------------------------------
  // Pump
  // -------------------------------------------------------------------------

  private schedulePump(): void {
    void this.pump({ reason: 'enqueue' });
  }

  private async runPumpLoop(): Promise<PumpResult> {
    let claimed = 0;
    try {
      do {
        this.pumpDirty = false;
        claimed += await this.pumpOnce();
      } while (this.pumpDirty && !this.disposed);
    } catch (error) {
      // Disposal fences in-flight writes by throwing; that is shutdown, not failure.
      if (!this.disposed)
        logger.error('pump loop failed', error as Error, { operation: 'job.pump' });
    } finally {
      this.pumpRunning = false;
      this.currentLoop = null;
    }
    return { claimed };
  }

  private async pumpOnce(): Promise<number> {
    await this.ensureRecovered();
    if (this.disposed) return 0;

    await this.dbService.withWriteTx(async (tx) => {
      this.assertNotDisposed();
      await this.verifyPendingTxRows(tx);
      this.assertNotDisposed();
      await this.jobService.promoteDelayedDueTx(tx, this.now());
    });

    let claimedCount = 0;
    while (!this.disposed) {
      const claim = await this.claimNext();
      if (!claim) break;

      if (claim.kind === 'scope-fenced') {
        logger.info('claimNext: scope fenced — cancelling instead of claiming', {
          jobId: claim.jobId,
          scope: `${claim.error.scope.kind}:${claim.error.scope.id}`,
        });
        await this.finalizeJob(
          claim.jobId,
          'cancelled',
          undefined,
          {
            code: JOB_ERROR_CODES.CANCELLED,
            message: claim.error.message,
            retryable: false,
          },
          ['pending'],
        );
        continue;
      }

      claimedCount += 1;
      if (this.disposed || claim.binding.controller.signal.aborted) {
        // The claim transaction began before stop set the flag. Do not let its
        // row escape as `running`. The same path handles a scope invalidation
        // that arrived after registration but before the guarded claim landed.
        await this.finalizeJob(
          claim.row.id,
          'cancelled',
          undefined,
          {
            code: JOB_ERROR_CODES.CANCELLED,
            message:
              toErrorMessage(claim.binding.controller.signal.reason) ??
              'Job runtime disposed before execution',
            retryable: false,
          },
          ['running'],
        );
        claim.binding.release();
        break;
      }
      this.spawnExecute(claim.row, claim.handler, claim.binding);
    }

    if (this.disposed) return claimedCount;
    if (this.gcRequested) {
      this.gcRequested = false;
      await this.runGc();
    }
    await this.armDelayedTimer();
    return claimedCount;
  }

  private async claimNext(): Promise<ClaimResult | null> {
    let prepared: PreparedExecution | undefined;
    try {
      const result = await this.dbService.withWriteTx<ClaimResult | null>(async (tx) => {
        const globalRunning = await this.jobService.countRunningGlobalTx(tx);
        if (globalRunning >= this.globalMaxConcurrency) return null;
        const runningPerQueue = await this.jobService.countRunningPerQueueTx(tx);
        const now = this.now();
        let offset = 0;
        for (;;) {
          const candidates = await this.jobService.getEligiblePendingTx(
            tx,
            now,
            this.dispatchableTypes,
            CLAIM_CANDIDATE_WINDOW,
            offset,
          );
          for (const candidate of candidates) {
            if (this.disposed) return null;
            const handler = this.handlers.get(candidate.type);
            // The SQL filter is derived from the same frozen registry. Keep this
            // defensive check so a malformed test double cannot execute an orphan.
            if (!handler || !DISPATCHABLE_EXECUTION_CLASSES.has(handler.executionClass)) continue;
            if (this.inFlightExecuted.has(candidate.id)) continue;
            const queueCap = handler.defaultConcurrency ?? 1;
            if ((runningPerQueue.get(candidate.queue) ?? 0) >= queueCap) continue;

            // Register before the `pending -> running` write. A delete can fence
            // this resource between any two awaits; claiming first would create a
            // running job invisible to the coordinator's drain.
            let binding: PreparedExecution;
            try {
              binding = this.prepareExecution(handler, candidate);
              prepared = binding;
            } catch (error) {
              if (error instanceof ScopeFencedError) {
                return { error, jobId: candidate.id, kind: 'scope-fenced' };
              }
              throw error;
            }

            try {
              const claimed = await this.jobService.claimPendingByIdTx(tx, candidate.id, now);
              if (claimed) return { binding, handler, kind: 'claimed', row: claimed };
              binding.release();
              prepared = undefined;
            } catch (error) {
              binding.release();
              prepared = undefined;
              throw error;
            }
          }
          if (candidates.length < CLAIM_CANDIDATE_WINDOW) return null;
          offset += candidates.length;
        }
      });
      prepared = undefined;
      return result;
    } catch (error) {
      prepared?.release();
      throw error;
    }
  }

  /** Drop resolvers of enqueueTx rows whose caller transaction rolled back. */
  private async verifyPendingTxRows(tx: Database): Promise<void> {
    if (this.pendingTxVerifications.size === 0) return;
    const ids = [...this.pendingTxVerifications];
    this.pendingTxVerifications.clear();
    for (const id of ids) {
      const row = await this.jobService.getRowByIdTx(tx, id);
      if (!row) {
        this.finishedResolvers.delete(id);
        this.continuedTasks.delete(id);
      }
    }
  }

  private ensureRecovered(): Promise<void> {
    this.recoveryDone ??= this.runRecovery().catch((error) => {
      // Recovery is restartable and every step is fenced; a failure here must
      // not wedge the pump forever.
      if (!this.disposed) {
        logger.error('startup recovery failed', error as Error, { operation: 'job.recover' });
        reportAppFailure(error, { module: 'JobRuntime', operation: 'job.recover' });
      }
    });
    return this.recoveryDone;
  }

  private async runRecovery(): Promise<void> {
    const repo: RecoveryRepo = {
      cancelByIds: (ids, error) =>
        this.dbService.withWriteTx((tx) => {
          this.assertNotDisposed();
          return this.jobService.cancelByIdsTx(tx, ids, error);
        }),
      getActiveByType: (type) => {
        this.assertNotDisposed();
        return this.jobService.getActiveByType(type);
      },
      getStaleActive: () => {
        this.assertNotDisposed();
        return this.jobService.getStaleActive();
      },
      resetToPendingByIds: (ids) =>
        this.dbService.withWriteTx((tx) => {
          this.assertNotDisposed();
          return this.jobService.resetToPendingByIdsTx(tx, ids);
        }),
    };
    try {
      // enqueueTx can launch this detached pump inside its caller's transaction. Let that
      // transaction settle before recovery requests its first independent read.
      if (this.pendingTxVerifications.size > 0) await this.dbService.waitForQueuedWrites();
      const stats = await runStartupRecovery(
        repo,
        this.handlers,
        (jobId) => this.inFlightExecuted.has(jobId) || (this.startupLocalIds?.has(jobId) ?? false),
      );
      if (
        stats.cancelled > 0 ||
        stats.pendingReset > 0 ||
        stats.delayedKept > 0 ||
        stats.singletonKept > 0
      ) {
        logger.info('startup recovery reconciled jobs', { ...stats });
      }
    } finally {
      this.startupLocalIds = null;
    }
  }

  private async runGc(): Promise<void> {
    try {
      await this.dbService.withWriteTx((tx) => {
        this.assertNotDisposed();
        return this.jobService.pruneTerminalOlderThanTx(tx, this.now() - GC_TERMINAL_TTL_MS);
      });
    } catch (error) {
      if (!this.disposed)
        logger.warn('job GC (terminal TTL) failed', error as Error, { operation: 'job.gc.ttl' });
    }
    if (this.disposed) return;
    try {
      await this.dbService.withWriteTx((tx) => {
        this.assertNotDisposed();
        return this.jobService.pruneTerminalKeepLatestPerTypeTx(tx, GC_KEEP_PER_TYPE);
      });
    } catch (error) {
      if (!this.disposed)
        logger.warn('job GC (keep latest per type) failed', error as Error, {
          operation: 'job.gc.keep_latest',
        });
    }
  }

  private async armDelayedTimer(): Promise<void> {
    if (this.disposed) return;
    let earliest: number | null;
    try {
      earliest = await this.jobService.earliestDelayedAt();
    } catch (error) {
      logger.warn('armDelayedTimer: failed to read delayed jobs — retrying', error as Error, {
        operation: 'job.delayed_timer',
        retryMs: DELAYED_TIMER_READ_RETRY_MS,
      });
      if (this.delayedTimer) clearTimeout(this.delayedTimer);
      if (!this.disposed) {
        this.delayedTimer = setTimeout(() => {
          this.delayedTimer = null;
          void this.armDelayedTimer();
        }, DELAYED_TIMER_READ_RETRY_MS);
      }
      return;
    }
    if (this.delayedTimer) {
      clearTimeout(this.delayedTimer);
      this.delayedTimer = null;
    }
    if (earliest === null || this.disposed) return;
    const delay = Math.min(Math.max(earliest - this.now(), 0), MAX_TIMER_DELAY_MS);
    this.delayedTimer = setTimeout(() => {
      this.delayedTimer = null;
      void this.pump({ reason: 'timer' });
    }, delay);
  }

  // -------------------------------------------------------------------------
  // Execution
  // -------------------------------------------------------------------------

  /**
   * Put this execution on the coordinator's registry, if its handler belongs to
   * any deletable resource.
   *
   * `settled` is the execution promise rather than anything `cancel()` returns,
   * because that promise resolves only after the terminal row is written — which
   * is exactly the guarantee a deleting caller is waiting for. A handler that
   * ignores its signal therefore fails the drain and blocks the delete instead
   * of letting it proceed over work still in flight.
   *
   * Throws {@link ScopeFencedError} when the resource is already being deleted.
   */
  private registerScopes(
    handler: JobHandler,
    row: JobRow,
    settled: Promise<void>,
    controller: AbortController,
  ): OperationHandle | undefined {
    const scopes = handler.scopes?.(row.input);
    if (!scopes || scopes.length === 0) return undefined;

    return this.scopes.register({
      // Scope cancellation is a synchronous termination request. Persistence
      // belongs to the execution pipeline below; `settled` covers its terminal
      // write and deliberately does not let a forced public cancel make a
      // stubborn handler look drained.
      cancel: (reason) => controller.abort(new Error(`Job cancelled: ${reason}`)),
      kind: `job.${row.type}`,
      scopes,
      settled,
    });
  }

  private prepareExecution(handler: JobHandler, row: JobRow): PreparedExecution {
    const controller = new AbortController();
    let resolveExecuted!: () => void;
    const executed = new Promise<void>((resolve) => {
      resolveExecuted = resolve;
    });
    const scopeHandle = this.registerScopes(handler, row, executed, controller);
    let released = false;
    const binding: PreparedExecution = {
      controller,
      executed,
      release: () => {
        if (released) return;
        released = true;
        if (this.abortControllers.get(row.id) === controller) {
          this.abortControllers.delete(row.id);
        }
        if (this.inFlightExecuted.get(row.id) === executed) {
          this.inFlightExecuted.delete(row.id);
        }
        this.clearTimeoutGraceHandle(row.id);
        scopeHandle?.release();
        resolveExecuted();
      },
    };
    this.abortControllers.set(row.id, controller);
    this.inFlightExecuted.set(row.id, executed);
    return binding;
  }

  private acquireKeepAliveLease(row: JobRow, handler: JobHandler): KeepAliveLease | undefined {
    if (handler.executionClass !== 'user-continued' || !this.keepAlive) return undefined;

    this.releaseKeepAliveLease(row.id);
    const task = this.continuedTasks.get(row.id);
    this.continuedTasks.delete(row.id);
    const interrupt = async (reason: Error) => {
      // Stop execution before the cancellation-intent write yields. A task
      // denied background time must not start its request while that write waits.
      this.abortControllers.get(row.id)?.abort(reason);
      await this.cancel(row.id, reason.message);
    };
    const sourceLease = task
      ? this.keepAlive.acquire(`job.${row.type}`, interrupt, task)
      : this.keepAlive.acquire(`job.${row.type}`, interrupt);
    let released = false;
    const lease: KeepAliveLease = {
      release: (outcome) => {
        if (released) return;
        released = true;
        if (this.activeKeepAliveLeases.get(row.id) === lease) {
          this.activeKeepAliveLeases.delete(row.id);
        }
        if (outcome) sourceLease.release(outcome);
        else sourceLease.release();
      },
      ...(sourceLease.update
        ? { update: (next: Partial<KeepAliveTask>) => sourceLease.update?.(next) }
        : {}),
    };
    this.activeKeepAliveLeases.set(row.id, lease);
    return lease;
  }

  private releaseKeepAliveLease(jobId: string): void {
    this.activeKeepAliveLeases.get(jobId)?.release();
  }

  private async releaseKeepAliveAfterPump(
    lease: KeepAliveLease | undefined,
    outcome?: 'completed',
  ): Promise<void> {
    if (!lease) return;
    try {
      // Claim queued successors before releasing execution protection:
      // Android cannot restart the service once the app is backgrounded.
      await this.pump({ reason: 'enqueue' });
    } finally {
      if (outcome) lease.release(outcome);
      else lease.release();
    }
  }

  private armTimeoutGrace(
    row: JobRow,
    handler: JobHandler,
    binding: PreparedExecution,
    timeoutError: JobHandlerTimeoutError,
  ): void {
    const graceMs = handler.cancelTimeoutMs ?? DEFAULT_CANCEL_TIMEOUT_MS;
    const handle = setTimeout(() => {
      this.timeoutGraceHandles.delete(row.id);
      if (this.inFlightExecuted.get(row.id) !== binding.executed || this.disposed) return;

      logger.warn('handler timeout grace expired — forcing terminal state', {
        operation: 'job.timeout.grace',
        durationMs: graceMs,
        jobId: row.id,
      });
      void this.finalizeJob(
        row.id,
        'failed',
        undefined,
        {
          code: JOB_ERROR_CODES.HANDLER_TIMEOUT,
          message: `Handler timed out and did not stop within ${graceMs}ms`,
          retryable: true,
        },
        ['running'],
      )
        .catch((error: unknown) => {
          logger.error('failed to force terminal state after handler timeout', error as Error, {
            operation: 'job.timeout.persist',
            jobId: row.id,
            timeout: timeoutError.message,
          });
          reportAppFailure(error, { module: 'JobRuntime', operation: 'job.timeout.persist' });
        })
        .finally(() => this.releaseKeepAliveAfterPump(this.activeKeepAliveLeases.get(row.id)));
    }, graceMs);
    this.timeoutGraceHandles.set(row.id, handle);
  }

  private spawnExecute(row: JobRow, handler: JobHandler, binding: PreparedExecution): void {
    const { controller } = binding;

    const continuedTask = this.continuedTasks.get(row.id);
    const keepAliveLease = this.acquireKeepAliveLease(row, handler);
    let completed = false;

    if (row.timeoutMs !== null && row.timeoutMs > 0) {
      const handle = setTimeout(() => {
        this.timeoutHandles.delete(row.id);
        const timeoutError = new JobHandlerTimeoutError();
        controller.abort(timeoutError);
        this.armTimeoutGrace(row, handler, binding, timeoutError);
      }, row.timeoutMs);
      this.timeoutHandles.set(row.id, handle);
    }

    let currentMetadata: Record<string, unknown> = { ...row.metadata };
    const ctx: JobContext = {
      attempt: row.attempt,
      input: row.input,
      jobId: row.id,
      logger: loggerService.withContext('JobExec', { jobId: row.id, type: row.type }),
      metadata: Object.freeze({ ...currentMetadata }),
      parentId: row.parentId,
      patchMetadata: async (patch) => {
        if (this.executionWritesRetired) return;
        const merged = { ...currentMetadata, ...patch };
        const updated = await this.dbService.withWriteTx((tx) =>
          this.executionWritesRetired
            ? Promise.resolve(0)
            : this.jobService.setMetadataTx(tx, row.id, merged),
        );
        if (this.executionWritesRetired) return;
        if (updated === 0) {
          logger.warn('patchMetadata fenced: job is no longer running', {
            operation: 'job.patch_metadata.fenced',
            jobId: row.id,
          });
        }
        currentMetadata = merged;
      },
      reportProgress: (progress, detail) => {
        this.onProgress(row.id, { detail, progress });
        if (continuedTask && !controller.signal.aborted && Number.isFinite(progress))
          keepAliveLease?.update?.({
            completedUnitCount: Math.max(0, Math.min(99, progress)),
          });
      },
      signal: controller.signal,
    };

    const task = (async () => {
      try {
        const output = await handler.execute(ctx);
        if (this.executionWritesRetired) return;
        // Cancellation wins even when a handler ignored its signal and returned
        // normally. Keeping this fence in the runtime gives every handler the
        // same terminal semantics without requiring feature-local checks.
        if (controller.signal.aborted) {
          throw controller.signal.reason ?? new Error('Job cancelled');
        }
        this.clearTimeoutHandle(row.id);
        completed = await this.finalizeJob(row.id, 'completed', output, null, ['running']);
      } catch (err) {
        if (this.executionWritesRetired) return;
        this.clearTimeoutHandle(row.id);
        // Classification is state-based (abort flag + sentinel reason), never
        // message-text-based.
        const isAbort = controller.signal.aborted;
        const abortReason: unknown = controller.signal.reason;
        const isTimeout = isAbort && abortReason instanceof JobHandlerTimeoutError;
        const interruption =
          abortReason instanceof KeepAliveInterruptionError ? abortReason : undefined;
        const userCancel = isAbort && !isTimeout && !interruption;
        const thrownMessage = err instanceof Error ? err.message : String(err);
        const cancelMessage = abortReason instanceof Error ? abortReason.message : null;
        const error: JobError = interruption
          ? { code: JOB_ERROR_CODES.INTERRUPTED, message: interruption.message, retryable: false }
          : userCancel
            ? {
                code: JOB_ERROR_CODES.CANCELLED,
                message: cancelMessage || thrownMessage || 'Cancelled',
                retryable: false,
              }
            : !isTimeout && err instanceof JobExecutionError
              ? err.error
              : {
                  code: isTimeout ? JOB_ERROR_CODES.HANDLER_TIMEOUT : JOB_ERROR_CODES.HANDLER_THREW,
                  message: thrownMessage,
                  retryable: true,
                };
        const canRetry = !userCancel && error.retryable && row.attempt + 1 < row.maxAttempts;
        if (canRetry) {
          const retryPolicy = handler.defaultRetryPolicy ?? DEFAULT_RETRY_POLICY;
          const backoffMs = computeBackoff(retryPolicy, row.attempt + 1);
          await this.scheduleRetry(row.id, row.attempt + 1, this.now() + backoffMs, error);
        } else {
          if (!userCancel) {
            logger.warn('Job failed terminally', err instanceof Error ? err : undefined, {
              operation: 'job.failed',
              jobId: row.id,
              taskKind: row.type,
              code: error.code,
              retryAttempt: row.attempt,
              retryable: error.retryable,
            });
          }
          await this.finalizeJob(row.id, userCancel ? 'cancelled' : 'failed', undefined, error, [
            'running',
          ]);
        }
      } finally {
        this.clearTimeoutHandle(row.id);
        // Unregister this settled attempt before claiming an immediate retry
        // of the same row; retain only its lease through the queue handoff.
        binding.release();
        await this.releaseKeepAliveAfterPump(keepAliveLease, completed ? 'completed' : undefined);
      }
    })();

    // Hard guarantee: nothing escapes as an unhandled rejection. A leak here
    // leaves the row `running` for the next cold start's recovery.
    task.catch(async (leaked: unknown) => {
      if (this.executionWritesRetired) return;
      logger.error('spawnExecute leaked past the job pipeline', leaked as Error, {
        operation: 'job.execute.leak',
      });
      await this.finalizeJob(
        row.id,
        'failed',
        undefined,
        {
          code: JOB_ERROR_CODES.HANDLER_THREW,
          message: `Internal error leaked past job pipeline: ${leaked instanceof Error ? leaked.message : String(leaked)}`,
          retryable: false,
        },
        ['running'],
      ).catch(() => {});
    });
  }

  // -------------------------------------------------------------------------
  // Settlement
  // -------------------------------------------------------------------------

  /**
   * Side-effect order is load-bearing: terminal write and snapshot in one
   * transaction → resolve `finished` + kick the pump → await onSettled with
   * errors swallowed. True confirms persisted completion for native task success.
   */
  private async finalizeJob(
    jobId: string,
    status: TerminalJobStatus,
    output: unknown | undefined,
    error: JobError | null,
    expectedStatuses: readonly JobStatus[],
  ): Promise<boolean> {
    if (this.executionWritesRetired) return false;
    let terminalResult: Awaited<ReturnType<JobService['setTerminalTx']>> | undefined;
    let txFailed: Error | undefined;
    let retired = false;
    try {
      terminalResult = await this.dbService.withWriteTx((tx) => {
        if (this.executionWritesRetired) {
          retired = true;
          return Promise.resolve({ snapshot: null, updated: false });
        }
        return this.jobService.setTerminalTx(tx, jobId, status, output, error, expectedStatuses);
      });
    } catch (err) {
      if (this.executionWritesRetired) return false;
      txFailed = err as Error;
      logger.error('finalizeJob: terminal write failed — synthesizing snapshot', txFailed, {
        operation: 'job.finalize.persist',
      });
      reportAppFailure(txFailed, { module: 'JobRuntime', operation: 'job.finalize.persist' });
    }
    if (retired) return false;

    const persisted = terminalResult?.snapshot ?? null;

    if (terminalResult && !terminalResult.updated) {
      // Weak fence held: another path finalized (or retried) this row first.
      // Late callbacks release awaiters at most; they never overwrite state.
      if (persisted && isTerminalStatus(persisted.status)) {
        this.continuedTasks.delete(jobId);
        this.resolveFinished(jobId, persisted);
      } else {
        logger.warn('finalizeJob fenced: row is not in an expected state', {
          operation: 'job.finalize.fenced',
          jobId,
          jobStatus: persisted?.status,
        });
      }
      this.schedulePump();
      return persisted?.status === 'completed';
    }

    const snapshot =
      persisted ??
      this.synthesizeFailedSnapshot(
        jobId,
        txFailed ?? new Error('terminal update returned no snapshot'),
      );
    this.resolveFinished(jobId, snapshot);
    this.continuedTasks.delete(jobId);
    this.schedulePump();

    const handler = this.handlers.get(snapshot.type);
    if (handler?.onSettled && persisted && !txFailed) {
      try {
        await handler.onSettled({
          attempt: snapshot.attempt,
          error: snapshot.error,
          input: snapshot.input,
          jobId,
          metadata: snapshot.metadata,
          output: snapshot.output ?? undefined,
          parentId: snapshot.parentId,
          status,
          type: snapshot.type,
        });
      } catch (settledError) {
        logger.warn('handler.onSettled threw — ignoring', settledError as Error, {
          operation: 'job.on_settled',
          jobId,
        });
      }
    }
    return !!persisted && !txFailed && snapshot.status === 'completed';
  }

  private async scheduleRetry(
    jobId: string,
    nextAttempt: number,
    scheduledAt: number,
    error: JobError,
  ): Promise<void> {
    if (this.executionWritesRetired) return;
    let updated = 0;
    let retired = false;
    try {
      updated = await this.dbService.withWriteTx((tx) => {
        if (this.executionWritesRetired) {
          retired = true;
          return Promise.resolve(0);
        }
        return this.jobService.setDelayedRetryTx(tx, jobId, nextAttempt, scheduledAt, error);
      });
    } catch (retryWriteError) {
      if (this.executionWritesRetired) return;
      logger.error(
        'scheduleRetry: persist failed — degrading to terminal failed',
        retryWriteError as Error,
        {
          operation: 'job.retry.persist',
        },
      );
      await this.finalizeJob(
        jobId,
        'failed',
        undefined,
        {
          code: JOB_ERROR_CODES.HANDLER_THREW,
          message: `Retry persist failed: ${
            retryWriteError instanceof Error ? retryWriteError.message : String(retryWriteError)
          }; original: ${error.message}`,
          retryable: true,
        },
        ['running'],
      );
      return;
    }
    if (retired) return;
    if (updated === 0) {
      logger.warn('scheduleRetry fenced: job is no longer running — dropping retry', {
        operation: 'job.retry.fenced',
        jobId,
      });
      return;
    }
    await this.armDelayedTimer();
  }

  private resolveFinished(jobId: string, snapshot: JobSnapshot): void {
    const resolver = this.finishedResolvers.get(jobId);
    if (!resolver) return;
    this.finishedResolvers.delete(jobId);
    resolver.resolve(snapshot);
  }

  /** Unblocks awaiters when the terminal write itself failed; UI-only value. */
  private synthesizeFailedSnapshot(jobId: string, cause: Error): JobSnapshot {
    const nowIso = new Date(this.now()).toISOString();
    return {
      attempt: 0,
      cancelRequested: true,
      cancelRequestedAt: nowIso,
      createdAt: nowIso,
      error: { code: 'JOB_FINALIZE_TX_FAILED', message: cause.message, retryable: true },
      finishedAt: nowIso,
      id: jobId,
      idempotencyKey: null,
      input: null,
      maxAttempts: 1,
      metadata: {},
      output: null,
      parentId: null,
      priority: 0,
      queue: 'unknown',
      scheduledAt: nowIso,
      startedAt: null,
      status: 'failed',
      timeoutMs: null,
      type: 'unknown',
      updatedAt: nowIso,
    };
  }

  private clearTimeoutHandle(jobId: string): void {
    const handle = this.timeoutHandles.get(jobId);
    if (handle !== undefined) {
      clearTimeout(handle);
      this.timeoutHandles.delete(jobId);
    }
  }

  private clearTimeoutGraceHandle(jobId: string): void {
    const handle = this.timeoutGraceHandles.get(jobId);
    if (handle !== undefined) {
      clearTimeout(handle);
      this.timeoutGraceHandles.delete(jobId);
    }
  }

  private assertNotDisposed(): void {
    if (this.disposed) throw new Error('JobRuntime disposed');
  }
}
