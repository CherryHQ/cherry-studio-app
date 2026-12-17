import { Directory, File } from 'expo-file-system';

import { profileRoot } from '@/backend/data/storage/storagePaths';
import { loggerService } from '@/shared/core/logger/LoggerService';
import {
  COORDINATOR_MEMBER_NAME,
  isValidWorkerName,
  type SwarmMember,
  type SwarmRun,
  type SwarmRunStatus,
} from '@/shared/swarm';
import { safeParseJson } from '@/shared/utils/safeParseJson';

import type { SwarmStore, SwarmWorkerContextMatch } from './SwarmStore';

const logger = loggerService.withContext('FileSwarmStore');

export const SWARM_STORAGE_DIRECTORY_NAME = 'swarms';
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
};

function isSafeSwarmId(swarmId: string): boolean {
  return SWARM_FILE_ID_PATTERN.test(swarmId);
}

function validRoster(members: SwarmMember[]): boolean {
  const names = new Set<string>();
  const sessions = new Set<string>();
  for (const member of members) {
    if (!member || typeof member.name !== 'string' || names.has(member.name)) return false;
    names.add(member.name);
    if (member.role === 'coordinator') {
      if (member.name !== COORDINATOR_MEMBER_NAME || member.subagentSessionId) return false;
    } else if (member.role !== 'worker' || !isValidWorkerName(member.name)) return false;
    if (member.subagentSessionId !== undefined) {
      if (
        typeof member.subagentSessionId !== 'string' ||
        !member.subagentSessionId ||
        sessions.has(member.subagentSessionId)
      )
        return false;
      sessions.add(member.subagentSessionId);
    }
    const record = member.delegation;
    if (
      record !== undefined &&
      (!record ||
        !member.subagentSessionId ||
        !member.subagentAnswerId ||
        ![record.originId, record.lastOriginId, record.callId].every(
          (id) => typeof id === 'string' && id.length > 0,
        ))
    )
      return false;
  }
  return names.has(COORDINATOR_MEMBER_NAME);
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
    validRoster(candidate.members) &&
    Array.isArray(candidate.board) &&
    candidate.board.every(
      (message) =>
        message?.swarmId === expectedId &&
        Number.isSafeInteger(message.seq) &&
        typeof message.text === 'string' &&
        Array.isArray(message.mentions) &&
        typeof message.author === 'string' &&
        typeof message.createdAt === 'number' &&
        (message.wakeTargets === undefined || Array.isArray(message.wakeTargets)) &&
        Array.isArray(message.markers) &&
        Array.isArray(message.artifacts),
    ) &&
    (candidate.lifecycle === undefined ||
      (Array.isArray(candidate.lifecycle) &&
        candidate.lifecycle.every(
          (event) =>
            Number.isSafeInteger(event?.seq) &&
            ['resumed', 'stopped', 'failed'].includes(event.kind),
        ))) &&
    Array.isArray(candidate.artifacts) &&
    Array.isArray(candidate.pendingDecisions) &&
    candidate.pendingDecisions.every(
      (item) => typeof item?.id === 'string' && typeof item.memberName === 'string',
    )
  );
}

function parseSnapshotEnvelope(raw: string, expectedId: string): SwarmRun | null {
  const parsed = safeParseJson(raw);
  if (!parsed.ok || !parsed.value || typeof parsed.value !== 'object') return null;
  const envelope = parsed.value as Record<string, unknown>;
  return envelope.schemaVersion === 1 && isSwarmRunRecord(envelope.run, expectedId)
    ? envelope.run
    : null;
}

function encodeSnapshot(run: SwarmRun) {
  const encode = (value: SwarmRun) =>
    JSON.stringify({ schemaVersion: 1, run: value } satisfies SwarmSnapshotEnvelope);
  const encoder = new TextEncoder();
  let payload = encode(run);
  let bytes = encoder.encode(payload).byteLength;
  if (bytes <= MAX_SWARM_SNAPSHOT_BYTES) return { run, payload };

  // Removing a non-final array element also removes exactly one comma. Preserve the
  // newest post and the delegation records even when the roster itself is too big.
  let first = 0;
  while (first < run.board.length - 1 && bytes > MAX_SWARM_SNAPSHOT_BYTES) {
    bytes -= encoder.encode(JSON.stringify(run.board[first++])).byteLength + 1;
  }
  if (bytes > MAX_SWARM_SNAPSHOT_BYTES) throw new Error('Swarm snapshot exceeds 5 MiB.');
  const trimmed = { ...run, board: run.board.slice(first) };
  payload = encode(trimmed);
  return { run: trimmed, payload };
}

/** One recoverable snapshot per conversation, retained until the parent is deleted. */
export class FileSwarmStore implements SwarmStore {
  private readonly runs = new Map<string, SwarmRun>();
  private readonly writeQueues = new Map<string, Promise<void>>();
  private readonly corrupt = new Set<string>();
  private readonly dir: Directory | null;
  private hydrationPromise?: Promise<void>;

  constructor(options: FileSwarmStoreOptions = {}) {
    this.dir =
      options.rootDirectory === undefined
        ? new Directory(profileRoot(), SWARM_STORAGE_DIRECTORY_NAME)
        : options.rootDirectory;
  }

  private ensureHydrated(): Promise<void> {
    return (this.hydrationPromise ??= this.hydrateFromDisk().catch((error: unknown) => {
      this.hydrationPromise = undefined;
      throw error;
    }));
  }

  private async readSnapshot(file: File, id: string): Promise<SwarmRun | null> {
    if (file.size > MAX_SWARM_SNAPSHOT_BYTES) return null;
    return parseSnapshotEnvelope(await file.text(), id);
  }

  private async hydrateFromDisk(): Promise<void> {
    const dir = this.dir;
    if (!dir?.exists) return;
    const ids = new Set<string>();
    for (const entry of dir.list()) {
      if (!(entry instanceof File)) continue;
      const match = /^([a-zA-Z0-9_-]{1,128})\.(?:json|bak)$/.exec(entry.name);
      if (match?.[1]) ids.add(match[1]);
    }
    this.runs.clear();
    this.corrupt.clear();
    for (const id of ids) {
      const primary = new File(dir, `${id}.json`);
      const backup = new File(dir, `${id}.bak`);
      let run = primary.exists ? await this.readSnapshot(primary, id) : null;
      if (!run && backup.exists) {
        run = await this.readSnapshot(backup, id);
        if (run) logger.warn('Recovered Swarm snapshot from backup', { swarmId: id });
      }
      if (run) this.runs.set(id, run);
      else {
        this.corrupt.add(id);
        logger.error('Unreadable Swarm snapshot', new Error('Invalid snapshot'), { swarmId: id });
      }
    }
  }

  private assertReadable(id: string): void {
    if (this.corrupt.has(id)) throw new Error(`Corrupt Swarm snapshot: ${id}`);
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

  private async writeSnapshot(dir: Directory, id: string, payload: string): Promise<void> {
    dir.create({ intermediates: true, idempotent: true });
    const primary = new File(dir, `${id}.json`);
    const backup = new File(dir, `${id}.bak`);
    const temporary = new File(dir, `${id}.json.tmp`);
    try {
      temporary.create({ overwrite: true });
      await temporary.write(payload);
      // Expo may delete the destination before moving. Never rotate an invalid
      // primary over the last readable backup. File.move changes the source URI.
      if (primary.exists) {
        if (await this.readSnapshot(primary, id)) {
          await primary.move(backup, { overwrite: true });
        } else {
          if (!backup.exists || !(await this.readSnapshot(backup, id)))
            throw new Error(`Corrupt Swarm snapshot: ${id}`);
          await primary.move(new File(dir, `${id}.corrupt`), { overwrite: true });
        }
      }
      await temporary.move(new File(dir, `${id}.json`), { overwrite: true });
    } catch (error) {
      if (temporary.exists) temporary.delete();
      throw error;
    }
  }

  private deleteSnapshotFile(dir: Directory, swarmId: string): void {
    for (const suffix of ['json.tmp', 'corrupt', 'bak', 'json']) {
      const file = new File(dir, `${swarmId}.${suffix}`);
      if (file.exists) file.delete();
    }
  }

  async get(swarmId: string): Promise<SwarmRun | null> {
    await this.ensureHydrated();
    this.assertReadable(swarmId);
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
    this.assertReadable(run.id);
    if (!isSwarmRunRecord(run, run.id)) throw new Error('Invalid Swarm snapshot.');
    await this.enqueueWrite(run.id, async () => {
      const snapshot = encodeSnapshot(run);
      if (this.dir) await this.writeSnapshot(this.dir, run.id, snapshot.payload);
      this.runs.set(run.id, snapshot.run);
    });
  }

  async deleteBySession(parentSessionId: string): Promise<void> {
    await this.ensureHydrated();
    const matchingIds = [...this.runs.values()]
      .filter((run) => run.parentSessionId === parentSessionId)
      .map((run) => run.id);
    if (matchingIds.length === 0) return;

    const dir = this.dir;
    await Promise.all(
      matchingIds.map((swarmId) =>
        this.enqueueWrite(swarmId, async () => {
          const current = this.runs.get(swarmId);
          if (!current || current.parentSessionId !== parentSessionId) return;
          if (dir) this.deleteSnapshotFile(dir, swarmId);
          this.runs.delete(swarmId);
        }),
      ),
    );
  }
}
