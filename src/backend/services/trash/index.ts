import { AppState } from 'react-native';

import {
  AppStatePolicy,
  BaseService,
  DependsOn,
  Injectable,
  Phase,
  ServicePhase,
} from '@/backend/core/lifecycle';
import { storageMutationGate } from '@/backend/core/storage/StorageMutationGate';
import type { DbService } from '@/backend/data/db/DbService';
import type { AgentService } from '@/backend/data/services/agent';
import { FileLibraryService } from '@/backend/data/services/fileLibrary';
import { TrashService } from '@/backend/data/services/trash';
import { removeAgentMemory } from '@/backend/services/agentMemory';
import { agentAvatarImages, removeAgentAvatar } from '@/backend/services/agents/agentAvatarStorage';
import { createAgentData } from '@/backend/services/agents/agentData';
import {
  deleteInternalEntryFiles,
  deleteInternalEntryTextCaches,
} from '@/backend/services/file/storage';
import { loggerService } from '@/shared/core/logger/LoggerService';
import type { DeleteAgentResult } from '@/shared/data/api/schemas/agents';
import {
  TRASH_RETENTION_MS,
  type TrashItem,
  type TrashKind,
} from '@/shared/data/api/schemas/trash';
import { agentPolicy } from '@/shared/data/managedPolicy';
import type { FileEntry, FileEntryId } from '@/shared/data/types/file';

export type TrashAgentQuiesce = <T>(
  agentId: string,
  operation: () => Promise<{ result: T; trashedSessionIds: readonly string[] }>,
) => Promise<T>;

export const FOREGROUND_SWEEP_DELAY_MS = 1_500;
export const FOREGROUND_SWEEP_BATCH_SIZE = 20;
const logger = loggerService.withContext('TrashRuntime');

@Injectable('TrashRuntime')
@DependsOn(['DbService'])
@ServicePhase(Phase.PostReady)
@AppStatePolicy('foreground-refresh')
export class TrashRuntime extends BaseService {
  readonly entries: TrashService;
  private readonly files: FileLibraryService;
  private readonly agents: AgentService;
  private quiesceAgent?: TrashAgentQuiesce;
  private pending = 0;
  private stopped = false;
  private isForeground = AppState.currentState === 'active';
  private foregroundEpoch = 0;
  private deferredSweepTimer: ReturnType<typeof setTimeout> | null = null;
  private cancelPendingYield: (() => void) | null = null;
  private tail: Promise<unknown> = Promise.resolve();
  private readonly trashWrites = new Set<Promise<unknown>>();

  constructor(dbService: DbService) {
    super();
    this.entries = new TrashService(dbService);
    this.files = new FileLibraryService(dbService);
    this.agents = createAgentData(dbService);
  }

  configure(ports: { quiesceAgent?: TrashAgentQuiesce }): void {
    this.quiesceAgent = ports.quiesceAgent;
  }

  protected override onInit() {
    this.isForeground = AppState.currentState === 'active';
    this.registerAppStateListener((state) => {
      if (state === 'active') {
        this.isForeground = true;
        this.scheduleForegroundSweep();
      } else {
        this.isForeground = false;
        this.foregroundEpoch += 1;
        this.cancelDeferredSweep();
        this.cancelPendingYield?.();
      }
    });
  }

  protected override onReady() {
    if (this.isForeground) this.scheduleForegroundSweep();
  }

  hasPendingStorageWork() {
    return this.pending > 0 || this.trashWrites.size > 0;
  }

  /** Trash the logical file and retain ownership until its transaction settles. */
  trashFile(entryId: FileEntryId, signal?: AbortSignal) {
    return this.trackTrashWrite(async () => {
      const ids = await this.files.trashFileEntry(entryId, signal);
      return ids.length > 0;
    });
  }

  /** Trash a folder with its active subtree. */
  trashFolder(id: string, signal?: AbortSignal) {
    return this.trackTrashWrite(async () => {
      await this.files.trashFolder(id, signal);
    });
  }

  /** Quiesce live sessions, then move an Agent and its active Sessions to trash together. */
  trashAgent(id: string): Promise<DeleteAgentResult> {
    return this.mutate(async () => {
      const agent = await this.agents.getById(id, { includeDeleted: true });
      if (!agentPolicy(agent).canDelete) {
        await this.agents.delete(id);
      }
      // Verify the Agent is still active before quiescing any historical sessions.
      await this.agents.getById(id);
      if (!this.quiesceAgent) {
        const { deleted } = await this.agents.trash(id);
        return { deleted };
      }
      return this.quiesceAgent(id, async () => {
        const { deleted, trashedSessionIds } = await this.agents.trash(id);
        return { result: { deleted }, trashedSessionIds };
      });
    });
  }

  restore(kind: TrashKind, id: string, signal?: AbortSignal) {
    return this.mutate(async () => {
      if (kind === 'session') {
        await this.entries.restoreSession(id, signal);
        return;
      }
      if (kind === 'agent') {
        await this.entries.restoreAgent(id, signal);
        return;
      }
      await this.files.restore(kind, id, signal);
    });
  }

  delete(kind: TrashKind, id: string) {
    return this.mutate(async () => {
      const purgedEntries = await this.purgeItem(await this.entries.get(kind, id));
      if (purgedEntries !== null) deleteInternalEntryTextCaches(purgedEntries);
    });
  }

  empty() {
    return this.mutate(async () => {
      const failures: unknown[] = [];
      const purgedEntries: FileEntry[] = [];
      try {
        for (const item of await this.entries.candidates()) {
          try {
            const entries = await this.purgeItem(item);
            if (entries !== null) {
              for (const entry of entries) purgedEntries.push(entry);
            }
          } catch (error) {
            failures.push(error);
          }
        }
        if (failures.length)
          throw new AggregateError(failures, 'Some trash items could not be removed');
      } finally {
        deleteInternalEntryTextCaches(purgedEntries);
      }
    });
  }

  sweep(): Promise<void> {
    return this.sweepExpired().then(() => undefined);
  }

  private sweepExpired({
    foregroundOnly = false,
    maxItems,
    yieldBetweenItems = false,
  }: {
    foregroundOnly?: boolean;
    maxItems?: number;
    yieldBetweenItems?: boolean;
  } = {}): Promise<boolean> {
    const epoch = this.foregroundEpoch;
    const shouldStop = () =>
      this.stopped ||
      storageMutationGate.isFrozen ||
      (foregroundOnly && (!this.isForeground || this.foregroundEpoch !== epoch));

    return this.mutate(async () => {
      if (shouldStop()) return false;
      const items = await this.entries.candidates(Date.now() - TRASH_RETENTION_MS, maxItems);
      const purgedEntries: FileEntry[] = [];
      let processed = 0;
      let madeProgress = false;
      try {
        for (const item of items) {
          if (shouldStop()) break;
          if (yieldBetweenItems && processed > 0) {
            await this.yieldToEventLoop();
            if (shouldStop()) break;
          }
          processed += 1;
          try {
            const entries = await this.purgeItem(item);
            if (entries !== null) {
              madeProgress = true;
              for (const entry of entries) purgedEntries.push(entry);
            }
          } catch (error) {
            logger.warn('Failed to remove an expired trash item', error as Error);
          }
        }
      } finally {
        deleteInternalEntryTextCaches(purgedEntries);
      }
      return (
        foregroundOnly &&
        maxItems !== undefined &&
        items.length === maxItems &&
        madeProgress &&
        !shouldStop()
      );
    });
  }

  private scheduleForegroundSweep() {
    if (this.stopped || !this.isForeground || this.deferredSweepTimer !== null) return;
    this.deferredSweepTimer = setTimeout(() => {
      this.deferredSweepTimer = null;
      if (
        this.stopped ||
        !this.isForeground ||
        storageMutationGate.isFrozen ||
        this.hasPendingStorageWork()
      )
        return;
      try {
        const epoch = this.foregroundEpoch;
        void this.sweepExpired({
          foregroundOnly: true,
          maxItems: FOREGROUND_SWEEP_BATCH_SIZE,
          yieldBetweenItems: true,
        })
          .then((hasMore) => {
            if (hasMore && this.foregroundEpoch === epoch) this.scheduleForegroundSweep();
          })
          .catch((error: unknown) => logger.warn('Trash sweep deferred', error as Error));
      } catch (error) {
        logger.warn('Trash sweep deferred', error as Error);
      }
    }, FOREGROUND_SWEEP_DELAY_MS);
  }

  private cancelDeferredSweep() {
    if (this.deferredSweepTimer === null) return;
    clearTimeout(this.deferredSweepTimer);
    this.deferredSweepTimer = null;
  }

  private yieldToEventLoop(): Promise<void> {
    return new Promise((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        this.cancelPendingYield = null;
        resolve();
      };
      const timer = setTimeout(finish, 0);
      this.cancelPendingYield = finish;
    });
  }

  private async purgeItem(item: TrashItem): Promise<FileEntry[] | null> {
    storageMutationGate.assertWritable();
    if (item.kind === 'session') {
      const outcome = await this.entries.purgeSession(item);
      if (!outcome.purged) return null;
      await removeAgentAvatar(
        agentAvatarImages,
        outcome.removedAvatar,
        outcome.removedAvatarAgentId,
      );
      await removeAgentMemory(outcome.removedAvatarAgentId);
      return [];
    }
    if (item.kind === 'agent') {
      const outcome = await this.entries.purgeAgent(item);
      if (!outcome.purged) return null;
      await removeAgentAvatar(
        agentAvatarImages,
        outcome.removedAvatar,
        outcome.removedAvatarAgentId,
      );
      await removeAgentMemory(outcome.removedAvatarAgentId);
      return [];
    }
    const entries = await this.files.purge({ ...item, kind: item.kind });
    if (!entries) return null;
    for (const entry of entries) deleteInternalEntryFiles(entry, { includeTextCache: false });
    return entries;
  }

  private trackTrashWrite<T>(operation: () => Promise<T>): Promise<T> {
    storageMutationGate.assertWritable();
    if (this.stopped) return Promise.reject(new Error('Trash runtime has stopped'));
    // Admit the metadata transaction immediately so a later draft edit cannot
    // overtake deletion. Byte cleanup still uses the serialized mutation tail.
    const result = operation();
    this.trashWrites.add(result);
    return result.finally(() => this.trashWrites.delete(result));
  }

  private mutate<T>(operation: () => Promise<T>): Promise<T> {
    storageMutationGate.assertWritable();
    if (this.stopped) return Promise.reject(new Error('Trash runtime has stopped'));
    this.pending += 1;
    const result = this.tail
      .then(() => {
        storageMutationGate.assertWritable();
        return operation();
      })
      .finally(() => {
        this.pending -= 1;
      });
    this.tail = result.catch(() => {});
    return result;
  }

  protected override async onStop() {
    this.stopped = true;
    this.foregroundEpoch += 1;
    this.cancelDeferredSweep();
    this.cancelPendingYield?.();
    await Promise.allSettled([this.tail, ...this.trashWrites]);
  }

  protected override onDestroy() {
    this.stopped = true;
    this.foregroundEpoch += 1;
    this.cancelDeferredSweep();
    this.cancelPendingYield?.();
  }
}
