import { DatabaseSync } from 'node:sqlite';

import { copyAsync } from 'expo-file-system/legacy';

import type { PreferenceService } from '@/backend/data/preference';
import { createTestDb } from '@/backend/data/services/__tests__/_testDb';
import { downloadFile, FileDownloadError } from '@/backend/services/download';
import { importManagedFile } from '@/backend/services/file/importFile';
import { ConversationImportError } from '@/shared/contracts/conversationImport';
import { installLogWriter, type LogRecord } from '@/shared/core/logger/LoggerService';
import { FileEntrySchema } from '@/shared/data/types/file';

import { ConversationImportRuntime } from '..';
import { defaultDownloadRetryDelayMs } from '../deepseekDownload';

const mockConversations = new Map<string, unknown>();
const mockArchiveFiles = new Map<string, string>();
let mockUnpackResult:
  | {
      conversations: { id: string; insertedAt?: number; updatedAt?: number }[];
      files: Map<string, string>;
      archivePrefix: string;
      jsonFiles: string[];
      unreadableFiles: number;
    }
  | undefined;
const mockDeleteStaging = jest.fn();
jest.mock('expo-file-system/legacy', () => ({ copyAsync: jest.fn() }));
jest.mock('expo-file-system', () => {
  class Entry {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = parts.map((part) => (typeof part === 'string' ? part : part.uri)).join('/');
    }
    get exists() {
      return true;
    }
    get size() {
      return this.bytes.length;
    }
    get bytes() {
      return new TextEncoder().encode(JSON.stringify(mockConversations.get(this.uri) ?? {}));
    }
    open() {
      const bytes = this.bytes;
      return {
        offset: 0,
        readBytesSync(length: number) {
          return bytes.slice(this.offset, this.offset + length);
        },
        close() {},
      };
    }
    async copy(target: Entry) {
      mockConversations.set(target.uri, mockConversations.get(this.uri));
    }
    create() {}
    delete() {
      mockDeleteStaging();
    }
  }
  return {
    File: Entry,
    Directory: Entry,
    FileMode: { ReadOnly: 'r' },
    Paths: { cache: 'file:///cache', availableDiskSpace: Number.MAX_SAFE_INTEGER },
  };
});
jest.mock('@/backend/services/download', () => ({
  ...jest.requireActual('@/backend/services/download'),
  downloadFile: jest.fn(async () => 'file:///cache/export.zip'),
}));
jest.mock('@/backend/services/file/storage', () => ({
  discardInternalEntries: jest.fn(async () => {}),
}));
jest.mock('@/backend/services/file/importFile', () => ({ importManagedFile: jest.fn() }));
jest.mock('../importArchive', () => ({
  ...jest.requireActual('../importArchive'),
  readDeepseekImageMediaType: () => 'image/png',
  readDeepseekJson: async (file: { uri: string }) => {
    const entry = mockConversations.get(file.uri);
    if (entry instanceof Error) throw entry;
    return entry;
  },
  unpackArchive: async () =>
    mockUnpackResult ?? {
      conversations: ['first', 'second'].map((id) => ({ id, insertedAt: 1, updatedAt: 2 })),
      files: mockArchiveFiles,
      archivePrefix: '',
      jsonFiles: [],
      unreadableFiles: 0,
    },
}));

const url =
  'https://deepseek-chat-history-exports-prod.obs.cn-east-3.myhuaweicloud.com/00000000-0000-4000-8000-000000000001.zip?response-content-disposition=attachment%3B%20filename%3Ddeepseek_data-2026-11-17.zip&Expires=4102444800&AccessKeyId=EXAMPLE&Signature=example%3D';
let sqlite: DatabaseSync;
let db: ReturnType<typeof createTestDb>;
let importer: ConversationImportRuntime;
let logs: LogRecord[];
let stopLogging: () => void;

beforeEach(() => {
  jest.clearAllMocks();
  logs = [];
  stopLogging = installLogWriter((record) => {
    if (record.module === 'ConversationImport') logs.push(record);
  });
  mockUnpackResult = undefined;
  jest.mocked(downloadFile).mockReset().mockResolvedValue('file:///cache/export.zip');
  jest.mocked(importManagedFile).mockReset();
  mockArchiveFiles.clear();
  sqlite = new DatabaseSync(':memory:');
  db = createTestDb(sqlite);
  importer = new ConversationImportRuntime(
    db.dbService,
    {
      get: async () => null,
    } as unknown as PreferenceService,
    { retryDelayMs: () => 0 },
  );
  sqlite.exec(
    "INSERT INTO agent (id, name, order_key, created_at, updated_at) VALUES ('existing', 'Existing', 'a0', 1, 1)",
  );
  mockConversations.clear();
  for (const id of ['first', 'second']) {
    const path = `chat_sessions/${id}.json`;
    mockArchiveFiles.set(path, path);
    mockConversations.set(path, {
      id,
      title: id,
      current_message_id: 2,
      inserted_at: '2026-11-01T00:00:00Z',
      messages: [
        {
          id: 1,
          parent_id: null,
          role: 'USER',
          status: 'FINISHED',
          inserted_at: '2026-11-01T00:00:00Z',
          fragments: [{ type: 'REQUEST', content: `Question ${id}` }],
        },
        {
          id: 2,
          parent_id: 1,
          role: 'ASSISTANT',
          status: 'FINISHED',
          inserted_at: '2026-11-01T00:00:01Z',
          fragments: [{ type: 'RESPONSE', content: `Answer ${id}` }],
        },
      ],
    });
  }
});
afterEach(async () => {
  stopLogging();
  await importer.dispose();
  sqlite.close();
});

test('creates one new DeepSeek agent and assigns every conversation while preserving existing agents', async () => {
  const result = await importer.importFromUrl(url, {
    signal: new AbortController().signal,
    onProgress: () => {},
  });
  expect(result).toMatchObject({
    sessions: 2,
    messages: 4,
    missingAttachments: 0,
    skippedConversations: 0,
  });
  expect(sqlite.prepare('SELECT id, name, avatar FROM agent ORDER BY name').all()).toEqual([
    { id: result.agentId, name: 'DeepSeek', avatar: 'builtin:deepseek' },
    { id: 'existing', name: 'Existing', avatar: null },
  ]);
  expect(sqlite.prepare('SELECT DISTINCT agent_id FROM agent_session').all()).toEqual([
    { agent_id: result.agentId },
  ]);
  expect(sqlite.prepare('SELECT count(*) AS count FROM agent_session_message').get()).toEqual({
    count: 4,
  });
  expect(sqlite.prepare('SELECT last_pos FROM agent_session').all()).toEqual([
    { last_pos: 2 },
    { last_pos: 2 },
  ]);
  expect(
    sqlite
      .prepare(`
    SELECT answer.pos, question.pos AS question_pos FROM agent_session_message AS answer
    JOIN agent_session_message AS question ON question.id = answer.reply_id AND question.session_id = answer.session_id
    WHERE answer.role = 'assistant' AND question.role = 'user'
  `)
      .all(),
  ).toEqual([
    { pos: 2, question_pos: 1 },
    { pos: 2, question_pos: 1 },
  ]);
  expect(sqlite.prepare('SELECT DISTINCT data FROM agent_session_message').all()).toEqual([
    { data: '{}' },
  ]);
  expect(
    sqlite
      .prepare(`SELECT count(*) AS count FROM agent_session_message_part AS part
    JOIN agent_session_message AS message ON message.id = part.message_id
    WHERE part.session_id = message.session_id AND part.type = 'text' AND part.seq = 0`)
      .get(),
  ).toEqual({ count: 4 });
  expect(sqlite.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  const second = await importer.importFromUrl(url, {
    signal: new AbortController().signal,
    onProgress: () => {},
  });
  expect(second.agentId).not.toBe(result.agentId);
  expect(sqlite.prepare('SELECT avatar FROM agent WHERE id = ?').get(second.agentId)).toEqual({
    avatar: 'builtin:deepseek',
  });
  expect(sqlite.prepare('SELECT count(*) AS count FROM agent').get()).toEqual({ count: 3 });
});

test('imports a mixed archive without letting an empty conversation block other messages', async () => {
  mockConversations.set('chat_sessions/first.json', {
    id: 'first',
    title: 'Empty conversation',
    current_message_id: 0,
    inserted_at: '2026-11-01T00:00:00Z',
    messages: [],
  });
  const result = await importer.importFromUrl(url, {
    signal: new AbortController().signal,
    onProgress: () => {},
  });
  expect(result).toMatchObject({ sessions: 2, messages: 2 });
  expect(
    sqlite
      .prepare('SELECT active_node_id FROM agent_session WHERE name = ?')
      .get('Empty conversation'),
  ).toEqual({ active_node_id: null });
  expect(sqlite.prepare('SELECT count(*) AS count FROM agent_session_message').get()).toEqual({
    count: 2,
  });
});

test.each([
  undefined,
  'not json',
  { messages: 'not a list' },
  { messages: [{ id: 'bad', role: 'USER' }] },
  { messages: [{ id: 2, parent_id: 1, role: 'ASSISTANT' }] },
])('skips an unreadable conversation %p and imports the rest', async (content) => {
  mockConversations.set('chat_sessions/first.json', content);
  const result = await importer.importFromUrl(url, {
    signal: new AbortController().signal,
    onProgress: () => {},
  });
  expect(result).toMatchObject({ sessions: 1, skippedConversations: 1, messages: 2 });
  expect(logs).toEqual([
    expect.objectContaining({
      level: 'info',
      message: 'Conversation import',
      operation: 'deepseek',
      outcome: 'completed',
      durationMs: expect.any(Number),
    }),
  ]);
  expect(sqlite.prepare('SELECT count(*) AS count FROM agent_session_message').get()).toEqual({
    count: 2,
  });
});

test('counts a failed ZIP entry as skipped and counts only the messages that were saved', async () => {
  mockArchiveFiles.delete('chat_sessions/first.json');
  const second = mockConversations.get('chat_sessions/second.json') as { messages: unknown[] };
  second.messages.unshift({ id: 0, parent_id: null, role: 'ASSISTANT' });

  const result = await importer.importFromUrl(url, {
    signal: new AbortController().signal,
    onProgress: () => {},
  });

  expect(result).toMatchObject({ sessions: 1, skippedConversations: 1, messages: 2 });
  expect(sqlite.prepare('SELECT name FROM agent_session').all()).toEqual([{ name: 'second' }]);
});

test('rejects an archive with no readable conversation without creating an agent', async () => {
  mockConversations.clear();
  await expect(
    importer.importFromUrl(url, { signal: new AbortController().signal, onProgress: () => {} }),
  ).rejects.toMatchObject({ code: 'invalid' });
  expect(sqlite.prepare('SELECT count(*) AS count FROM agent').get()).toEqual({ count: 1 });
});

test('rejects an entirely empty archive without creating an imported agent', async () => {
  for (const id of ['first', 'second'])
    mockConversations.set(`chat_sessions/${id}.json`, {
      id,
      title: id,
      current_message_id: 0,
      inserted_at: '2026-11-01T00:00:00Z',
      messages: [],
    });
  await expect(
    importer.importFromUrl(url, { signal: new AbortController().signal, onProgress: () => {} }),
  ).rejects.toMatchObject({ code: 'empty' });
  expect(sqlite.prepare('SELECT count(*) AS count FROM agent').get()).toEqual({ count: 1 });
  expect(sqlite.prepare('SELECT count(*) AS count FROM agent_session').get()).toEqual({ count: 0 });
});

test.each(['scan', 'photo.txt', 'photo.PNG'])(
  'imports a present image named %s and stores its canonical file metadata',
  async (filename) => {
    const path = `chat_sessions/first_files/image_${filename}`;
    mockArchiveFiles.set(path, path);
    mockConversations.set('chat_sessions/first.json', {
      id: 'first',
      title: 'Image conversation',
      current_message_id: 1,
      inserted_at: '2026-11-01T00:00:00Z',
      messages: [
        {
          id: 1,
          parent_id: null,
          role: 'USER',
          status: 'FINISHED',
          inserted_at: '2026-11-01T00:00:00Z',
          fragments: [
            {
              type: 'FILE',
              files: [{ id: 'image', file_name: filename, is_image: true, export_path: path }],
            },
          ],
        },
      ],
    });
    const entry = FileEntrySchema.parse({
      id: '00000000-0000-4000-8000-000000000001',
      filename: 'scan.jpg',
      mediaType: 'image/jpeg',
      size: 700_000,
      provenance: 'imported',
      createdAt: 1,
      updatedAt: 1,
    });
    jest.mocked(importManagedFile).mockResolvedValue(entry);
    const result = await importer.importFromUrl(url, {
      signal: new AbortController().signal,
      onProgress: () => {},
    });
    expect(result).toMatchObject({ sessions: 2, messages: 3, missingAttachments: 0 });
    expect(importManagedFile).toHaveBeenCalledWith(
      expect.anything(),
      { uri: path, name: filename, mediaType: 'image/png' },
      expect.anything(),
    );
    const parts = sqlite
      .prepare("SELECT payload FROM agent_session_message_part WHERE type = 'file'")
      .all()
      .map(({ payload }) => JSON.parse(payload as string));
    expect(parts).toEqual([
      expect.objectContaining({
        type: 'file',
        fileEntryId: entry.id,
        filename: entry.filename,
        mediaType: entry.mediaType,
      }),
    ]);
  },
);

test('an image that cannot be imported becomes a missing attachment instead of failing', async () => {
  const path = 'elsewhere/photo.png';
  mockArchiveFiles.set(path, path);
  const conversation = mockConversations.get('chat_sessions/first.json') as {
    messages: { fragments: unknown[] }[];
  };
  conversation.messages[0].fragments.push({
    type: 'FILE',
    files: [{ id: 'image', file_name: 'a/b.png', is_image: true, export_path: path }],
  });
  jest.mocked(importManagedFile).mockRejectedValue(new Error('decode failed'));
  const result = await importer.importFromUrl(url, {
    signal: new AbortController().signal,
    onProgress: () => {},
  });
  expect(importManagedFile).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ uri: path, name: 'a_b.png' }),
    expect.anything(),
  );
  expect(result).toMatchObject({ sessions: 2, missingAttachments: 1 });
});

test('a failed commit rolls back the new agent and all conversations', async () => {
  db.failWriteTxCommit(new Error('disk failure'));
  await expect(
    importer.importFromUrl(url, { signal: new AbortController().signal, onProgress: () => {} }),
  ).rejects.toMatchObject({ code: 'failed' });
  expect(sqlite.prepare('SELECT count(*) AS count FROM agent').get()).toEqual({ count: 1 });
  expect(sqlite.prepare('SELECT count(*) AS count FROM agent_session').get()).toEqual({ count: 0 });
  expect(sqlite.prepare('SELECT count(*) AS count FROM agent_session_message').get()).toEqual({
    count: 0,
  });
  expect(mockDeleteStaging).toHaveBeenCalled();
});

test('cancelling between conversations rolls back imported rows', async () => {
  const controller = new AbortController();
  await expect(
    importer.importFromUrl(url, {
      signal: controller.signal,
      onProgress: (progress) => {
        if (progress.phase === 'importing' && progress.completed === 1) controller.abort();
      },
    }),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(logs).toEqual([
    expect.objectContaining({
      level: 'info',
      outcome: 'cancelled',
      durationMs: expect.any(Number),
    }),
  ]);
  expect(sqlite.prepare('SELECT count(*) AS count FROM agent').get()).toEqual({ count: 1 });
  expect(sqlite.prepare('SELECT count(*) AS count FROM agent_session').get()).toEqual({ count: 0 });
  expect(importer.hasPendingStorageWork()).toBe(false);
});

test.each([
  ['http://example.com/data.zip', 'invalid-link'],
  ['https://user:pass@example.com/data.zip', 'invalid-link'],
  ['https://chat.deepseek.com/', 'invalid-link'],
  ['https://chat.deepseek.com/share/example', 'share-link'],
  ['https://chat.deepseek.com/a/chat/s/example', 'share-link'],
])('rejected links never start a download or create an agent (%s)', async (link, code) => {
  await expect(
    importer.importFromUrl(link, {
      signal: new AbortController().signal,
      onProgress: () => {},
    }),
  ).rejects.toMatchObject({ code });
  expect(downloadFile).not.toHaveBeenCalled();
  expect(sqlite.prepare('SELECT count(*) AS count FROM agent').get()).toEqual({ count: 1 });
});

test('retries HTTP 429 downloads with Retry-After and succeeds when a later attempt passes', async () => {
  const delays: { attempt: number; retryAfterMs?: number }[] = [];
  const retryingImporter = new ConversationImportRuntime(
    db.dbService,
    { get: async () => null } as unknown as PreferenceService,
    {
      retryDelayMs: (attempt, retryAfterMs) => {
        delays.push({ attempt, retryAfterMs });
        return 0;
      },
    },
  );
  jest
    .mocked(downloadFile)
    .mockRejectedValueOnce(new FileDownloadError('download', 429, undefined, 2_000))
    .mockResolvedValueOnce('file:///cache/export.zip');
  try {
    const result = await retryingImporter.importFromUrl(url, {
      signal: new AbortController().signal,
      onProgress: () => {},
    });
    expect(result).toMatchObject({ sessions: 2, messages: 4 });
    expect(downloadFile).toHaveBeenCalledTimes(2);
    expect(delays).toEqual([{ attempt: 0, retryAfterMs: 2_000 }]);
  } finally {
    await retryingImporter.dispose();
  }
});

test('reports rate-limited when HTTP 429 persists across download retries', async () => {
  jest
    .mocked(downloadFile)
    .mockRejectedValue(new FileDownloadError('download', 429, undefined, 1_000));
  await expect(
    importer.importFromUrl(url, { signal: new AbortController().signal, onProgress: () => {} }),
  ).rejects.toMatchObject({ code: 'download', reasonCode: 'rate-limited' });
  expect(downloadFile).toHaveBeenCalledTimes(3);
});

test.each([
  ['oversized', 'too-large'],
  ['disk-space', 'disk-space'],
] as const)('maps download %s failures to %s', async (reason, expectedCode) => {
  jest
    .mocked(downloadFile)
    .mockRejectedValueOnce(new FileDownloadError('download', undefined, reason));
  await expect(
    importer.importFromUrl(url, { signal: new AbortController().signal, onProgress: () => {} }),
  ).rejects.toMatchObject({ code: expectedCode });
});

test('reports too-large instead of invalid when every conversation JSON exceeds the size bound', async () => {
  for (const id of ['first', 'second']) {
    mockConversations.set(`chat_sessions/${id}.json`, new ConversationImportError('too-large'));
  }
  await expect(
    importer.importFromUrl(url, { signal: new AbortController().signal, onProgress: () => {} }),
  ).rejects.toMatchObject({ code: 'too-large', reasonCode: 'too-large' });
});

test.each([
  ['missing-file', () => mockArchiveFiles.clear()],
  [
    'read-failed',
    () => {
      for (const id of ['first', 'second']) {
        mockConversations.set(
          `chat_sessions/${id}.json`,
          new ConversationImportError('invalid', { reasonCode: 'read-failed' }),
        );
      }
    },
  ],
  [
    'invalid-json',
    () => {
      for (const id of ['first', 'second']) {
        mockConversations.set(
          `chat_sessions/${id}.json`,
          new ConversationImportError('invalid', { reasonCode: 'invalid-json' }),
        );
      }
    },
  ],
  [
    'schema-invalid',
    () => {
      for (const id of ['first', 'second']) {
        mockConversations.set(`chat_sessions/${id}.json`, { messages: 'bad' });
      }
    },
  ],
] as const)(
  'returns reasonCode %s when no conversation is readable',
  async (expectedReason, setup) => {
    setup();
    await expect(
      importer.importFromUrl(url, { signal: new AbortController().signal, onProgress: () => {} }),
    ).rejects.toMatchObject({ code: 'invalid', reasonCode: expectedReason });
  },
);

test('defaultDownloadRetryDelayMs honors Retry-After up to 60s and stops retrying when server requests longer', () => {
  expect(defaultDownloadRetryDelayMs(0, undefined)).toBe(1_500);
  expect(defaultDownloadRetryDelayMs(1, undefined)).toBe(3_000);
  expect(defaultDownloadRetryDelayMs(0, 45_000)).toBe(45_000);
  expect(defaultDownloadRetryDelayMs(0, 60_000)).toBe(60_000);
  expect(defaultDownloadRetryDelayMs(0, 60_001)).toBeNull();
  expect(defaultDownloadRetryDelayMs(0, 120_000)).toBeNull();
});

test('fails fast with rate-limited without retrying early when Retry-After exceeds auto-retry budget', async () => {
  const defaultImporter = new ConversationImportRuntime(db.dbService, {
    get: async () => null,
  } as unknown as PreferenceService);
  jest
    .mocked(downloadFile)
    .mockRejectedValueOnce(new FileDownloadError('download', 429, undefined, 120_000));
  try {
    await expect(
      defaultImporter.importFromUrl(url, {
        signal: new AbortController().signal,
        onProgress: () => {},
      }),
    ).rejects.toMatchObject({ code: 'download', reasonCode: 'rate-limited' });
    expect(downloadFile).toHaveBeenCalledTimes(1);
  } finally {
    await defaultImporter.dispose();
  }
});

test('aborts cleanly during HTTP 429 retry backoff without starting another download', async () => {
  const waitingImporter = new ConversationImportRuntime(
    db.dbService,
    { get: async () => null } as unknown as PreferenceService,
    { retryDelayMs: () => 30_000 },
  );
  jest
    .mocked(downloadFile)
    .mockRejectedValueOnce(new FileDownloadError('download', 429, undefined, 30_000));
  const controller = new AbortController();
  const promise = waitingImporter.importFromUrl(url, {
    signal: controller.signal,
    onProgress: () => {},
  });
  await new Promise((resolve) => setTimeout(resolve, 10));
  controller.abort(new Error('cancelled'));
  await expect(promise).rejects.toThrow('cancelled');
  expect(downloadFile).toHaveBeenCalledTimes(1);
  await waitingImporter.dispose();
});

test('retains the error reason when conversations disappear before the second read', async () => {
  const firstReads = new Set<string>();
  const archiveModule = jest.requireMock('../importArchive') as {
    readDeepseekJson: (file: { uri: string }) => Promise<unknown>;
  };
  const originalRead = archiveModule.readDeepseekJson;
  archiveModule.readDeepseekJson = async (file: { uri: string }) => {
    if (!firstReads.has(file.uri)) {
      firstReads.add(file.uri);
      return originalRead(file);
    }
    throw new ConversationImportError('invalid', { reasonCode: 'missing-file' });
  };
  try {
    await expect(
      importer.importFromUrl(url, { signal: new AbortController().signal, onProgress: () => {} }),
    ).rejects.toMatchObject({ code: 'invalid', reasonCode: 'missing-file' });
  } finally {
    archiveModule.readDeepseekJson = originalRead;
  }
});

test('reports an empty import with the parse reason for corrupt and assistant-only conversations', async () => {
  mockConversations.set(
    'chat_sessions/first.json',
    new ConversationImportError('invalid', { reasonCode: 'invalid-json' }),
  );
  mockConversations.set('chat_sessions/second.json', {
    id: 'second',
    title: 'Assistant only',
    current_message_id: 2,
    inserted_at: '2026-11-01T00:00:00Z',
    messages: [
      {
        id: 2,
        parent_id: null,
        role: 'ASSISTANT',
        status: 'FINISHED',
        inserted_at: '2026-11-01T00:00:00Z',
        fragments: [{ type: 'RESPONSE', content: 'Orphan answer' }],
      },
    ],
  });
  await expect(
    importer.importFromUrl(url, { signal: new AbortController().signal, onProgress: () => {} }),
  ).rejects.toMatchObject({ code: 'empty', reasonCode: 'invalid-json' });
});

test('retains the second read failure alongside an empty conversation', async () => {
  mockConversations.set('chat_sessions/second.json', {
    id: 'second',
    title: 'Empty conversation',
    current_message_id: null,
    inserted_at: '2026-11-01T00:00:00Z',
    messages: [],
  });
  let firstReadCount = 0;
  const archiveModule = jest.requireMock('../importArchive') as {
    readDeepseekJson: (file: { uri: string }) => Promise<unknown>;
  };
  const originalRead = archiveModule.readDeepseekJson;
  archiveModule.readDeepseekJson = async (file: { uri: string }) => {
    if (file.uri.endsWith('chat_sessions/first.json')) {
      firstReadCount += 1;
      if (firstReadCount === 2) {
        throw new ConversationImportError('invalid', { reasonCode: 'missing-file' });
      }
    }
    return originalRead(file);
  };
  try {
    await expect(
      importer.importFromUrl(url, { signal: new AbortController().signal, onProgress: () => {} }),
    ).rejects.toMatchObject({ code: 'invalid', reasonCode: 'missing-file' });
  } finally {
    archiveModule.readDeepseekJson = originalRead;
  }
});

test('fails fast with expired-link when signed URL expires before HTTP 429 Retry-After completes', async () => {
  const defaultImporter = new ConversationImportRuntime(db.dbService, {
    get: async () => null,
  } as unknown as PreferenceService);
  const expiresSoon = Math.floor(Date.now() / 1000) + 20;
  const signedUrl = `https://cdn.deepseek.com/export.zip?Expires=${expiresSoon}`;
  jest
    .mocked(downloadFile)
    .mockRejectedValueOnce(new FileDownloadError('download', 429, undefined, 45_000));
  try {
    await expect(
      defaultImporter.importFromUrl(signedUrl, {
        signal: new AbortController().signal,
        onProgress: () => {},
      }),
    ).rejects.toMatchObject({ code: 'expired-link' });
    expect(downloadFile).toHaveBeenCalledTimes(1);
  } finally {
    await defaultImporter.dispose();
  }
});

test('imports legacy conversations.json mapping exports through the shared transaction path', async () => {
  mockArchiveFiles.set('conversations.json', 'conversations.json');
  mockConversations.set('conversations.json', [
    {
      id: 'legacy-1',
      title: 'Legacy chat',
      inserted_at: '2026-11-01T00:00:00Z',
      mapping: {
        a: {
          id: 'a',
          parent: null,
          message: { role: 'user', create_time: 1_790_000_000, content: 'Hello legacy' },
        },
        b: {
          id: 'b',
          parent: 'a',
          message: { role: 'assistant', create_time: 1_790_000_001, content: 'Legacy reply' },
        },
      },
    },
  ]);
  mockUnpackResult = {
    conversations: [],
    files: mockArchiveFiles,
    archivePrefix: '',
    jsonFiles: ['conversations.json'],
    unreadableFiles: 0,
  };
  const result = await importer.importFromUrl(url, {
    signal: new AbortController().signal,
    onProgress: () => {},
  });
  expect(result).toMatchObject({ sessions: 1, messages: 2, skippedConversations: 0 });
  expect(sqlite.prepare('SELECT name FROM agent_session').all()).toEqual([{ name: 'Legacy chat' }]);
});

test('logs one failure summary with closed error code without recording raw errors, paths or per-entry counts', async () => {
  mockArchiveFiles.delete('chat_sessions/first.json');
  mockConversations.set('chat_sessions/second.json', { messages: 'bad' });
  await expect(
    importer.importFromUrl(url, { signal: new AbortController().signal, onProgress: () => {} }),
  ).rejects.toMatchObject({ code: 'invalid' });
  expect(logs).toEqual([
    {
      timestamp: expect.any(String),
      level: 'warn',
      module: 'ConversationImport',
      process: 'main',
      message: 'Conversation import',
      operation: 'deepseek',
      outcome: 'failed',
      code: 'invalid',
      reasonCode: 'missing-file',
      durationMs: expect.any(Number),
    },
  ]);
});

function fileOptions() {
  return { signal: new AbortController().signal, onProgress: jest.fn() };
}

function chatgptHistory(id: string, title: string) {
  return {
    title,
    conversation_id: id,
    current_node: 'first',
    mapping: {
      q: { parent: null, message: { author: { role: 'user' }, content: { parts: ['question'] } } },
      first: {
        parent: 'q',
        message: { author: { role: 'assistant' }, content: { parts: ['chosen'] } },
      },
      other: {
        parent: 'q',
        message: { author: { role: 'assistant' }, content: { parts: ['other'] } },
      },
    },
  };
}

const claudeHistory = {
  name: 'Claude history',
  uuid: 'session',
  chat_messages: [
    { uuid: 'q', sender: 'human', text: 'one', files: [{ file_name: 'a.txt' }] },
    { uuid: 'a', sender: 'assistant', text: 'two' },
  ],
};

test('logs preparation and commit time once, excluding the wait for confirmation', async () => {
  const write = jest.spyOn(db.dbService, 'withWriteTx');
  const now = jest.spyOn(performance, 'now').mockReturnValue(10);
  try {
    mockConversations.set('history.json', claudeHistory);
    const session = await importer.prepareFiles([{ uri: 'history.json' }], {
      ...fileOptions(),
      onProgress: () => {
        now.mockReturnValue(50);
      },
    });
    expect(logs).toEqual([]);
    expect(write).not.toHaveBeenCalled();
    now.mockReturnValue(10000);
    await session.commit({
      ...fileOptions(),
      onProgress: () => {
        now.mockReturnValue(10025);
      },
    });
    expect(write).toHaveBeenCalledWith(expect.any(Function), { truncateWal: true });
    expect(logs).toEqual([
      {
        timestamp: expect.any(String),
        level: 'info',
        module: 'ConversationImport',
        process: 'main',
        message: 'Conversation import',
        operation: 'claude',
        outcome: 'completed',
        durationMs: 65,
      },
    ]);
  } finally {
    now.mockRestore();
    write.mockRestore();
  }
});

test('preserves errors, file previews and DeepSeek link results on Hermes', async () => {
  // Hermes invokes the argument of finally even when it is undefined. Node ignores it.
  const original = Promise.prototype.finally;
  const hermes = jest.spyOn(Promise.prototype, 'finally').mockImplementation(function (
    this: Promise<unknown>,
    onFinally,
  ) {
    return original.call(this, () => onFinally!());
  });
  try {
    await expect(importer.prepareFiles([], fileOptions())).rejects.toMatchObject({ code: 'empty' });
    mockConversations.set('history.json', claudeHistory);
    const session = await importer.prepareFiles([{ uri: 'history.json' }], fileOptions());
    expect(session.preview).toMatchObject({ source: 'claude', sessions: 1, messages: 2 });
    await session.dispose();
    expect(importer.hasPendingStorageWork()).toBe(false);
    await expect(importer.importFromUrl(url, fileOptions())).resolves.toMatchObject({
      source: 'deepseek',
      sessions: 2,
      messages: 4,
    });
  } finally {
    hermes.mockRestore();
  }
});

test('a provider running out of disk space discards its partial copy and stops the batch', async () => {
  jest.mocked(copyAsync).mockRejectedValueOnce(new Error('ENOSPC'));
  await expect(
    importer.prepareFiles(
      [{ uri: 'content://documents/first' }, { uri: 'content://documents/second' }],
      fileOptions(),
    ),
  ).rejects.toMatchObject({ code: 'disk-space' });
  expect(copyAsync).toHaveBeenCalledTimes(1);
  expect(mockDeleteStaging).toHaveBeenCalledTimes(1);
  expect(importer.hasPendingStorageWork()).toBe(false);
});

test('cancellation during a provider copy releases staging before a fresh attempt', async () => {
  const controller = new AbortController();
  const provider = { uri: 'content://documents/export' };
  jest
    .mocked(copyAsync)
    .mockImplementationOnce(async () => controller.abort(new Error('cancelled')));
  await expect(
    importer.prepareFiles([provider, provider], { ...fileOptions(), signal: controller.signal }),
  ).rejects.toThrow('cancelled');
  expect(copyAsync).toHaveBeenCalledTimes(1);
  expect(mockDeleteStaging).toHaveBeenCalledTimes(1);
  expect(importer.hasPendingStorageWork()).toBe(false);
  expect(sqlite.prepare('SELECT count(*) AS count FROM agent').get()).toEqual({ count: 1 });
  jest.mocked(copyAsync).mockImplementationOnce(async ({ to }) => {
    mockConversations.set(to, [chatgptHistory('retry', 'Retry')]);
  });
  const session = await importer.prepareFiles([provider], fileOptions());
  expect(session.preview).toMatchObject({ sessions: 1, source: 'chatgpt' });
  await session.dispose();
});

test('previews multiple ChatGPT files without writes, then consumes the staged history exactly once', async () => {
  const first = chatgptHistory('one', 'First');
  mockConversations.set('a.json', [first, chatgptHistory('conflict', 'before')]);
  mockConversations.set('b.json', [
    first,
    chatgptHistory('conflict', 'after'),
    chatgptHistory('two', 'Second'),
    null,
  ]);
  const session = await importer.prepareFiles(
    [{ uri: 'a.json' }, { uri: 'b.json' }],
    fileOptions(),
  );
  expect(session.preview).toMatchObject({
    source: 'chatgpt',
    files: 2,
    sessions: 2,
    messages: 6,
    duplicateConversations: 1,
    conflictingConversations: 2,
    skippedConversations: 1,
  });
  expect(importer.hasPendingStorageWork()).toBe(true);
  expect(sqlite.prepare('SELECT count(*) AS count FROM agent').get()).toEqual({ count: 1 });
  await expect(importer.importFromUrl(url, fileOptions())).rejects.toMatchObject({ code: 'busy' });
  mockConversations.delete('a.json');
  mockConversations.delete('b.json');
  const result = await session.commit(fileOptions());
  expect(result).toMatchObject(session.preview);
  expect(sqlite.prepare('SELECT name FROM agent WHERE id=?').get(result.agentId)).toEqual({
    name: 'ChatGPT',
  });
  expect(
    sqlite
      .prepare(`SELECT s.name, m.searchable_text FROM agent_session AS s
    JOIN agent_session_message AS m ON m.id=s.active_node_id ORDER BY s.name`)
      .all(),
  ).toEqual([
    { name: 'First', searchable_text: 'chosen' },
    { name: 'Second', searchable_text: 'chosen' },
  ]);
  expect(importer.hasPendingStorageWork()).toBe(false);
  expect(downloadFile).not.toHaveBeenCalled();
  await expect(session.commit(fileOptions())).rejects.toMatchObject({ code: 'invalid' });
  await session.dispose();
  expect(mockDeleteStaging).toHaveBeenCalledTimes(1);
});

test('Claude preview can be discarded or imported, with unavailable files kept as text', async () => {
  mockConversations.set('history.json', claudeHistory);
  const discarded = await importer.prepareFiles([{ uri: 'history.json' }], fileOptions());
  expect(discarded.preview).toMatchObject({
    source: 'claude',
    sessions: 1,
    messages: 2,
    missingAttachments: 1,
  });
  await discarded.dispose();
  expect(importer.hasPendingStorageWork()).toBe(false);
  const next = await importer.prepareFiles([{ uri: 'history.json' }], fileOptions());
  await expect(discarded.commit(fileOptions())).rejects.toMatchObject({ code: 'invalid' });
  const result = await next.commit(fileOptions());
  expect(sqlite.prepare('SELECT name FROM agent WHERE id=?').get(result.agentId)).toEqual({
    name: 'Claude',
  });
  expect(
    sqlite.prepare('SELECT searchable_text FROM agent_session_message WHERE role=?').get('user'),
  ).toMatchObject({
    searchable_text: expect.stringContaining('a.txt'),
  });
  expect(importManagedFile).not.toHaveBeenCalled();
  expect(downloadFile).not.toHaveBeenCalled();
});

test('rejects mixed sources and conflicts with no remaining usable conversations', async () => {
  mockConversations.set('chat.json', [chatgptHistory('id', 'one')]);
  mockConversations.set('another.json', [chatgptHistory('id', 'two')]);
  mockConversations.set('claude.json', [claudeHistory]);
  await expect(
    importer.prepareFiles([{ uri: 'chat.json' }, { uri: 'claude.json' }], fileOptions()),
  ).rejects.toMatchObject({ code: 'mixed-sources' });
  await expect(
    importer.prepareFiles([{ uri: 'chat.json' }, { uri: 'another.json' }], fileOptions()),
  ).rejects.toMatchObject({ code: 'conflict' });
  expect(importer.hasPendingStorageWork()).toBe(false);
  expect(sqlite.prepare('SELECT count(*) AS count FROM agent').get()).toEqual({ count: 1 });
});

test('cancelling a confirmed batch or losing a staged file leaves existing data intact', async () => {
  mockConversations.set('chats.json', [chatgptHistory('one', 'One'), chatgptHistory('two', 'Two')]);
  const controller = new AbortController();
  const session = await importer.prepareFiles([{ uri: 'chats.json' }], fileOptions());
  await expect(
    session.commit({
      signal: controller.signal,
      onProgress: (p) => {
        if (p.phase === 'importing' && p.completed === 1) controller.abort();
      },
    }),
  ).rejects.toMatchObject({ name: 'AbortError' });
  const missing = await importer.prepareFiles([{ uri: 'chats.json' }], fileOptions());
  mockConversations.clear();
  await expect(missing.commit(fileOptions())).rejects.toMatchObject({ code: 'invalid' });
  expect(importer.hasPendingStorageWork()).toBe(false);
  expect(sqlite.prepare('SELECT count(*) AS count FROM agent').get()).toEqual({ count: 1 });
  expect(sqlite.prepare('SELECT count(*) AS count FROM agent_session_message').get()).toEqual({
    count: 0,
  });
});

test('runtime disposal releases a pending preview and prevents a stale commit', async () => {
  mockConversations.set('history.json', [claudeHistory]);
  const session = await importer.prepareFiles([{ uri: 'history.json' }], fileOptions());
  await importer.dispose();
  await expect(session.commit(fileOptions())).rejects.toMatchObject({ code: 'invalid' });
  expect(mockDeleteStaging).toHaveBeenCalledTimes(1);
  expect(importer.hasPendingStorageWork()).toBe(false);
});
