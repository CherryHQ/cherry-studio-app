import { Directory, File, Paths } from 'expo-file-system';

import { DataApiErrorFactory } from '@/shared/data/api/errors';
import { FileEntrySchema } from '@/shared/data/types/file';

import type { RuntimeJsonValue } from '../../runtime';
import { createFilePartHandler } from '../fileWriteParts';
import type { WorkspaceFileAccess } from '../workspaceFileAccess';
import { createWriteFileTool } from '../writeFileTool';

jest.mock('expo-file-system', () => {
  const files = new Map<string, Uint8Array>();
  class MockDirectory {
    readonly uri: string;
    constructor(...segments: string[]) {
      this.uri = segments.join('/');
    }
    get exists() {
      return this.list().length > 0;
    }
    create() {}
    list() {
      const prefix = this.uri + '/';
      return [...files.keys()]
        .filter((key) => key.startsWith(prefix))
        .map((key) => new MockFile(this, key.slice(prefix.length)));
    }
    delete() {
      for (const file of this.list()) file.delete();
    }
  }
  class MockFile {
    readonly uri: string;
    readonly name: string;
    constructor(directory: MockDirectory, name: string) {
      this.name = name;
      this.uri = directory.uri + '/' + name;
    }
    get exists() {
      return files.has(this.uri);
    }
    get size() {
      return files.get(this.uri)?.length ?? 0;
    }
    create(options?: { overwrite?: boolean }) {
      if (this.exists && !options?.overwrite) throw new Error('File exists');
      files.set(this.uri, new Uint8Array());
    }
    delete() {
      files.delete(this.uri);
    }
    async write(data: Uint8Array) {
      files.set(this.uri, data);
    }
    async bytes() {
      return files.get(this.uri)!;
    }
    async text() {
      return new TextDecoder().decode(await this.bytes());
    }
    moveSync(to: MockFile) {
      if (to.exists) throw new Error('File exists');
      files.set(to.uri, files.get(this.uri)!);
      this.delete();
    }
    open() {
      return {
        close() {},
        writeBytes: async (chunk: Uint8Array) => {
          const data = new Uint8Array(this.size + chunk.length);
          data.set(await this.bytes());
          data.set(chunk, this.size);
          await this.write(data);
        },
      };
    }
  }
  return {
    Directory: MockDirectory,
    File: MockFile,
    FileMode: { WriteOnly: 'w' },
    Paths: { cache: 'cache' },
  };
});

const id = '00000000-0000-7000-8000-000000000007';
const filename = 'long.ts';
const first = { mode: 'part', part: 1, content: '第一节\n' };
const status = { mode: 'status', content: '' };
const finish = { mode: 'finish', part: 2, content: '🌸' };
const cache = new Directory(Paths.cache, 'FileExports', 'AgentFileWrites');

function setup() {
  let messageId = 'reply';
  let output = '';
  const write = jest.fn(async ({ data }: { data: File }) => {
    output = await data.text();
    const entry = FileEntrySchema.parse({
      id,
      filename,
      size: data.size,
      mediaType: 'text/plain',
      provenance: 'generated',
      createdAt: 1,
      updatedAt: 1,
    });
    return { entry, filename, effect: 'file_created' };
  });
  const call = (input: Record<string, RuntimeJsonValue>, signal = new AbortController().signal) => {
    // Rebuild the catalog between calls, as on a retry of the same reply.
    const tool = createWriteFileTool(
      { createTextEntry: jest.fn() },
      { folderId: 'folder', write } as unknown as WorkspaceFileAccess,
      createFilePartHandler(() => ({
        sessionId: 'session',
        messageId,
        workspaceFolderId: 'folder',
      })),
    );
    return tool.execute({
      input: { filename, ...input },
      signal,
      turnId: 'turn',
      toolCallId: 'call',
    });
  };
  return {
    call,
    write,
    output: () => output,
    reply: (id: string) => {
      messageId = id;
    },
  };
}

beforeEach(() => cache.delete());

test('publishes one file in order, without repeated sections, including after losing the finish reply', async () => {
  const { call, write, output } = setup();
  const staged = await call(first);
  expect(staged).toMatchObject({
    value: { status: 'staged', path: filename, nextPart: 2, size: 10 },
    artifacts: [],
  });
  expect(await call(first)).toEqual(staged);
  expect((await call(status)).value).toMatchObject({ nextPart: 2, tail: first.content });
  expect(write).not.toHaveBeenCalled();
  const result = await call(finish);
  expect(output()).toBe(first.content + finish.content);
  expect(result.value).toMatchObject({ status: 'created', size: 14, fileEntryId: id });
  expect(result.artifacts).toHaveLength(1);
  expect(await call(finish)).toMatchObject({
    value: { status: 'published', fileEntryId: id },
    artifacts: [],
  });
  expect(write).toHaveBeenCalledTimes(1);
  expect(cache.list().map((file) => file.name)).toEqual([expect.stringContaining('saved-' + id)]);
});

test('allows a 512 KiB UTF-8 section and refuses one byte more without staging it', async () => {
  const { call, output } = setup();
  const content = '🍒'.repeat(128 * 1024);
  expect((await call({ ...first, content: content + 'x' })).value).toMatchObject({
    code: 'part_too_large',
    message: expect.stringContaining('512 KiB'),
  });
  expect((await call(status)).value).toMatchObject({ code: 'write_missing' });
  expect((await call({ ...first, content })).value).toMatchObject({
    size: 512 * 1024,
    nextPart: 2,
  });
  await call(finish);
  expect(output()).toBe(content + finish.content);
});

test('checks total bytes without saving an oversized final section', async () => {
  const { call, write } = setup();
  const content = 'x'.repeat(256 * 1024);
  for (let part = 1; part <= 20; part++) {
    const result = await call({ mode: 'part', part, content });
    expect(result.value).toMatchObject({
      status: 'staged',
      size: part * content.length,
      nextPart: part + 1,
    });
    expect(result.artifacts).toEqual([]);
  }
  expect((await call({ ...finish, part: 21 })).value).toMatchObject({ code: 'file_too_large' });
  expect((await call(status)).value).toMatchObject({ nextPart: 21, size: 5 * 1024 * 1024 });
  expect(write).not.toHaveBeenCalled();
});

test('a still-pending publication blocks automatic replay until explicitly discarded', async () => {
  const { call, write } = setup();
  await call(first);
  const key = cache.list()[0].name.split('/')[0];
  new File(cache, key + '/publishing').create();
  expect((await call(finish)).value).toMatchObject({ code: 'publication_unknown' });
  expect(write).not.toHaveBeenCalled();
  expect((await call({ mode: 'discard', content: '' })).value).toMatchObject({
    status: 'discarded',
  });
  expect(cache.list()).toHaveLength(0);
});

test('keeps a different reply and conflicting, invalid or oversized sections out of a staged file', async () => {
  const { call, write, reply } = setup();
  await call(first);
  reply('another');
  expect((await call(status)).value).toMatchObject({ code: 'write_missing' });
  reply('reply');
  expect((await call({ ...first, content: 'changed' })).value).toMatchObject({
    code: 'part_conflict',
  });
  expect((await call({ ...finish, part: 3 })).value).toMatchObject({ code: 'part_out_of_order' });
  expect((await call({ ...finish, content: '中'.repeat(175_000) })).value).toMatchObject({
    code: 'part_too_large',
  });
  expect((await call({ ...finish, content: '\uD83D' })).value).toMatchObject({ code: 'not_text' });
  expect((await call(status)).value).toMatchObject({ nextPart: 2, tail: first.content });
  expect((await call({ mode: 'discard', content: '' })).value).toMatchObject({
    status: 'discarded',
  });
  expect((await call(finish)).value).toMatchObject({ code: 'write_missing' });
  expect(write).not.toHaveBeenCalled();
});

test('retains complete sections after a failed save and forwards the version checked on retry', async () => {
  const { call, write, output } = setup();
  await call(first);
  write.mockRejectedValueOnce(DataApiErrorFactory.conflict('Version changed.'));
  await expect(call(finish)).rejects.toMatchObject({ code: 'CONFLICT' });
  expect((await call(status)).value).toMatchObject({ tail: finish.content, nextPart: 3 });
  const result = await call({
    mode: 'finish',
    part: 3,
    content: '',
    base_file_entry_id: id,
    base_revision: 8,
  });
  expect(result.value).toMatchObject({ status: 'created', operation: 'overwrite' });
  expect(write).toHaveBeenLastCalledWith(
    expect.objectContaining({
      mode: 'overwrite',
      baseFileEntryId: id,
      baseUpdatedAt: 8,
      path: filename,
    }),
    expect.any(AbortSignal),
  );
  expect(output()).toBe(first.content + finish.content);
});

test('an interruption before acknowledging the new part leaves the previous boundary intact', async () => {
  const { call, write } = setup();
  await call(first);
  const controller = new AbortController();
  const original = File.prototype.write;
  const spy = jest
    .spyOn(File.prototype, 'write')
    .mockImplementationOnce(async function (this: File, content) {
      await original.call(this, content);
      controller.abort(new Error('cancelled'));
    });
  try {
    await expect(call(finish, controller.signal)).rejects.toThrow('cancelled');
    expect((await call(status)).value).toMatchObject({ nextPart: 2, tail: first.content });
    expect(write).not.toHaveBeenCalled();
  } finally {
    spy.mockRestore();
  }
});

test('isolates conversation-only segmented writes and inherits save_to_library=false on finish', async () => {
  const { call, write } = setup();
  write.mockImplementationOnce(
    async ({ data, saveToLibrary }: { data: File; saveToLibrary?: boolean }) => {
      const entry = FileEntrySchema.parse({
        id,
        filename,
        size: data.size,
        mediaType: 'text/plain',
        provenance: 'generated',
        isConversationOnly: saveToLibrary === false ? true : undefined,
        createdAt: 1,
        updatedAt: 1,
      });
      return { entry, filename, effect: 'file_created' };
    },
  );

  await call({ ...first, save_to_library: false });
  const conflict = await call({ ...finish, save_to_library: true });
  expect(conflict.value).toMatchObject({ status: 'error', code: 'write_missing' });
  expect(write).not.toHaveBeenCalled();

  const finished = await call(finish);
  expect(write).toHaveBeenCalledTimes(1);
  expect(write).toHaveBeenLastCalledWith(
    expect.objectContaining({ saveToLibrary: false, path: filename }),
    expect.any(AbortSignal),
  );
  expect(finished.value).toMatchObject({ status: 'created', savedToLibrary: false });

  const replay = await call({ ...finish, save_to_library: false });
  expect(replay.value).toMatchObject({
    status: 'published',
    savedToLibrary: false,
    fileEntryId: id,
  });

  const libId = '00000000-0000-7000-8000-000000000009';
  write.mockImplementationOnce(async ({ data }: { data: File }) => {
    const entry = FileEntrySchema.parse({
      id: libId,
      filename,
      size: data.size,
      mediaType: 'text/plain',
      provenance: 'generated',
      createdAt: 1,
      updatedAt: 1,
    });
    return { entry, filename, effect: 'file_created' };
  });
  await call(first);
  const libFinished = await call(finish);
  expect(write).toHaveBeenCalledTimes(2);
  expect(write).toHaveBeenLastCalledWith(
    expect.objectContaining({ saveToLibrary: true, path: filename }),
    expect.any(AbortSignal),
  );
  expect(libFinished.value).toMatchObject({ status: 'created', fileEntryId: libId });
  expect(libFinished.value).not.toHaveProperty('savedToLibrary');
});
