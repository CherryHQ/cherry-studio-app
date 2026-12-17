import { Directory, File, Paths } from 'expo-file-system';

import { loggerService } from '@/shared/core/logger/LoggerService';
import type { SwarmRun, SwarmRunStatus } from '@/shared/swarm';

import type { SwarmStore, SwarmWorkerContextMatch } from './SwarmStore';

const logger = loggerService.withContext('FileSwarmStore');

export const SWARM_STORAGE_DIRECTORY_NAME = 'swarms';
export const DEFAULT_MAX_RETAINED_FINISHED_SWARMS = 30;
const MAX_SWARM_SNAPSHOT_BYTES = 5 * 1024 * 1024;
const SWARM_FILE_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;
const VALID_RUN_STATUSES = new Set<SwarmRunStatus>(['active', 'completed', 'stopped', 'failed']);

type SwarmSnapshotEnvelope = {
  readonly schemaVersion: 1;
  readonly run: SwarmRun;
};

export type FileSwarmStoreOptions = {
  /**
   * Override the storage directory. Pass `null` to run purely in memory without touching disk
   * (useful in unit tests or host-less environments).
   */
  readonly rootDirectory?: Directory | null;
  /** Maximum number of finished (`completed` / `stopped` / `failed`) runs retained on disk. */
  readonly maxRetainedFinished?: number;
};

function isSafeSwarmId(swarmId: string): boolean {
  return SWARM_FILE_ID_PATTERN.test(swarmId);
}

function isSwarmRunRecord(value: unknown, expectedId: string): value is SwarmRun {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    candidate.id === expectedId &&
    typeof candidate.parentSessionId === 'string' &&
    candidate.parentSessionId.length > 0 &&
    typeof candidate.title === 'string' &&
    typeof candidate.goal === 'string' &&
    typeof candidate.status === 'string' &&
    VALID_RUN_STATUSES.has(candidate.status as SwarmRunStatus) &&
    typeof candidate.nextSeq === 'number' &&
    typeof candidate.maxBoardHistory === 'number' &&
    typeof candidate.createdAt === 'number' &&
    typeof candidate.updatedAt === 'number' &&
    Array.isArray(candidate.members) &&
    Array.isArray(candidate.board) &&
    Array.isArray(candidate.artifacts) &&
    Array.isArray(candidate.pendingDecisions)
  );
}

function parseSnapshotEnvelope(raw: string, expectedId: string): SwarmRun | null {
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object') return null;
  const envelope = parsed as Record<string, unknown>;
  if (envelope.schemaVersion !== 1) return null;
  return isSwarmRunRecord(envelope.run, expectedId) ? envelope.run : null;
}

/**
 * Lightweight, zero-DB-migration Swarm snapshot store backed by per-swarm JSON files
 * under `<documents>/swarms/<swarmId>.json`.
 *
 * - Keeps an in-memory cache hydrated lazily once on first access.
 * - Serializes writes per `swarmId` and writes atomically via `<swarmId>.json.tmp` + `move`.
 * - Bounds disk usage by pruning oldest finished runs beyond `maxRetainedFinished` (never evicting active runs).
 * - Falls back gracefully to in-memory storage if the filesystem root is unavailable.
 */
export class FileSwarmStore implements SwarmStore {
  private readonly configuredRoot: Directory | null | undefined;
  private readonly maxRetainedFinished: number;
  private readonly runs = new Map<string, SwarmRun>();
  private readonly writeQueues = new Map<string, Promise<void>>();
  private resolvedRoot: Directory | null | undefined;
  private hydrated = false;
  private hydrationPromise: Promise<void> | null = null;
  private warnedUnavailableFs = false;

  constructor(options: FileSwarmStoreOptions = {}) {
    this.configuredRoot = options.rootDirectory;
    this.maxRetainedFinished = Math.max(
      0,
      Math.floor(options.maxRetainedFinished ?? DEFAULT_MAX_RETAINED_FINISHED_SWARMS),
    );
  }

  private resolveRootDirectory(): Directory | null {
    if (this.resolvedRoot !== undefined) return this.resolvedRoot;
    if (this.configuredRoot === null) {
      this.resolvedRoot = null;
      return null;
    }
    if (this.configuredRoot !== undefined) {
      this.resolvedRoot = this.configuredRoot;
      return this.resolvedRoot;
    }
    try {
      const documentRoot = Paths.document;
      if (!documentRoot) {
        this.resolvedRoot = null;
        return null;
      }
      this.resolvedRoot = new Directory(documentRoot, SWARM_STORAGE_DIRECTORY_NAME);
      return this.resolvedRoot;
    } catch (error) {
      this.warnFilesystemUnavailable(error);
      this.resolvedRoot = null;
      return null;
    }
  }

  private warnFilesystemUnavailable(error: unknown): void {
    if (this.warnedUnavailableFs) return;
    this.warnedUnavailableFs = true;
    logger.warn('Swarm file storage unavailable; falling back to in-memory cache', error as Error);
  }

  private async ensureHydrated(): Promise<void> {
    if (this.hydrated) return;
    if (!this.hydrationPromise) {
      this.hydrationPromise = this.hydrateFromDisk().finally(() => {
        this.hydrated = true;
        this.hydrationPromise = null;
      });
    }
    await this.hydrationPromise;
  }

  private async hydrateFromDisk(): Promise<void> {
    const dir = this.resolveRootDirectory();
    if (!dir) return;
    try {
      if (!dir.exists) return;
      for (const entry of dir.list()) {
        if (!(entry instanceof File)) continue;
        const name = entry.name;
        if (!name.endsWith('.json')) continue;
        const swarmId = name.slice(0, -'.json'.length);
        if (!isSafeSwarmId(swarmId)) continue;
        if (this.runs.has(swarmId)) continue;
        try {
          if (entry.size > MAX_SWARM_SNAPSHOT_BYTES) {
            logger.warn('Skipping oversized swarm snapshot file', { swarmId, size: entry.size });
            continue;
          }
          const run = parseSnapshotEnvelope(await entry.text(), swarmId);
          if (!run) {
            logger.warn('Skipping malformed swarm snapshot file', { swarmId });
            continue;
          }
          if (!this.runs.has(swarmId)) {
            this.runs.set(swarmId, run);
          }
        } catch (error) {
          logger.warn('Failed to read swarm snapshot file', error as Error, { swarmId });
        }
      }
    } catch (error) {
      this.warnFilesystemUnavailable(error);
    }
  }

  private async enqueueWrite(swarmId: string, operation: () => Promise<void>): Promise<void> {
    const previous = this.writeQueues.get(swarmId) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(operation);
    this.writeQueues.set(swarmId, next);
    try {
      await next;
    } finally {
      if (this.writeQueues.get(swarmId) === next) {
        this.writeQueues.delete(swarmId);
      }
    }
  }

  private async writeSnapshotAtomically(dir: Directory, run: SwarmRun): Promise<void> {
    dir.create({ intermediates: true, idempotent: true });
    const destination = new File(dir, `${run.id}.json`);
    const temporary = new File(dir, `${run.id}.json.tmp`);
    const envelope: SwarmSnapshotEnvelope = { schemaVersion: 1, run };
    const payload = JSON.stringify(envelope);

    try {
      temporary.create({ overwrite: true });
      await temporary.write(payload);
      await temporary.move(destination, { overwrite: true });
    } catch (error) {
      try {
        if (temporary.exists) temporary.delete();
      } catch {
        // Best-effort cleanup of interrupted temp file.
      }
      throw error;
    }
  }

  private deleteSnapshotFile(dir: Directory, swarmId: string): void {
    if (!isSafeSwarmId(swarmId)) return;
    try {
      const target = new File(dir, `${swarmId}.json`);
      if (target.exists) target.delete();
      const temp = new File(dir, `${swarmId}.json.tmp`);
      if (temp.exists) temp.delete();
    } catch (error) {
      logger.warn('Failed to delete swarm snapshot file', error as Error, { swarmId });
    }
  }

  private async pruneOldFinishedRuns(): Promise<void> {
    const settled = [...this.runs.values()]
      .filter((item) => item.status !== 'active')
      .sort(
        (a, b) =>
          b.updatedAt - a.updatedAt || b.createdAt - a.createdAt || a.id.localeCompare(b.id),
      );
    if (settled.length <= this.maxRetainedFinished) return;

    const toPrune = settled.slice(this.maxRetainedFinished);
    const dir = this.resolveRootDirectory();
    await Promise.all(
      toPrune.map((stale) =>
        this.enqueueWrite(stale.id, async () => {
          const current = this.runs.get(stale.id);
          if (!current || current.status === 'active') return;
          this.runs.delete(stale.id);
          if (dir) this.deleteSnapshotFile(dir, stale.id);
        }),
      ),
    );
  }

  async get(swarmId: string): Promise<SwarmRun | null> {
    await this.ensureHydrated();
    return this.runs.get(swarmId) ?? null;
  }

  async listBySession(parentSessionId: string): Promise<SwarmRun[]> {
    await this.ensureHydrated();
    return [...this.runs.values()]
      .filter((run) => run.parentSessionId === parentSessionId)
      .sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt);
  }

  async listActive(): Promise<SwarmRun[]> {
    await this.ensureHydrated();
    return [...this.runs.values()]
      .filter((run) => run.status === 'active')
      .sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt);
  }

  async findWorkerContext(workerSessionId: string): Promise<SwarmWorkerContextMatch | null> {
    await this.ensureHydrated();
    for (const run of this.runs.values()) {
      if (run.status !== 'active') continue;
      const member = run.members.find((item) => item.subagentSessionId === workerSessionId);
      if (member) {
        return {
          swarmId: run.id,
          parentSessionId: run.parentSessionId,
          memberName: member.name,
        };
      }
    }
    return null;
  }

  async saveRun(run: SwarmRun): Promise<void> {
    if (!isSafeSwarmId(run.id)) {
      throw new Error(`Invalid swarm ID "${run.id}" for file snapshot storage.`);
    }
    await this.ensureHydrated();
    await this.enqueueWrite(run.id, async () => {
      this.runs.set(run.id, run);
      const dir = this.resolveRootDirectory();
      if (!dir) return;
      try {
        await this.writeSnapshotAtomically(dir, run);
      } catch (error) {
        logger.warn(
          'Failed to persist swarm snapshot file; retaining in-memory state',
          error as Error,
          {
            swarmId: run.id,
          },
        );
      }
    });

    if (run.status !== 'active') {
      await this.pruneOldFinishedRuns();
    }
  }

  async deleteBySession(parentSessionId: string): Promise<void> {
    await this.ensureHydrated();
    const matchingIds = [...this.runs.values()]
      .filter((run) => run.parentSessionId === parentSessionId)
      .map((run) => run.id);
    if (matchingIds.length === 0) return;

    const dir = this.resolveRootDirectory();
    await Promise.all(
      matchingIds.map((swarmId) =>
        this.enqueueWrite(swarmId, async () => {
          const current = this.runs.get(swarmId);
          if (!current || current.parentSessionId !== parentSessionId) return;
          this.runs.delete(swarmId);
          if (dir) this.deleteSnapshotFile(dir, swarmId);
        }),
      ),
    );
  }
}
