import { DatabaseSync } from 'node:sqlite';

import { Directory, File } from 'expo-file-system';
import { AppState, type AppStateStatus } from 'react-native';

import { SqliteAgentSessionStore } from '@/backend/ai/agent/sessionStore/SqliteAgentSessionStore';
import { storageMutationGate } from '@/backend/core/storage/StorageMutationGate';
import { createTestDb } from '@/backend/data/services/__tests__/_testDb';
import { FileEntryService } from '@/backend/data/services/fileEntry';
import { FileLibraryService } from '@/backend/data/services/fileLibrary';
import { agentAvatarImages } from '@/backend/services/agents/agentAvatarStorage';
import { createAgentData } from '@/backend/services/agents/agentData';
import { resolveFileEntry, rewriteInternalTextEntry } from '@/backend/services/file/storage';
import {
  FOREGROUND_SWEEP_BATCH_SIZE,
  FOREGROUND_SWEEP_DELAY_MS,
  TrashRuntime,
} from '@/backend/services/trash';
import { loggerService } from '@/shared/core/logger/LoggerService';
import { TRASH_RETENTION_MS } from '@/shared/data/api/schemas/trash';

const mockFiles = new Set<string>();
const mockContents = new Map<string, string>();
const mockUnlinkFailures = new Set<string>();
jest.mock('@/backend/data/storage/storagePaths', () => ({
  storageDirectory: () => 'file:///storage',
}));
jest.mock('expo-file-system', () => {
  class Entry {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = parts.map((part) => (typeof part === 'string' ? part : part.uri)).join('/');
    }
    get exists() {
      return mockFiles.has(this.uri);
    }
    get name() {
      return this.uri.split('/').at(-1)!;
    }
    delete() {
      if (mockUnlinkFailures.has(this.uri)) throw new Error('unlink failed');
      mockFiles.delete(this.uri);
      mockContents.delete(this.uri);
    }
    async write(content: string) {
      mockFiles.add(this.uri);
      mockContents.set(this.uri, content);
    }
    async copy(destination: Entry, options?: { overwrite?: boolean }) {
      const content = mockContents.get(this.uri);
      if (content === undefined) throw new Error('File does not exist');
      if (destination.exists && !options?.overwrite) throw new Error('Destination already exists');
      await destination.write(content);
    }
    async move(destination: Entry, options?: { overwrite?: boolean }) {
      const content = mockContents.get(this.uri);
      if (content === undefined) throw new Error('File does not exist');
      if (destination.exists && !options?.overwrite) throw new Error('Destination already exists');
      await destination.write(content);
      this.delete();
      this.uri = destination.uri;
    }
    get size() {
      return new TextEncoder().encode(mockContents.get(this.uri) ?? '').byteLength;
    }
  }
  class Directory extends Entry {
    list() {
      return [...mockFiles]
        .filter((uri) => uri.startsWith(`${this.uri}/`))
        .map((uri) => new Entry(uri));
    }
  }
  return { File: Entry, Directory, Paths: { cache: 'file:///cache' } };
});

const fileId = '00000000-0000-7000-8000-000000000001';
const sourceId = '00000000-0000-7000-8000-000000000002';
const forkId = '00000000-0000-7000-8000-000000000003';
const bytes = `file:///storage/Data/Files/${fileId}.txt`;
const preview = `file:///cache/FilePreviewImages/v1_${fileId}_1.webp`;
const textCacheDirectory = 'file:///cache/PdfText';
const now = 40 * 86_400_000;

let sqlite: DatabaseSync;
let db: ReturnType<typeof createTestDb>;
let runtime: TrashRuntime;
let files: FileEntryService;
let library: FileLibraryService;
let sessions: SqliteAgentSessionStore;

function addTextCache(id: string): string {
  const path = `${textCacheDirectory}/${id}.txt.v4.pdf.en.json`;
  mockFiles.add(textCacheDirectory);
  mockFiles.add(path);
  return path;
}

function seedTrashItems(count: number, deletedAt = now - TRASH_RETENTION_MS - 1): string[] {
  const insertFile = sqlite.prepare(`
    INSERT INTO library_file (id, name, name_key, current_entry_id, created_at, updated_at, deleted_at)
    VALUES (?, ?, ?, ?, 1, 1, ?)
  `);
  const insertEntry = sqlite.prepare(`
    INSERT INTO file_entry (id, library_file_id, filename, media_type, size, created_at, updated_at, deleted_at)
    VALUES (?, ?, ?, 'text/plain', 1, 1, 1, ?)
  `);
  const ids = Array.from(
    { length: count },
    (_, index) => `00000000-0000-7000-8000-${String(index + 100).padStart(12, '0')}`,
  );
  // Insert in reverse so selecting the oldest IDs on a tie requires explicit ordering.
  for (const id of ids.toReversed()) {
    const name = `${id}.txt`;
    insertFile.run(id, name, name, id, deletedAt);
    insertEntry.run(id, id, name, deletedAt);
  }
  return ids;
}

beforeEach(() => {
  jest.spyOn(Date, 'now').mockReturnValue(now);
  mockFiles.clear();
  mockContents.clear();
  mockUnlinkFailures.clear();
  sqlite = new DatabaseSync(':memory:');
  db = createTestDb(sqlite);
  runtime = new TrashRuntime(db.dbService);
  files = new FileEntryService(db.dbService);
  library = new FileLibraryService(db.dbService);
  sessions = new SqliteAgentSessionStore(db.dbService);
  sqlite.exec(`
    INSERT INTO agent (id, name, order_key, created_at, updated_at) VALUES ('agent', 'Chat', 'a0', 1, 1);
    INSERT INTO agent_session (id, agent_id, name, last_activity_at, created_at, updated_at, active_node_id)
    VALUES ('${sourceId}', 'agent', 'Source', 1, 1, 1, 'message');
    INSERT INTO agent_session_message (id, session_id, role, data, status, created_at, updated_at)
    VALUES ('message', '${sourceId}', 'user', '{}', 'success', 1, 1);
    INSERT INTO agent_session (id, agent_id, name, last_activity_at, created_at, updated_at, forked_from_session_id, fork_boundary_message_id)
    VALUES ('${forkId}', 'agent', 'Fork', 1, 1, 1, '${sourceId}', 'boundary');
    INSERT INTO library_file (id, name, name_key, current_entry_id, created_at, updated_at)
    VALUES ('${fileId}', 'notes.txt', 'notes.txt', '${fileId}', 1, 1);
    INSERT INTO file_entry (id, library_file_id, filename, media_type, size, provenance, created_at, updated_at)
    VALUES ('${fileId}', '${fileId}', 'notes.txt', 'text/plain', 123, 'imported', 1, 1);
  `);
  mockFiles.add(bytes);
  mockContents.set(bytes, 'x'.repeat(123));
  mockFiles.add(preview);
});

afterEach(async () => {
  if (!runtime.isStopped && !runtime.isDestroyed) await runtime._doStop();
  sqlite.close();
  jest.restoreAllMocks();
});

test('file trash preserves bytes and previews, hides ordinary reads, and restores the same identity', async () => {
  await expect(runtime.trashFile(fileId)).resolves.toBe(true);
  expect(mockFiles.has(bytes)).toBe(true);
  expect(mockFiles.has(preview)).toBe(true);
  await expect(files.findAvailableByIds([fileId])).resolves.toEqual([]);
  await expect(resolveFileEntry(files, fileId)).resolves.toBeNull();
  expect(await files.findTrashedById(fileId, now)).toMatchObject({ id: fileId });
  expect(await files.findTrashedById(fileId, now - 1)).toBeNull();
  expect((await runtime.entries.list()).items).toEqual([
    {
      id: fileId,
      kind: 'file',
      thumbnailEntryId: fileId,
      title: 'notes.txt',
      deletedAt: now,
      size: 123,
    },
  ]);
  await runtime.restore('file', fileId);
  expect(await files.findTrashedById(fileId, now)).toBeNull();
  expect((await resolveFileEntry(files, fileId))?.uri).toBe(bytes);
  expect(mockFiles.has(preview)).toBe(true);
  expect(await runtime.entries.summary()).toEqual({
    total: 0,
    files: 0,
    fileBytes: 0,
    sessions: 0,
    agents: 0,
  });
});

test('tool trash and restore reject stale links and unapproved owner changes without altering membership', async () => {
  const updatedAt = Date.parse((await sessions.getSession(sourceId))!.updatedAt);
  await expect(
    sessions.trashSession(sourceId, { updatedAt, hasForks: false }),
  ).rejects.toMatchObject({ code: 'CONFLICT' });
  await expect(
    sessions.trashSession(sourceId, { updatedAt: updatedAt - 1, hasForks: true }),
  ).rejects.toMatchObject({ code: 'CONFLICT' });
  expect((await sessions.getSession(forkId))?.forkedFromSessionId).toBe(sourceId);
  await expect(sessions.trashSession(sourceId, { updatedAt, hasForks: true })).resolves.toBe(true);
  await expect(
    runtime.restore('session', sourceId, undefined, { deletedAt: now - 1, restoreOwner: false }),
  ).rejects.toMatchObject({ code: 'CONFLICT' });
  await expect(
    runtime.restore('session', sourceId, undefined, { deletedAt: now, restoreOwner: true }),
  ).rejects.toMatchObject({ code: 'CONFLICT' });
  expect(await sessions.getSession(sourceId)).toBeNull();
  await runtime.restore('session', sourceId, undefined, { deletedAt: now, restoreOwner: false });
  expect(await sessions.getSession(sourceId)).toMatchObject({ id: sourceId });
});

test('session trash hides the session, promotes forks, restores cleanly, and purges messages on permanent delete', async () => {
  await expect(sessions.trashSession(sourceId)).resolves.toBe(true);
  await expect(sessions.trashSession(sourceId)).resolves.toBe(false);
  expect(await sessions.getSession(sourceId)).toBeNull();
  expect(await sessions.listMessages(sourceId)).toEqual([]);
  expect(await sessions.getSession(forkId)).toMatchObject({
    forkedFromSessionId: null,
    forkBoundaryMessageId: null,
  });
  expect((await runtime.entries.list({ filter: 'session' })).items).toEqual([
    {
      id: sourceId,
      kind: 'session',
      thumbnailEntryId: null,
      title: 'Source',
      deletedAt: now,
      size: 0,
      subtitle: 'Chat',
    },
  ]);
  expect(await runtime.entries.summary()).toEqual({
    total: 1,
    files: 0,
    fileBytes: 0,
    sessions: 1,
    agents: 0,
  });
  expect(await files.findById(fileId)).not.toBeNull();
  expect(mockFiles.has(bytes)).toBe(true);

  await runtime.restore('session', sourceId);
  expect(await sessions.getSession(sourceId)).toMatchObject({ id: sourceId, name: 'Source' });
  expect(await sessions.listMessages(sourceId)).toHaveLength(1);
  expect((await runtime.entries.list()).items).toEqual([]);

  await sessions.trashSession(sourceId);
  await runtime.delete('session', sourceId);
  expect((await runtime.entries.list()).items).toEqual([]);
  expect(sqlite.prepare('SELECT count(*) AS count FROM agent_session_message').get()).toEqual({
    count: 0,
  });
  expect(await files.findById(fileId)).not.toBeNull();
  expect(mockFiles.has(bytes)).toBe(true);
});

test('agent trash moves active sessions together, preserves independent trash items, restores group, and cleans up on permanent delete', async () => {
  const agentId = '00000000-0000-4000-8000-0000000000aa';
  const sessionA = '00000000-0000-7000-8000-0000000000a1';
  const sessionB = '00000000-0000-7000-8000-0000000000a2';
  const earlierSession = '00000000-0000-7000-8000-0000000000a3';
  const avatarRef = `agent-avatar-file:${agentId}.00000000-0000-4000-8000-0000000000bb.webp`;
  const removeAvatar = jest.spyOn(agentAvatarImages, 'remove').mockResolvedValue(true);
  const quiesce = jest.fn(async (_id, op) => (await op()).result);
  runtime.configure({ quiesceAgent: quiesce });

  sqlite.exec(`
    INSERT INTO agent (id, name, avatar, order_key, created_at, updated_at)
    VALUES ('${agentId}', 'Writer', '${avatarRef}', 'a1', 1, 1);
    INSERT INTO agent_session (id, agent_id, name, last_activity_at, created_at, updated_at)
    VALUES ('${sessionA}', '${agentId}', 'Main', 10, 1, 1);
    INSERT INTO agent_session (id, agent_id, name, last_activity_at, created_at, updated_at, forked_from_session_id)
    VALUES ('${sessionB}', '${agentId}', 'Branch', 20, 2, 2, '${sessionA}');
    INSERT INTO agent_session (id, agent_id, name, last_activity_at, created_at, updated_at)
    VALUES ('${earlierSession}', '${agentId}', 'Earlier', 5, 1, 1);
  `);

  await sessions.trashSession(earlierSession);
  await expect(runtime.trashAgent(agentId)).resolves.toEqual({ deleted: true });
  expect(quiesce).toHaveBeenCalledTimes(1);
  expect(await sessions.getSession(sessionA)).toBeNull();
  expect(await sessions.getSession(sessionB)).toBeNull();

  expect((await runtime.entries.list({ filter: 'agent' })).items).toEqual([
    {
      id: agentId,
      kind: 'agent',
      thumbnailEntryId: null,
      title: 'Writer',
      deletedAt: now,
      size: 0,
      avatar: avatarRef,
      avatarUri: null,
      sessionCount: 2,
    },
  ]);
  expect((await runtime.entries.list({ filter: 'session' })).items.map((item) => item.id)).toEqual([
    earlierSession,
  ]);
  expect((await runtime.entries.list({ filter: 'files' })).items).toEqual([]);
  expect(await runtime.entries.summary()).toEqual({
    total: 2,
    files: 0,
    fileBytes: 0,
    sessions: 1,
    agents: 1,
  });

  await runtime.restore('agent', agentId);
  expect(await sessions.getSession(sessionA)).toMatchObject({ id: sessionA });
  expect(await sessions.getSession(sessionB)).toMatchObject({
    id: sessionB,
    forkedFromSessionId: sessionA,
  });
  expect(await sessions.getSession(earlierSession)).toBeNull();

  // Restoring an independently-trashed session while its agent is in trash also restores the agent
  // and detaches the agent's other grouped sessions into independent trash entries.
  await runtime.trashAgent(agentId);
  await runtime.restore('session', earlierSession);
  expect(await sessions.getSession(earlierSession)).toMatchObject({ id: earlierSession });
  expect(await sessions.getSession(sessionA)).toBeNull();
  expect((await runtime.entries.list({ filter: 'agent' })).items).toEqual([]);
  expect(
    (await runtime.entries.list({ filter: 'session' })).items.map((item) => item.id).sort(),
  ).toEqual([sessionA, sessionB].sort());

  // Re-trash the agent and permanently delete it: only grouped sessions are purged, while
  // earlier independently trashed sessions survive and retain the Agent as a hidden tombstone
  // until the last independent session is permanently deleted.
  await runtime.trashAgent(agentId);
  await runtime.delete('agent', agentId);
  expect((await runtime.entries.list({ filter: 'agent' })).items).toEqual([]);
  expect(
    (await runtime.entries.list({ filter: 'session' })).items.map((item) => item.id).sort(),
  ).toEqual([sessionA, sessionB].sort());
  expect(removeAvatar).not.toHaveBeenCalled();

  await runtime.delete('session', sessionA);
  expect(removeAvatar).not.toHaveBeenCalled();
  await runtime.delete('session', sessionB);
  expect((await runtime.entries.list()).items).toEqual([]);
  expect(removeAvatar).toHaveBeenCalledWith(`${agentId}.00000000-0000-4000-8000-0000000000bb.webp`);

  // Removing the final (and earliest) local agent records both local_seeded and initial_retired.
  await runtime.trashAgent('agent');
  await runtime.delete('agent', 'agent');
  const agents = createAgentData(db.dbService);
  await expect(agents.hasLocalAgent()).resolves.toBe(true);
  await expect(agents.createInitialAgent({ name: 'Cherry Agent' })).resolves.toBeNull();
  expect(
    sqlite
      .prepare(
        "SELECT key FROM app_state WHERE key IN ('agent.local_seeded', 'agent.initial_retired') ORDER BY key",
      )
      .all(),
  ).toEqual([{ key: 'agent.initial_retired' }, { key: 'agent.local_seeded' }]);
});

test('emptying trash removes mixed files, sessions, and agents and cleans retired tombstones', async () => {
  sqlite.exec(`
    INSERT INTO agent (id, name, order_key, created_at, updated_at, deleted_at, purged_at)
    VALUES ('retired-agent', 'Retired', 'a9', 1, 1, 100, 100);
    INSERT INTO agent_session (id, agent_id, name, last_activity_at, created_at, updated_at)
    VALUES ('retired-session', 'retired-agent', 'Old chat', 5, 1, 1);
  `);
  expect((await runtime.entries.list()).items).toEqual([]);

  await runtime.trashFile(fileId);
  await sessions.trashSession('retired-session');
  await sessions.trashSession(forkId);
  await runtime.trashAgent('agent');
  expect(await runtime.entries.summary()).toEqual({
    total: 4,
    files: 1,
    fileBytes: 123,
    sessions: 2,
    agents: 1,
  });

  await runtime.empty();
  expect(await runtime.entries.summary()).toEqual({
    total: 0,
    files: 0,
    fileBytes: 0,
    sessions: 0,
    agents: 0,
  });
  expect(sqlite.prepare('SELECT id FROM agent').all()).toEqual([]);
  expect(sqlite.prepare('SELECT id FROM agent_session').all()).toEqual([]);
});

test('pagination includes each file when deletion timestamps match', async () => {
  sqlite.exec(`
    INSERT INTO library_file (id, name, name_key, current_entry_id, created_at, updated_at)
    VALUES ('${sourceId}', 'other.txt', 'other.txt', '${sourceId}', 1, 1);
    INSERT INTO file_entry (id, library_file_id, filename, media_type, size, created_at, updated_at)
    VALUES ('${sourceId}', '${sourceId}', 'other.txt', 'text/plain', 5, 1, 1);
  `);
  await runtime.trashFile(fileId);
  await runtime.trashFile(sourceId);
  const first = await runtime.entries.list({ limit: 1 });
  const second = await runtime.entries.list({ limit: 1, cursor: first.nextCursor });
  expect([first.items[0].id, second.items[0].id].sort()).toEqual([fileId, sourceId].sort());
  expect(second.nextCursor).toBeUndefined();
  expect(await runtime.entries.summary()).toEqual({
    total: 2,
    files: 2,
    fileBytes: 128,
    sessions: 0,
    agents: 0,
  });
});

test('automatic removal uses a strict 30-day boundary and deletes file bytes and previews', async () => {
  const cutoff = now - TRASH_RETENTION_MS;
  await runtime.trashFile(fileId);
  sqlite.prepare('UPDATE file_entry SET deleted_at = ? WHERE id = ?').run(cutoff, fileId);
  sqlite.prepare('UPDATE library_file SET deleted_at = ? WHERE id = ?').run(cutoff, fileId);
  await runtime.sweep();
  expect((await runtime.entries.list()).items.map((item) => item.id)).toEqual([fileId]);
  expect(mockFiles.has(bytes)).toBe(true);
  expect(mockFiles.has(preview)).toBe(true);
  sqlite.prepare('UPDATE file_entry SET deleted_at = ? WHERE id = ?').run(cutoff - 1, fileId);
  sqlite.prepare('UPDATE library_file SET deleted_at = ? WHERE id = ?').run(cutoff - 1, fileId);
  await runtime.sweep();
  expect(mockFiles.has(bytes)).toBe(false);
  expect(mockFiles.has(preview)).toBe(false);
  expect((await runtime.entries.list()).items).toEqual([]);
  expect(await sessions.getSession(forkId)).not.toBeNull();
});

test('stale deletion snapshots cannot remove restored records', async () => {
  await runtime.trashFile(fileId);
  const candidates = await runtime.entries.candidates();
  await runtime.restore('file', fileId);
  for (const item of candidates) {
    if (item.kind === 'file' || item.kind === 'folder') {
      expect(await library.purge({ ...item, kind: item.kind })).toBeNull();
    }
  }
  expect(mockFiles.has(bytes)).toBe(true);
});

test('a failed restore leaves membership intact and emptying trash leaves sessions intact', async () => {
  await runtime.trashFile(fileId);
  db.failNextWriteTx(new Error('disk full'));
  await expect(runtime.restore('file', fileId)).rejects.toThrow('disk full');
  expect(await files.findById(fileId)).toBeNull();
  expect(await runtime.entries.summary()).toEqual({
    total: 1,
    files: 1,
    fileBytes: 123,
    sessions: 0,
    agents: 0,
  });
  await runtime.empty();
  expect(await runtime.entries.summary()).toEqual({
    total: 0,
    files: 0,
    fileBytes: 0,
    sessions: 0,
    agents: 0,
  });
  expect(await sessions.listMessages(sourceId)).toHaveLength(1);
  expect(await sessions.getSession(forkId)).not.toBeNull();
});

test('backup freeze prevents trash mutations and cleanup', async () => {
  await runtime.trashFile(fileId);
  const release = storageMutationGate.freeze();
  try {
    expect(() => runtime.empty()).toThrow();
    expect(() => runtime.sweep()).toThrow();
    expect(() => runtime.restore('file', fileId)).toThrow();
    expect(() => runtime.trashFile(fileId)).toThrow();
    expect(() => runtime.trashFolder('folder')).toThrow();
    expect(mockFiles.has(bytes)).toBe(true);
  } finally {
    release();
  }
});

test.each(['file', 'folder'] as const)(
  '%s deletion remains pending through commit and drains before shutdown',
  async (kind) => {
    const folder = await library.createFolder(null, 'Workspace');
    await library.updateFile(fileId, { folderId: folder.id });
    let release!: () => void;
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    const blocking = db.dbService.withWriteTx(async () => barrier);
    const deleting = kind === 'file' ? runtime.trashFile(fileId) : runtime.trashFolder(folder.id);
    expect(runtime.hasPendingStorageWork()).toBe(true);
    const stopping = runtime._doStop();
    try {
      await Promise.resolve();
      expect(runtime.isStopped).toBe(false);
      await expect(runtime.trashFile(fileId)).rejects.toThrow('Trash runtime has stopped');
      await expect(runtime.trashFolder(folder.id)).rejects.toThrow('Trash runtime has stopped');
    } finally {
      release();
      await Promise.all([blocking, deleting, stopping]);
    }
    expect(runtime.isStopped).toBe(true);
    expect(runtime.hasPendingStorageWork()).toBe(false);
    expect(await files.findById(fileId)).toBeNull();
  },
);

test('a queued deletion prevents a later draft edit from changing the recoverable bytes', async () => {
  sqlite.prepare("UPDATE file_entry SET provenance = 'generated' WHERE id = ?").run(fileId);
  let release!: () => void;
  const barrier = new Promise<void>((resolve) => {
    release = resolve;
  });
  const blocking = db.dbService.withWriteTx(async () => barrier);
  const deleting = runtime.trashFile(fileId);
  const editing = expect(
    rewriteInternalTextEntry(files, { id: fileId, data: 'changed' }),
  ).rejects.toThrow('Draft file entry does not exist');
  release();
  await Promise.all([blocking, deleting, editing]);
  await runtime.restore('file', fileId);
  expect(mockContents.get(bytes)).toBe('x'.repeat(123));
  expect(await files.getById(fileId)).toMatchObject({ size: 123, updatedAt: 1 });
});

test('an admitted draft edit commits matching metadata before the queued deletion', async () => {
  sqlite.prepare("UPDATE file_entry SET provenance = 'generated' WHERE id = ?").run(fileId);
  const moving = Promise.withResolvers<void>();
  const finishMove = Promise.withResolvers<void>();
  const move = File.prototype.move;
  jest.spyOn(File.prototype, 'move').mockImplementationOnce(async function (this: File, ...args) {
    moving.resolve();
    await finishMove.promise;
    await move.call(this, ...args);
  });
  const editing = rewriteInternalTextEntry(files, { id: fileId, data: 'changed' });
  await moving.promise;
  const deleting = runtime.trashFile(fileId);
  finishMove.resolve();
  await Promise.all([editing, deleting]);
  await runtime.restore('file', fileId);
  expect(mockContents.get(bytes)).toBe('changed');
  expect(await files.getById(fileId)).toMatchObject({ size: 7, updatedAt: now });
});

test('a failed unlink still removes the entry permanently', async () => {
  await runtime.trashFile(fileId);
  mockUnlinkFailures.add(bytes);
  await runtime.delete('file', fileId);
  expect((await runtime.entries.list()).items).toEqual([]);
  expect(await runtime.entries.summary()).toEqual({
    total: 0,
    files: 0,
    fileBytes: 0,
    sessions: 0,
    agents: 0,
  });
  await expect(runtime.restore('file', fileId)).rejects.toMatchObject({ code: 'NOT_FOUND' });
});

test('a failed deletion commit preserves the recoverable entry and its bytes', async () => {
  await runtime.trashFile(fileId);
  db.failWriteTxCommit(new Error('commit failed'));
  await expect(runtime.delete('file', fileId)).rejects.toThrow('commit failed');
  expect(await runtime.entries.get('file', fileId)).toMatchObject({ id: fileId });
  expect(mockFiles.has(bytes)).toBe(true);
  expect(mockFiles.has(preview)).toBe(true);
  await runtime.restore('file', fileId);
  expect(await files.findById(fileId)).not.toBeNull();
});

test('folder purge removes every version even when one blob cannot be unlinked', async () => {
  const folder = await library.createFolder(null, 'Workspace');
  await library.updateFile(fileId, { folderId: folder.id });
  const next = await files.create({
    id: forkId,
    filename: 'notes.txt',
    mediaType: 'text/plain',
    provenance: 'generated',
    size: 7,
    baseFileEntryId: fileId,
  });
  const nextBytes = `file:///storage/Data/Files/${next.id}.txt`;
  mockFiles.add(nextBytes);
  const textCaches = [addTextCache(fileId), addTextCache(next.id)];
  const list = jest.spyOn(Directory.prototype, 'list');
  await library.trashFolder(folder.id);
  mockUnlinkFailures.add(bytes);

  await runtime.delete('folder', folder.id);
  expect(await library.folder(folder.id)).toBeNull();
  expect(await files.findById(next.id)).toBeNull();
  expect(mockFiles.has(nextBytes)).toBe(false);
  expect(mockFiles.has(bytes)).toBe(true);
  expect(textCaches.map((cache) => mockFiles.has(cache))).toEqual([false, false]);
  expect(list).toHaveBeenCalledTimes(1);
  expect((await runtime.entries.list()).items).toEqual([]);
  expect(await runtime.entries.summary()).toEqual({
    total: 0,
    files: 0,
    fileBytes: 0,
    sessions: 0,
    agents: 0,
  });
});

describe('deferred foreground sweeps', () => {
  let change!: (state: AppStateStatus) => void;
  const remove = jest.fn();
  const originalAppState = AppState.currentState;
  // Nested zero-delay timers advance the fake clock by 1 ms per yield.
  const fullBatchDuration = FOREGROUND_SWEEP_DELAY_MS + FOREGROUND_SWEEP_BATCH_SIZE - 1;

  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['Date'] });
    AppState.currentState = 'active';
    remove.mockClear();
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
      change = listener;
      return { remove };
    });
  });

  afterEach(() => {
    AppState.currentState = originalAppState;
    jest.useRealTimers();
  });

  test('defers startup and foreground reads until the delay and coalesces active events', async () => {
    const candidates = jest.spyOn(runtime.entries, 'candidates');
    await runtime._doInit();
    expect(candidates).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(FOREGROUND_SWEEP_DELAY_MS - 1);
    expect(candidates).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(candidates).toHaveBeenCalledTimes(1);

    change('background');
    change('active');
    expect(candidates).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(FOREGROUND_SWEEP_DELAY_MS - 1);
    change('active');
    expect(candidates).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    expect(candidates).toHaveBeenCalledTimes(2);
    await runtime._doStop();
    expect(remove).toHaveBeenCalledTimes(1);
  });

  test.each(['inactive', 'background', '_doStop', '_doDestroy'] as const)(
    '%s cancels the pending foreground timer',
    async (event) => {
      const candidates = jest.spyOn(runtime.entries, 'candidates');
      await runtime._doInit();
      expect(jest.getTimerCount()).toBe(1);
      if (event === '_doStop' || event === '_doDestroy') await runtime[event]();
      else change(event);
      expect(jest.getTimerCount()).toBe(0);
      await jest.advanceTimersByTimeAsync(FOREGROUND_SWEEP_DELAY_MS);
      expect(candidates).not.toHaveBeenCalled();
    },
  );

  test('drains expired trash in deferred foreground batches with a yield per item and one cache scan per batch', async () => {
    const ids = seedTrashItems(FOREGROUND_SWEEP_BATCH_SIZE + 2);
    const caches = ids.map(addTextCache);
    const list = jest.spyOn(Directory.prototype, 'list');
    await runtime._doInit();

    await jest.advanceTimersByTimeAsync(FOREGROUND_SWEEP_DELAY_MS);
    expect((await runtime.entries.summary()).files).toBe(ids.length - 1);
    expect(list).not.toHaveBeenCalled();
    for (let purged = 2; purged <= FOREGROUND_SWEEP_BATCH_SIZE; purged += 1) {
      await jest.advanceTimersByTimeAsync(1);
      expect((await runtime.entries.summary()).files).toBe(ids.length - purged);
    }

    expect((await runtime.entries.list()).items.map((item) => item.id).sort()).toEqual(
      ids.slice(FOREGROUND_SWEEP_BATCH_SIZE),
    );
    expect(list).toHaveBeenCalledTimes(1);
    expect(caches.filter((path) => mockFiles.has(path))).toEqual(
      caches.slice(FOREGROUND_SWEEP_BATCH_SIZE),
    );
    expect(runtime.hasPendingStorageWork()).toBe(false);
    expect(jest.getTimerCount()).toBe(1);

    await jest.advanceTimersByTimeAsync(FOREGROUND_SWEEP_DELAY_MS - 1);
    expect((await runtime.entries.summary()).files).toBe(2);
    expect(list).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(2);

    expect((await runtime.entries.summary()).files).toBe(0);
    expect(caches.some((path) => mockFiles.has(path))).toBe(false);
    expect(list).toHaveBeenCalledTimes(2);
    expect(jest.getTimerCount()).toBe(0);
  });

  test.each(['inactive', 'background'] as const)(
    '%s cancels a follow-up foreground batch',
    async (state) => {
      const ids = seedTrashItems(FOREGROUND_SWEEP_BATCH_SIZE + 2);
      await runtime._doInit();

      await jest.advanceTimersByTimeAsync(fullBatchDuration);
      expect((await runtime.entries.summary()).files).toBe(2);
      expect(jest.getTimerCount()).toBe(1);

      change(state);
      expect(jest.getTimerCount()).toBe(0);
      await jest.advanceTimersByTimeAsync(FOREGROUND_SWEEP_DELAY_MS);
      expect((await runtime.entries.list()).items.map((item) => item.id).sort()).toEqual(
        ids.slice(FOREGROUND_SWEEP_BATCH_SIZE),
      );
    },
  );

  test.each(['errors', 'stale candidates'] as const)(
    'a full batch with only %s does not schedule another sweep',
    async (outcome) => {
      const ids = seedTrashItems(FOREGROUND_SWEEP_BATCH_SIZE + 2);
      const warn = jest.spyOn(loggerService, 'warn').mockImplementation(() => {});
      const purge = jest.spyOn(FileLibraryService.prototype, 'purge');
      const error = new Error('purge failed');
      if (outcome === 'errors') purge.mockRejectedValue(error);
      else purge.mockResolvedValue(null);
      await runtime._doInit();

      await jest.advanceTimersByTimeAsync(fullBatchDuration);
      expect(purge).toHaveBeenCalledTimes(FOREGROUND_SWEEP_BATCH_SIZE);
      expect((await runtime.entries.summary()).files).toBe(ids.length);
      if (outcome === 'errors') {
        expect(warn).toHaveBeenCalledTimes(FOREGROUND_SWEEP_BATCH_SIZE);
        expect(warn).toHaveBeenCalledWith('Failed to remove an expired trash item', error);
      } else {
        expect(warn).not.toHaveBeenCalled();
      }
      expect(jest.getTimerCount()).toBe(0);
    },
  );

  test('removing empty folders counts as progress toward draining the trash', async () => {
    const insertFolder = sqlite.prepare(`
      INSERT INTO file_folder (id, name, name_key, created_at, updated_at, deleted_at)
      VALUES (?, ?, ?, 1, 1, ?)
    `);
    for (let index = 0; index <= FOREGROUND_SWEEP_BATCH_SIZE; index += 1) {
      const id = `folder-${index}`;
      insertFolder.run(id, id, id, now - TRASH_RETENTION_MS - 1);
    }
    await runtime._doInit();

    await jest.advanceTimersByTimeAsync(fullBatchDuration);
    expect((await runtime.entries.summary()).files).toBe(1);
    expect(jest.getTimerCount()).toBe(1);
    await jest.advanceTimersByTimeAsync(FOREGROUND_SWEEP_DELAY_MS);
    expect((await runtime.entries.summary()).files).toBe(0);
    expect(jest.getTimerCount()).toBe(0);
  });

  test('leaving foreground releases an in-flight yield and manual cleanup drains the trash', async () => {
    const ids = seedTrashItems(FOREGROUND_SWEEP_BATCH_SIZE + 2);
    const caches = ids.map(addTextCache);
    await runtime.trashFile(fileId);
    await runtime._doInit();

    await jest.advanceTimersByTimeAsync(FOREGROUND_SWEEP_DELAY_MS);
    expect((await runtime.entries.summary()).files).toBe(ids.length);
    expect(runtime.hasPendingStorageWork()).toBe(true);
    expect(jest.getTimerCount()).toBe(1);
    change('inactive');
    expect(jest.getTimerCount()).toBe(0);
    change('active');
    await jest.advanceTimersByTimeAsync(0);
    expect(runtime.hasPendingStorageWork()).toBe(false);
    expect((await runtime.entries.summary()).files).toBe(ids.length);
    expect(caches.filter((path) => mockFiles.has(path))).toEqual(caches.slice(1));

    change('background');
    await runtime.sweep();
    expect((await runtime.entries.list()).items.map((item) => item.id)).toEqual([fileId]);
    expect(caches.some((path) => mockFiles.has(path))).toBe(false);
    seedTrashItems(FOREGROUND_SWEEP_BATCH_SIZE + 1, now);
    await runtime.empty();
    expect((await runtime.entries.summary()).files).toBe(0);
  });
});

test('routes TrashService reads through DbService.withRead', async () => {
  const getSqlite = jest.spyOn(db.dbService, 'getSqlite');
  const withRead = jest.spyOn(db.dbService, 'withRead');

  await runtime.entries.list();
  await runtime.entries.summary();
  await runtime.entries.candidates();
  await expect(runtime.entries.get('file', 'missing')).rejects.toThrow();

  expect(withRead).toHaveBeenCalledTimes(4);
  expect(getSqlite).toHaveBeenCalledTimes(4);
});

test('trashAgent skips quiesceAgent when the Agent is already deleted', async () => {
  const quiesceAgent = jest.fn(async (_agentId, operation) => (await operation()).result);
  runtime.configure({ quiesceAgent });
  sqlite.exec(`
    INSERT INTO agent (id, name, order_key, created_at, updated_at, deleted_at, purged_at)
    VALUES ('tombstone-agent', 'Historical', 'a9', 1, 1, 100, 100);
    INSERT INTO agent_session (id, agent_id, last_activity_at, created_at, updated_at)
    VALUES ('historical-session', 'tombstone-agent', 1, 1, 1);
  `);

  await expect(runtime.trashAgent('tombstone-agent')).rejects.toMatchObject({
    code: 'NOT_FOUND',
  });
  expect(quiesceAgent).not.toHaveBeenCalled();
});

test('private subagent sessions follow their owner through trash, restore, and permanent deletion without appearing in trash', async () => {
  const parentId = '00000000-0000-7000-8000-000000000101';
  const subagentId = '00000000-0000-7000-8000-000000000102';
  sqlite.exec(`
    INSERT INTO agent_session (id, agent_id, name, last_activity_at, created_at, updated_at)
    VALUES ('${parentId}', 'agent', 'Parent chat', 100, 1, 1);
    INSERT INTO agent_session (id, agent_id, owner_session_id, spawn_tool_call_id, name, last_activity_at, created_at, updated_at)
    VALUES ('${subagentId}', 'agent', '${parentId}', 'call-1', 'Private worker', 100, 1, 1);
  `);

  expect(await sessions.trashSession(parentId)).toBe(true);
  expect(await sessions.getSession(parentId)).toBeNull();
  expect(await sessions.getSession(subagentId)).toBeNull();
  expect((await runtime.entries.list()).items.map(({ kind, id }) => ({ kind, id }))).toEqual([
    { kind: 'session', id: parentId },
  ]);
  expect(await runtime.entries.summary()).toEqual({
    total: 1,
    files: 0,
    fileBytes: 0,
    sessions: 1,
    agents: 0,
  });
  await expect(runtime.restore('session', subagentId)).rejects.toMatchObject({ code: 'NOT_FOUND' });

  await runtime.restore('session', parentId);
  expect(await sessions.getSession(parentId)).toMatchObject({ id: parentId });
  expect(await sessions.getSession(subagentId)).toMatchObject({ id: subagentId });

  expect(await sessions.trashSession(parentId)).toBe(true);
  await runtime.delete('session', parentId);
  expect(
    sqlite.prepare('SELECT id FROM agent_session WHERE id IN (?, ?)').all(parentId, subagentId),
  ).toEqual([]);
});

test('trashAgent serializes ahead of restore so cleanup finishes before the Agent is restored', async () => {
  sqlite.exec(`
    INSERT INTO agent (id, name, order_key, created_at, updated_at)
    VALUES ('slow-agent', 'Slow cleanup', 'a8', 1, 1);
  `);
  const order: string[] = [];
  let releaseCleanup!: () => void;
  const cleanupGate = new Promise<void>((resolve) => {
    releaseCleanup = resolve;
  });
  let operationCommitted!: () => void;
  const committed = new Promise<void>((resolve) => {
    operationCommitted = resolve;
  });
  runtime.configure({
    quiesceAgent: async (_agentId, operation) => {
      const { result } = await operation();
      order.push('trashed');
      operationCommitted();
      await cleanupGate;
      order.push('cleanup-done');
      return result;
    },
  });

  const trashing = runtime.trashAgent('slow-agent');
  await committed;
  const restoring = runtime.restore('agent', 'slow-agent').then(() => {
    order.push('restored');
  });
  await Promise.resolve();
  expect(order).toEqual(['trashed']);

  releaseCleanup();
  await Promise.all([trashing, restoring]);
  expect(order).toEqual(['trashed', 'cleanup-done', 'restored']);
});
