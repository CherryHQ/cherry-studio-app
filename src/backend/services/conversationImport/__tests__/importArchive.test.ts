import { Directory, File, Paths } from 'expo-file-system';
import { copyAsync } from 'expo-file-system/legacy';
import { strToU8, zipSync } from 'fflate';

import { readDeepseekImageMediaType, readDeepseekJson, unpackArchive } from '../importArchive';
import { prepareImport } from '../prepareImport';

const mockFiles = new Map<string, Uint8Array>();
jest.mock('expo-file-system/legacy', () => ({
  copyAsync: jest.fn(async ({ from, to }: { from: string; to: string }) => {
    mockFiles.set(to, mockFiles.get(from)!.slice());
  }),
}));

jest.mock('expo-file-system', () => {
  class Entry {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = parts.map((part) => (typeof part === 'string' ? part : part.uri)).join('/');
    }
    create() {}
  }
  class MemoryFile extends Entry {
    get exists() {
      return mockFiles.has(this.uri);
    }
    get size() {
      if (this.uri.startsWith('content://')) throw new Error('Provider has no random access');
      return mockFiles.get(this.uri)?.length ?? 0;
    }
    override create() {
      mockFiles.set(this.uri, new Uint8Array());
    }
    delete() {
      mockFiles.delete(this.uri);
    }
    async text() {
      return new TextDecoder().decode(mockFiles.get(this.uri)!);
    }
    open() {
      const uri = this.uri;
      return {
        offset: 0,
        readBytesSync(length: number) {
          return mockFiles.get(uri)!.slice(this.offset, this.offset + length);
        },
        writeBytesSync(chunk: Uint8Array) {
          const current = mockFiles.get(uri)!;
          const next = new Uint8Array(current.length + chunk.length);
          next.set(current);
          next.set(chunk, current.length);
          mockFiles.set(uri, next);
        },
        close() {},
      };
    }
  }
  return {
    File: MemoryFile,
    Directory: Entry,
    FileMode: { ReadOnly: 'r', WriteOnly: 'w' },
    Paths: { availableDiskSpace: Number.MAX_SAFE_INTEGER },
  };
});

const json = (value: unknown) => strToU8(JSON.stringify(value));
async function unpackBytes(archive: Uint8Array) {
  mockFiles.clear();
  mockFiles.set('file:///export.zip', archive);
  return unpackArchive(
    new File('file:///export.zip'),
    new Directory('file:///contents'),
    new AbortController().signal,
    () => {},
  );
}

function unpack(entries: Record<string, Uint8Array>) {
  return unpackBytes(zipSync(entries));
}

test('imports indexed and unindexed conversation files, skipping unusable entries', async () => {
  const result = await unpack({
    'chat_session_index.json': json([
      { id: 'a', inserted_at: '2026-11-01T00:00:00Z', updated_at: 1_790_000_000 },
      { id: 'missing', inserted_at: '2026-11-01T00:00:00Z' },
      { broken: true },
    ]),
    'chat_sessions/a.json': json({ messages: [] }),
    'chat_sessions/b.json': json({ messages: [] }),
    'chat_sessions/A.json': json({ messages: [] }),
    'chat_sessions/b.json/nested.txt': strToU8('independent entry'),
    'chat_sessions/a_files/10:30.png': new Uint8Array([1]),
    'chat_sessions/a_files/photo.png': new Uint8Array([1]),
  });
  expect(result.conversations).toEqual([
    { id: 'a', insertedAt: Date.parse('2026-11-01T00:00:00Z'), updatedAt: 1_790_000_000_000 },
    { id: 'b' },
    { id: 'A' },
  ]);
  expect([...result.files.keys()].sort()).toEqual([
    'chat_session_index.json',
    'chat_sessions/A.json',
    'chat_sessions/a.json',
    'chat_sessions/a_files/photo.png',
    'chat_sessions/b.json',
    'chat_sessions/b.json/nested.txt',
  ]);
  expect(new Set(result.files.values()).size).toBe(result.files.size);
});

test.each(['chat_sessions/broken.json', 'chat_sessions/valid_files/photo.png'])(
  'continues after a CRC mismatch in %s without making the damaged bytes readable',
  async (damaged) => {
    const archive = zipSync(
      { [damaged]: json({ messages: [] }), 'chat_sessions/valid.json': json({ messages: [] }) },
      { level: 0 },
    );
    const header = new DataView(archive.buffer, archive.byteOffset);
    archive[30 + header.getUint16(26, true) + header.getUint16(28, true)] ^= 1;

    const result = await unpackBytes(archive);

    expect(result.conversations).toContainEqual({ id: 'valid' });
    if (damaged.endsWith('.json')) expect(result.conversations).toContainEqual({ id: 'broken' });
    expect(result.files.has(damaged)).toBe(false);
    expect(mockFiles.size).toBe(2); // The downloaded ZIP and the healthy staged entry.
    expect(mockFiles.get(result.files.get('chat_sessions/valid.json')!)).toEqual(
      json({ messages: [] }),
    );
  },
);

test('distinguishes a response without a ZIP directory', async () => {
  await expect(unpackBytes(strToU8('<html>not an export</html>'))).rejects.toMatchObject({
    code: 'invalid',
    reasonCode: 'missing-directory',
  });
});

test('reads conversation files without a manifest or a readable index', async () => {
  const result = await unpack({
    'chat_session_index.json': strToU8('not json'),
    'chat_sessions/only.json': json({ messages: [] }),
  });
  expect(result.conversations).toEqual([{ id: 'only' }]);
});

test('reports an archive without conversation files as unsupported', async () => {
  await expect(unpack({ 'readme.txt': strToU8('hello') })).rejects.toMatchObject({
    code: 'unsupported',
  });
});

test('supports a single top-level folder prefix and falls back to legacy conversations.json', async () => {
  const prefixed = await unpack({
    'deepseek_data-2026-12-20/chat_session_index.json': json([
      { id: 'only', inserted_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-02T00:00:00Z' },
    ]),
    'deepseek_data-2026-12-20/chat_sessions/only.json': json({ messages: [] }),
  });
  expect(prefixed.archivePrefix).toBe('deepseek_data-2026-12-20/');
  expect(prefixed.conversations).toEqual([
    {
      id: 'only',
      insertedAt: Date.parse('2026-11-01T00:00:00Z'),
      updatedAt: Date.parse('2026-11-02T00:00:00Z'),
    },
  ]);

  const legacy = await unpack({
    'deepseek_data-2026-12-20/conversations.json': json([]),
  });
  expect(legacy.archivePrefix).toBe('deepseek_data-2026-12-20/');
  expect(legacy.conversations).toEqual([]);
  expect(legacy.jsonFiles).toHaveLength(1);
});

function source(bytes: Uint8Array, size = bytes.length) {
  const handle = { readBytesSync: jest.fn(() => bytes), close: jest.fn() };
  const file = { size, open: jest.fn(() => handle) } as unknown as InstanceType<typeof File>;
  return { file, handle };
}

test.each(['image_scan', 'image_photo.jpg'])(
  'uses PNG bytes rather than the exported filename %s and reads only a bounded prefix',
  (name) => {
    const { file, handle } = source(
      new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      128 * 1024 * 1024,
    );
    expect(readDeepseekImageMediaType(file, name)).toBe('image/png');
    expect(handle.readBytesSync).toHaveBeenCalledWith(32);
    expect(handle.close).toHaveBeenCalledTimes(1);
  },
);

test.each([
  ['image_photo.heic', 'image/heic'],
  ['image_scan', 'image/*'],
])('retains the archive image identity when the header of %s is unknown', (name, mediaType) => {
  const { file, handle } = source(new Uint8Array([1, 2, 3]));
  expect(readDeepseekImageMediaType(file, name)).toBe(mediaType);
  expect(handle.readBytesSync).toHaveBeenCalledWith(3);
  expect(handle.close).toHaveBeenCalledTimes(1);
});

test('closes a source handle if reading the header fails', () => {
  const { file, handle } = source(new Uint8Array());
  handle.readBytesSync.mockImplementation(() => {
    throw new Error('read failed');
  });
  expect(() => readDeepseekImageMediaType(file, 'image_scan')).toThrow('read failed');
  expect(handle.close).toHaveBeenCalledTimes(1);
});

test('readDeepseekJson distinguishes missing-file, too-large, read-failed, and invalid-json', async () => {
  await expect(
    readDeepseekJson({ exists: false, size: 0, text: async () => '' } as unknown as File),
  ).rejects.toMatchObject({ code: 'invalid', reasonCode: 'missing-file' });

  await expect(
    readDeepseekJson({
      exists: true,
      size: 33 * 1024 * 1024,
      text: async () => '{}',
    } as unknown as File),
  ).rejects.toMatchObject({ code: 'too-large', reasonCode: 'too-large' });

  await expect(
    readDeepseekJson({
      exists: true,
      size: 2,
      open: () => ({ readBytesSync: () => strToU8('{}'), close() {} }),
      text: async () => {
        throw new Error('EIO');
      },
    } as unknown as File),
  ).rejects.toMatchObject({ code: 'invalid', reasonCode: 'read-failed' });

  await expect(
    readDeepseekJson({
      exists: true,
      size: 2,
      open: () => ({ readBytesSync: () => strToU8('{}'), close() {} }),
      text: async () => '{bad json',
    } as unknown as File),
  ).rejects.toMatchObject({ code: 'invalid', reasonCode: 'invalid-json' });
});

test('extracts all numbered history shards and ignores unrelated files in aggregate exports', async () => {
  const result = await unpack({
    'nested/export/conversations-000.json': json([{ id: 'a' }]),
    'nested/export/conversations-001.json': json([{ id: 'b' }]),
    'nested/export/conversations_002.json': json([{ id: 'c' }]),
    'nested/export/user.json': json({ id: 'private' }),
    'nested/export/audio.wav': new Uint8Array(50),
    '__MACOSX/conversations.json': json([]),
  });
  expect(result.jsonFiles).toHaveLength(3);
  expect(result.files.size).toBe(3);
  expect(result.jsonFiles.map((uri) => mockFiles.get(uri))).toEqual([
    json([{ id: 'a' }]),
    json([{ id: 'b' }]),
    json([{ id: 'c' }]),
  ]);
});

test('legacy image pass stages only referenced files under app-owned paths', async () => {
  const result = await unpack({
    'old/conversations.json': json([]),
    'old/photo.png': new Uint8Array([1, 2, 3]),
    'old/unrelated.png': new Uint8Array([4, 5, 6]),
  });
  expect(result.files.size).toBe(1);
  await result.extractImages?.(new Set(['old/photo.png']));
  expect(result.files.size).toBe(2);
  expect(mockFiles.get(result.files.get('old/photo.png')!)).toEqual(new Uint8Array([1, 2, 3]));
});

function prepare(uris: string[]) {
  return prepareImport(
    uris.map((uri) => ({ uri })),
    new Directory('file:///preview'),
    {
      signal: new AbortController().signal,
      onProgress: () => {},
      skippedConversations: 0,
      reasons: new Map(),
    },
  );
}

const deepseek = {
  messages: [{ id: 1, role: 'USER', fragments: [{ type: 'REQUEST', content: 'Hi' }] }],
};
const chatgpt = {
  mapping: { q: { message: { author: { role: 'user' }, content: { parts: ['Hello'] } } } },
};

test.each(['conversations.json', 'nested/conversations-000.json'])(
  'checks %s for other sources even when a DeepSeek session exists',
  async (name) => {
    mockFiles.clear();
    mockFiles.set(
      'file:///mixed.zip',
      zipSync({
        'chat_sessions/a.json': json(deepseek),
        [name]: json([chatgpt]),
      }),
    );
    await expect(prepare(['file:///mixed.zip'])).rejects.toMatchObject({ code: 'mixed-sources' });
  },
);

test('does not mistake a DeepSeek attachment for another export', async () => {
  const archive = await unpack({
    'export/chat_sessions/a.json': json(deepseek),
    'export/chat_sessions/a_files/conversations.json': json([chatgpt]),
  });
  expect(archive.jsonFiles).toEqual([]);
  expect(archive.files.has('export/chat_sessions/a_files/conversations.json')).toBe(true);
});

test('stages non-seekable provider inputs once and reads only the private copies', async () => {
  mockFiles.clear();
  jest.mocked(copyAsync).mockClear();
  const raw = 'content://provider/json';
  const archive = 'content://provider/archive';
  mockFiles.set(raw, json([chatgpt]));
  mockFiles.set(archive, zipSync({ 'conversations.json': json([chatgpt]) }));
  const { preview, items } = await prepare([raw, archive]);
  expect(preview).toMatchObject({ source: 'chatgpt', sessions: 2, files: 2 });
  expect(copyAsync).toHaveBeenCalledTimes(2);
  expect(items[0].candidate.uri).toBe(jest.mocked(copyAsync).mock.calls[0][0].to);
  expect(items[1].candidate.uri).toMatch(/^file:\/\/\/preview\/archive-1\//);
  expect(mockFiles.has(jest.mocked(copyAsync).mock.calls[1][0].to)).toBe(false);
  expect(mockFiles.has(raw)).toBe(true);
  expect(mockFiles.has(archive)).toBe(true);
});

test('checks the picker size before copying and does not read the provider to measure it', async () => {
  jest.mocked(copyAsync).mockClear();
  await expect(
    prepareImport(
      [{ uri: 'content://provider/large', size: Paths.availableDiskSpace }],
      new Directory('file:///preview'),
      {
        signal: new AbortController().signal,
        onProgress: jest.fn(),
        skippedConversations: 0,
        reasons: new Map(),
      },
    ),
  ).rejects.toMatchObject({ code: 'disk-space' });
  expect(copyAsync).not.toHaveBeenCalled();
});

test('two local Claude archives keep their own conversations.json and report a truncated shard separately', async () => {
  mockFiles.clear();
  const claude = (uuid: string) => ({
    uuid,
    chat_messages: [{ uuid: 'q', sender: 'human', text: uuid }],
  });
  mockFiles.set(
    'file:///first.zip',
    zipSync({
      'conversations.json': json([claude('one')]),
      'conversations-001.json': strToU8('[{"uuid":"truncated'),
    }),
  );
  mockFiles.set('file:///second.zip', zipSync({ 'conversations.json': json([claude('two')]) }));
  const { preview, items } = await prepare(['file:///first.zip', 'file:///second.zip']);
  expect(preview).toMatchObject({
    source: 'claude',
    files: 2,
    sessions: 2,
    messages: 2,
    unreadableFiles: 1,
    skippedConversations: 0,
  });
  expect(items[0].candidate.uri).not.toBe(items[1].candidate.uri);
});

test('prepares a local DeepSeek ZIP with the same optional index and image lookup as a download', async () => {
  mockFiles.clear();
  mockFiles.set(
    'file:///local.zip',
    zipSync({
      'folder/chat_sessions/one.json': json({
        title: 'Session',
        messages: [
          {
            id: 1,
            role: 'USER',
            fragments: [{ type: 'FILE', files: [{ is_image: true, export_path: 'assets/a.png' }] }],
          },
        ],
      }),
      'folder/assets/a.png': new Uint8Array([1]),
      'folder/chat_session_index.json': json([{ id: 'one', inserted_at: 1_700_000_000 }]),
    }),
  );
  const { preview, items } = await prepare(['file:///local.zip']);
  expect(preview).toMatchObject({
    source: 'deepseek',
    sessions: 1,
    messages: 1,
    missingAttachments: 0,
  });
  expect(items[0].hasImages).toBe(true);
});
