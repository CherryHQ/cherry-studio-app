import { Directory, File, Paths } from 'expo-file-system';
import { v4 as uuid } from 'uuid';

import { storageMutationGate } from '@/backend/core/storage/StorageMutationGate';
import { DURABLE_STORAGE_RESOURCES } from '@/backend/data/storage/manifest';
import { storageDirectory } from '@/backend/data/storage/storagePaths';
import {
  AGENT_MEMORY_LIMITS,
  AgentMemoryError,
  type AgentMemoryEntry,
  type CreateAgentMemoryEntryInput,
  type UpdateAgentMemoryEntryInput,
} from '@/shared/contracts/agentMemory';
import { AgentIdSchema } from '@/shared/data/types/agent';
import { detectSensitiveMemoryContent } from '@/shared/utils/sensitiveMemoryContent';

import { parseMemoryEntries, serializeMemoryEntries } from './entryCodec';

export const AGENT_MEMORY_PRIMARY_FILE = 'MEMORY.md';

type Path = readonly string[];

export interface AgentMemoryFileSystem {
  exists(path: Path): boolean;
  readText(path: Path): Promise<string>;
  writeText(path: Path, content: string): Promise<void>;
  copy(from: Path, to: Path): Promise<void>;
  move(from: Path, to: Path): Promise<void>;
  mkdir(path: Path): void;
  remove(path: Path): void;
}

const expoAgentMemoryFileSystem: AgentMemoryFileSystem = {
  exists: (path) => new File(...path).exists,
  readText: (path) => new File(...path).text(),
  writeText: async (path, content) => {
    const file = new File(...path);
    file.parentDirectory.create({ intermediates: true, idempotent: true });
    await file.write(content);
  },
  copy: async (from, to) => {
    const destination = new File(...to);
    destination.parentDirectory.create({ intermediates: true, idempotent: true });
    await new File(...from).copy(destination);
  },
  move: async (from, to) => {
    const destination = new File(...to);
    destination.parentDirectory.create({ intermediates: true, idempotent: true });
    await new File(...from).move(destination, { overwrite: true });
  },
  mkdir: (path) => new Directory(...path).create({ intermediates: true, idempotent: true }),
  remove: (path) => {
    const info = Paths.info(...path);
    if (!info.exists) return;
    if (info.isDirectory) new Directory(...path).delete();
    else new File(...path).delete();
  },
};

function assertValidAgentId(agentId: string): string {
  if (
    !agentId ||
    agentId.includes('/') ||
    agentId.includes('\\') ||
    agentId.includes('..') ||
    agentId.includes(':') ||
    /[\x00-\x1f]/.test(agentId) ||
    !AgentIdSchema.safeParse(agentId).success
  ) {
    throw new AgentMemoryError('invalid-agent-id', `Invalid Agent ID: ${agentId}`);
  }
  return agentId;
}

function normalizeContent(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new AgentMemoryError('invalid-content', 'Memory content cannot be empty.');
  }
  if (trimmed.length > AGENT_MEMORY_LIMITS.maxEntryChars) {
    throw new AgentMemoryError(
      'invalid-content',
      `Memory content exceeds ${AGENT_MEMORY_LIMITS.maxEntryChars} characters.`,
    );
  }
  return trimmed;
}

function sortEntries(entries: readonly AgentMemoryEntry[]): AgentMemoryEntry[] {
  return [...entries].sort((a, b) => {
    if (b.updatedAt !== a.updatedAt) return b.updatedAt - a.updatedAt;
    return a.id.localeCompare(b.id);
  });
}

export class AgentMemoryStore {
  private readonly writes = new Map<string, Promise<unknown>>();
  private readonly listeners = new Set<(agentId: string) => void>();

  constructor(
    private readonly fs: AgentMemoryFileSystem = expoAgentMemoryFileSystem,
    private readonly root: () => Path = () => [
      storageDirectory().uri,
      ...DURABLE_STORAGE_RESOURCES.agentMemory.segments,
    ],
    private readonly now: () => number = () => Date.now(),
  ) {}

  get busy(): boolean {
    return this.writes.size > 0;
  }

  async drain(): Promise<void> {
    while (this.writes.size > 0) {
      await Promise.allSettled([...this.writes.values()]);
    }
  }

  subscribe(listener: (agentId: string) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async listEntries(agentId: string): Promise<AgentMemoryEntry[]> {
    const safeId = assertValidAgentId(agentId);
    return this.readAllEntries(safeId);
  }

  async getEntry(agentId: string, entryId: string): Promise<AgentMemoryEntry | null> {
    const safeId = assertValidAgentId(agentId);
    const entries = await this.readAllEntries(safeId);
    return entries.find((entry) => entry.id === entryId) ?? null;
  }

  async countEntries(agentId: string): Promise<number> {
    const safeId = assertValidAgentId(agentId);
    return (await this.readAllEntries(safeId)).length;
  }

  async createEntry(
    agentId: string,
    input: CreateAgentMemoryEntryInput,
  ): Promise<AgentMemoryEntry> {
    const safeId = assertValidAgentId(agentId);
    const content = normalizeContent(input.content);
    return this.withWriteLock(safeId, async () => {
      const existing = await this.readAllEntries(safeId);
      if (existing.length >= AGENT_MEMORY_LIMITS.maxEntriesPerAgent) {
        throw new AgentMemoryError(
          'invalid-content',
          `This Agent has reached the limit of ${AGENT_MEMORY_LIMITS.maxEntriesPerAgent} memory entries.`,
        );
      }
      const timestamp = this.now();
      const entry: AgentMemoryEntry = {
        id: uuid(),
        content,
        source: input.source ?? { kind: 'manual' },
        createdAt: timestamp,
        updatedAt: timestamp,
        sensitive: detectSensitiveMemoryContent(content).isSensitive,
      };
      await this.writeAllEntries(safeId, [entry, ...existing]);
      this.notify(safeId);
      return entry;
    });
  }

  async updateEntry(
    agentId: string,
    entryId: string,
    input: UpdateAgentMemoryEntryInput,
  ): Promise<AgentMemoryEntry> {
    const safeId = assertValidAgentId(agentId);
    const content = normalizeContent(input.content);
    return this.withWriteLock(safeId, async () => {
      const existing = await this.readAllEntries(safeId);
      const index = existing.findIndex((entry) => entry.id === entryId);
      if (index < 0) {
        throw new AgentMemoryError('entry-not-found', `Memory entry not found: ${entryId}`);
      }
      const current = existing[index]!;
      const updated: AgentMemoryEntry = {
        ...current,
        content,
        updatedAt: Math.max(this.now(), current.updatedAt),
        sensitive: detectSensitiveMemoryContent(content).isSensitive,
      };
      const next = [...existing];
      next[index] = updated;
      await this.writeAllEntries(safeId, next);
      this.notify(safeId);
      return updated;
    });
  }

  async deleteEntry(agentId: string, entryId: string): Promise<{ deleted: boolean }> {
    const safeId = assertValidAgentId(agentId);
    return this.withWriteLock(safeId, async () => {
      const existing = await this.readAllEntries(safeId);
      const next = existing.filter((entry) => entry.id !== entryId);
      if (next.length === existing.length) {
        return { deleted: false };
      }
      await this.writeAllEntries(safeId, next);
      this.notify(safeId);
      return { deleted: true };
    });
  }

  async clearEntries(agentId: string): Promise<{ deletedCount: number }> {
    const safeId = assertValidAgentId(agentId);
    return this.withWriteLock(safeId, async () => {
      const existing = await this.readAllEntries(safeId);
      const agentDir = this.agentDir(safeId);
      this.fs.remove([...agentDir, AGENT_MEMORY_PRIMARY_FILE]);
      this.fs.remove([...agentDir, `${AGENT_MEMORY_PRIMARY_FILE}.previous`]);
      if (existing.length > 0) {
        this.notify(safeId);
      }
      return { deletedCount: existing.length };
    });
  }

  async removeAgentDirectory(agentId: string): Promise<void> {
    const safeId = assertValidAgentId(agentId);
    return this.withWriteLock(safeId, async () => {
      this.fs.remove(this.agentDir(safeId));
      this.notify(safeId);
    });
  }

  private agentDir(agentId: string): Path {
    return [...this.root(), agentId];
  }

  private notify(agentId: string): void {
    for (const listener of this.listeners) {
      listener(agentId);
    }
  }

  private async withWriteLock<T>(agentId: string, operation: () => Promise<T>): Promise<T> {
    storageMutationGate.assertWritable();
    const previous = this.writes.get(agentId) ?? Promise.resolve();
    const current = previous.then(operation, operation);
    this.writes.set(agentId, current);
    try {
      return await current;
    } finally {
      if (this.writes.get(agentId) === current) {
        this.writes.delete(agentId);
      }
    }
  }

  private async readFileWithRecovery(filePath: Path): Promise<AgentMemoryEntry[]> {
    const previousPath = [...filePath.slice(0, -1), `${filePath.at(-1)!}.previous`];
    if (this.fs.exists(filePath)) {
      try {
        const text = await this.fs.readText(filePath);
        const entries = parseMemoryEntries(text);
        if (entries.length > 0 || text.trim().length === 0) {
          return entries;
        }
      } catch {
        // Fall through to .previous recovery below.
      }
    }
    if (this.fs.exists(previousPath)) {
      try {
        const backupText = await this.fs.readText(previousPath);
        return parseMemoryEntries(backupText);
      } catch {
        return [];
      }
    }
    return [];
  }

  private async writeFileAtomically(filePath: Path, content: string): Promise<void> {
    const dirPath = filePath.slice(0, -1);
    const filename = filePath.at(-1)!;
    const tempPath = [...dirPath, `${filename}.tmp.${uuid()}`];
    const previousPath = [...dirPath, `${filename}.previous`];
    this.fs.mkdir(dirPath);
    try {
      await this.fs.writeText(tempPath, content);
      if (this.fs.exists(filePath)) {
        this.fs.remove(previousPath);
        await this.fs.copy(filePath, previousPath);
      }
      await this.fs.move(tempPath, filePath);
      this.fs.remove(previousPath);
    } finally {
      if (this.fs.exists(tempPath)) {
        this.fs.remove(tempPath);
      }
    }
  }

  private async readAllEntries(agentId: string): Promise<AgentMemoryEntry[]> {
    const dir = this.agentDir(agentId);
    return sortEntries(await this.readFileWithRecovery([...dir, AGENT_MEMORY_PRIMARY_FILE]));
  }

  private async writeAllEntries(
    agentId: string,
    entries: readonly AgentMemoryEntry[],
  ): Promise<void> {
    const dir = this.agentDir(agentId);
    const primaryPath = [...dir, AGENT_MEMORY_PRIMARY_FILE];
    if (entries.length === 0) {
      this.fs.remove(primaryPath);
      this.fs.remove([...dir, `${AGENT_MEMORY_PRIMARY_FILE}.previous`]);
      return;
    }
    await this.writeFileAtomically(primaryPath, serializeMemoryEntries(sortEntries(entries)));
  }
}

export const agentMemoryStore = new AgentMemoryStore();
