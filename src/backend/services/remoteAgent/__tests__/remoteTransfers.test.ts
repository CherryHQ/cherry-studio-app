import { mkdtempSync, readFileSync, rmSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { type AgentUploadState } from '@cherrystudio/remote-protocol/agent';

import { RemoteAgentCommandJournal } from '@/backend/data/services/remoteAgentCommandJournal';
import { FileEntryIdSchema } from '@/shared/data/types/file';

import { RemoteAgentError } from '../RemoteAgentError';
import { RemoteAttachmentDrafts } from '../RemoteAttachmentDrafts';
import { integrity, type AgentRequest } from '../remoteContent';
import { createAttachmentDownloader, downloadAttachment } from '../remoteDownloads';
import { uploadAttachments, type SavedUpload, type RemoteUploadFiles } from '../remoteUploads';

const mockNativeReads: number[] = [];

jest.mock('expo-file-system', () => {
  const fs = jest.requireActual<typeof import('node:fs')>('node:fs');
  const path = jest.requireActual<typeof import('node:path')>('node:path');
  const root = jest.requireActual<typeof import('node:os')>('node:os').tmpdir();
  const location = (parts: any[]) =>
    path.join(...parts.map((part) => (typeof part === 'string' ? part : part.uri)));
  class Directory {
    uri: string;
    constructor(...parts: any[]) {
      this.uri = location(parts);
    }
    get exists() {
      return fs.existsSync(this.uri);
    }
    create() {
      fs.mkdirSync(this.uri, { recursive: true });
    }
    delete() {
      fs.rmSync(this.uri, { recursive: true, force: true });
    }
  }
  class File {
    uri: string;
    constructor(...parts: any[]) {
      this.uri = location(parts);
    }
    get exists() {
      return fs.existsSync(this.uri);
    }
    get size() {
      return fs.statSync(this.uri).size;
    }
    create() {
      fs.writeFileSync(this.uri, '');
    }
    delete() {
      fs.rmSync(this.uri, { force: true });
    }
    moveSync(destination: File) {
      fs.renameSync(this.uri, destination.uri);
      this.uri = destination.uri;
    }
    open() {
      const fd = fs.openSync(this.uri, 'r+');
      return {
        offset: 0,
        readBytesSync(size: number) {
          mockNativeReads.push(size);
          if (size > 1024 * 1024) throw new Error('Unbounded native read');
          const bytes = Buffer.alloc(size);
          const count = fs.readSync(fd, bytes, 0, size, this.offset);
          this.offset += count;
          return bytes.subarray(0, count);
        },
        writeBytesSync(bytes: Uint8Array) {
          this.offset += fs.writeSync(fd, bytes, 0, bytes.length, this.offset);
        },
        close() {
          fs.closeSync(fd);
        },
      };
    }
  }
  return { File, Directory, Paths: { cache: root } };
});

let root: string;
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'mobile-transfer-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));
const attachment = {
  fileEntryId: FileEntryIdSchema.parse('12345678-1234-4234-8234-123456789abc'),
  name: 'archive.zip',
  mediaType: 'application/zip',
};

it('downloads exact binary bytes in bounded windows and rejects a corrupt final digest', async () => {
  const bytes = Buffer.alloc(24_576 * 9 + 5, 192);
  const ref = {
    contentId: 'message:0',
    revision: '1',
    byteLength: String(bytes.length),
    sha256: integrity.sha256(bytes),
    mediaType: 'application/zip',
  };
  let corrupt = false;
  const request = (async (_method: string, params: any) => {
    const start = Number(params.offset);
    const chunk = Buffer.from(bytes.subarray(start, start + params.maxBytes));
    if (corrupt && start === 0) chunk[0] = 0;
    return {
      contentId: ref.contentId,
      revision: ref.revision,
      sha256: ref.sha256,
      offset: String(start),
      nextOffset: String(start + chunk.length),
      eof: start + chunk.length === bytes.length,
      dataBase64: chunk.toString('base64'),
    };
  }) as AgentRequest;
  const uri = await downloadAttachment(
    request,
    'session',
    ref,
    'archive.zip',
    new AbortController().signal,
  );
  try {
    expect(readFileSync(uri)).toEqual(bytes);
  } finally {
    rmSync(path.dirname(uri), { recursive: true });
  }
  corrupt = true;
  await expect(
    downloadAttachment(request, 'session', ref, '../escape.zip', new AbortController().signal),
  ).rejects.toMatchObject({ code: 'PROTOCOL_ERROR' });
});

it('reuses verified downloads across reopen and scope recreation, isolates desktops and redownloads evicted files', async () => {
  const bytes = Buffer.from('verified original bytes');
  const ref = {
    contentId: root,
    revision: '1',
    byteLength: String(bytes.length),
    sha256: integrity.sha256(bytes),
    mediaType: 'text/plain',
  };
  let reads = 0;
  const request = (async () => {
    reads++;
    return {
      ...ref,
      offset: '0',
      nextOffset: String(bytes.length),
      eof: true,
      dataBase64: bytes.toString('base64'),
    };
  }) as AgentRequest;
  const download = createAttachmentDownloader();
  const read = (fn = download, binding = 'desktop-a') =>
    fn(binding, request, 's', ref, 'original.txt', new AbortController().signal);
  const [first, concurrent] = await Promise.all([read(), read()]);
  expect(first).toBe(concurrent);
  expect(await read()).toBe(first);
  expect(await read(createAttachmentDownloader())).toBe(first);
  expect(reads).toBe(1);
  expect(readFileSync(first)).toEqual(bytes);
  const other = await read(download, 'desktop-b');
  expect(other).not.toBe(first);
  expect(reads).toBe(2);
  rmSync(first);
  expect(await read()).toBe(first);
  expect(reads).toBe(3);
  for (const uri of [first, other]) rmSync(path.dirname(uri), { recursive: true, force: true });
});

it('closing one consumer does not cancel a shared download, while closing all removes partial bytes', async () => {
  const bytes = Buffer.from('shared');
  const ref = {
    contentId: root,
    revision: '2',
    byteLength: String(bytes.length),
    sha256: integrity.sha256(bytes),
    mediaType: 'text/plain',
  };
  let reply!: () => void;
  let transferSignal!: AbortSignal;
  const request = (async (_method: unknown, _params: unknown, signal: AbortSignal) => {
    transferSignal = signal;
    await new Promise<void>((resolve) => {
      reply = resolve;
    });
    return {
      ...ref,
      offset: '0',
      nextOffset: String(bytes.length),
      eof: true,
      dataBase64: bytes.toString('base64'),
    };
  }) as AgentRequest;
  const download = createAttachmentDownloader();
  const first = new AbortController();
  const second = new AbortController();
  const a = download('pc', request, 's', ref, 'shared.txt', first.signal);
  const rejected = expect(a).rejects.toMatchObject({ name: 'AbortError' });
  const b = download('pc', request, 's', ref, 'shared.txt', second.signal);
  await Promise.resolve();
  first.abort();
  await rejected;
  expect(transferSignal.aborted).toBe(false);
  reply();
  const uri = await b;
  expect(readFileSync(uri)).toEqual(bytes);
  rmSync(path.dirname(uri), { recursive: true, force: true });

  const last = new AbortController();
  const c = download('pc', request, 's', ref, 'shared.txt', last.signal);
  const cancelled = expect(c).rejects.toMatchObject({ name: 'AbortError' });
  await Promise.resolve();
  last.abort();
  await cancelled;
  expect(transferSignal.aborted).toBe(true);
  reply();
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(existsSync(path.dirname(uri)) ? readdirSync(path.dirname(uri)) : []).toEqual([]);
  rmSync(path.dirname(uri), { recursive: true, force: true });
});

it.each(['applied', 'absent', 'remove', 'unknown'] as const)(
  'reconciles an explicit preupload create after downgrade: %s',
  async (outcome) => {
    const target = {
      agentId: 'agent',
      workspace: { kind: 'system' as const },
      model: { providerId: 'p', modelId: 'm' },
    };
    const applied = {
      status: 'applied',
      sessionId: 'original-session',
      method: 'agent.sessions.create',
    };
    let downgraded = false;
    const request = jest.fn(
      async (method: string, params: { commandId: string; model?: unknown }) => {
        if (method === 'agent.sessions.create') {
          if (!downgraded) throw new RemoteAgentError('CONNECTION_LOST', true);
          if (params.model) throw new RemoteAgentError('UPGRADE_REQUIRED');
          return { ...applied, commandId: params.commandId, sessionId: 'default-session' };
        }
        if (method === 'agent.commands.get') {
          if (outcome === 'unknown') throw new RemoteAgentError('CONNECTION_LOST', true);
          if (outcome === 'absent' || outcome === 'remove') throw new RemoteAgentError('NOT_FOUND');
          return { ...applied, commandId: params.commandId };
        }
        throw new Error(method);
      },
    );
    let saved: string | undefined;
    const journal = {
      read: () => saved,
      write: (_key: string, value: string) => {
        saved = value;
      },
    } as unknown as RemoteAgentCommandJournal;
    const open = () =>
      new RemoteAttachmentDrafts(
        'binding',
        journal,
        { resolve: async () => undefined } as unknown as RemoteUploadFiles,
        request as unknown as AgentRequest,
        new AbortController().signal,
        () => {},
        async () => ({ write: jest.fn() }),
      );
    let tasks = open();
    tasks.stage('draft:a', target, [attachment]);
    await tasks.drain();
    const createId = request.mock.calls[0][1].commandId;
    tasks.stop();
    downgraded = true;
    if (outcome === 'remove') {
      // An older installation had already persisted the local capability failure.
      const rows = JSON.parse(saved!);
      rows[0].blocked = true;
      rows[0].error = 'UPGRADE_REQUIRED';
      saved = JSON.stringify(rows);
    }
    tasks = open();
    tasks.recover();
    await tasks.drain();
    expect(request).toHaveBeenCalledWith(
      'agent.commands.get',
      { commandId: createId },
      expect.anything(),
    );
    const row = tasks.get()[0];
    expect(row.canReviseModel).toBe(outcome === 'absent' || outcome === 'remove');
    if (outcome === 'applied') expect(row.sessionId).toBe('original-session');
    if (outcome === 'remove') {
      const count = request.mock.calls.length;
      tasks.stage('draft:a', target, []);
      await tasks.drain();
      expect(tasks.get()).toEqual([]);
      expect(request).toHaveBeenCalledTimes(count);
    } else if (outcome === 'absent') {
      tasks.stage('draft:a', { agentId: 'agent', workspace: target.workspace }, [attachment]);
      await tasks.drain();
      expect(tasks.get()[0]).toMatchObject({
        sessionId: 'default-session',
        items: [{ fileEntryId: attachment.fileEntryId }],
      });
      const replacement = request.mock.calls.findLast(
        ([method]) => method === 'agent.sessions.create',
      )![1];
      expect(replacement.commandId).not.toBe(createId);
      expect(replacement).not.toHaveProperty('model');
    } else {
      expect(() =>
        tasks.stage('draft:a', { agentId: 'agent', workspace: target.workspace }, [attachment]),
      ).toThrow('CONFLICT');
    }
    tasks.stop();
  },
);

it('changes the create command only after a definitive model rejection and keeps the selected files', async () => {
  const create = jest
    .fn()
    .mockRejectedValueOnce(new RemoteAgentError('CONNECTION_LOST', true))
    .mockResolvedValueOnce({ status: 'rejected', error: { reason: 'MODEL_UNAVAILABLE' } })
    .mockRejectedValueOnce(new RemoteAgentError('CONNECTION_LOST', true));
  const tasks = new RemoteAttachmentDrafts(
    'binding',
    { read: () => undefined, write: jest.fn() } as unknown as RemoteAgentCommandJournal,
    {} as RemoteUploadFiles,
    create,
    new AbortController().signal,
    () => {},
    async () => ({ write: jest.fn() }),
  );
  const target = {
    agentId: 'a',
    workspace: { kind: 'system' as const },
    model: { providerId: 'p', modelId: 'gone' },
  };
  const followDefault = { agentId: 'a', workspace: target.workspace };
  tasks.stage('draft:d', target, [attachment]);
  await tasks.drain();
  expect(() => tasks.stage('draft:d', followDefault, [attachment])).toThrow('CONFLICT');
  tasks.recover();
  await tasks.drain();
  expect(create.mock.calls[1][1]).toEqual(create.mock.calls[0][1]);
  expect(tasks.get()[0].items[0].error).toBe('MODEL_UNAVAILABLE');
  tasks.stage('draft:d', followDefault, [attachment]);
  await tasks.drain();
  expect(create.mock.calls[2][1]).toEqual({ ...followDefault, commandId: expect.any(String) });
  expect(create.mock.calls[2][1].commandId).not.toBe(create.mock.calls[0][1].commandId);
  expect(tasks.get()[0].items[0].fileEntryId).toBe(attachment.fileEntryId);
  tasks.stop();
});

it.each([
  { checksumAlgorithm: 'sha256' as const, reorder: false, newSession: false },
  { checksumAlgorithm: 'sha256' as const, reorder: true, newSession: false },
  { checksumAlgorithm: undefined, reorder: false, newSession: false },
  { checksumAlgorithm: undefined, reorder: true, newSession: false },
  { checksumAlgorithm: 'sha256' as const, reorder: true, newSession: true },
])(
  'uploads selected bytes and restores readiness %# with checksum $checksumAlgorithm and reordered fields $reorder',
  async ({ checksumAlgorithm: initialChecksumAlgorithm, reorder, newSession }) => {
    let checksumAlgorithm = initialChecksumAlgorithm;
    const uri = path.join(root, 'selected.zip');
    const bytes = Buffer.from('selected before Send');
    writeFileSync(uri, bytes);
    const storage = new Map<string, string>();
    const journal = new RemoteAgentCommandJournal({
      getString: (key) => storage.get(key),
      set: (key, value) => {
        storage.set(key, String(value));
      },
      remove: (key) => storage.delete(key),
      getAllKeys: () => [...storage.keys()],
    });
    let draft: any;
    let upload: AgentUploadState | undefined;
    const received: Buffer[] = [];
    const cancelled: string[] = [];
    const createParams: { commandId: string; model?: unknown }[] = [];
    const target = {
      agentId: 'agent',
      workspace: { kind: 'system' as const },
      model: { providerId: 'provider', modelId: 'chosen' },
    };
    const request = (async (method: string, params: any) => {
      params = JSON.parse(JSON.stringify(params));
      if (method === 'agent.sessions.create') {
        createParams.push(params);
        return { status: 'applied', sessionId: 'session' };
      }
      if (method === 'agent.attachments.present') {
        draft = params;
        return { accepted: true };
      }
      if (method === 'agent.uploads.get') {
        if (!upload) throw new RemoteAgentError('NOT_FOUND');
        return upload;
      }
      if (method === 'agent.uploads.cancel') {
        cancelled.push(params.uploadId);
        upload = undefined;
        received.length = 0;
        return { cancelled: true };
      }
      if (method === 'agent.uploads.prepare') {
        expect(draft.items[0].uploadId).toBe(params.uploadId);
        expect(params.draftId).toBeUndefined();
        expect(params.checksumAlgorithm).toBe(checksumAlgorithm);
        if (!checksumAlgorithm) expect(params).not.toHaveProperty('checksumAlgorithm');
        upload = {
          uploadId: params.uploadId,
          state: 'receiving',
          ...(checksumAlgorithm ? { checksumAlgorithm } : {}),
          committedOffset: '0',
          writerEpoch: '0',
          expiresAt: new Date(Date.now() + 60000).toISOString(),
        };
      } else if (method === 'agent.uploads.resume') upload = { ...upload!, writerEpoch: '1' };
      else if (method === 'agent.uploads.complete') {
        if (checksumAlgorithm) expect(params.expectedSha256).toBe(integrity.sha256(bytes));
        else expect(params).not.toHaveProperty('expectedSha256');
        upload = { ...upload!, state: 'ready', sha256: integrity.sha256(Buffer.concat(received)) };
      } else throw new Error(`Selection must not send a message: ${method}`);
      return reorder ? Object.fromEntries(Object.entries(upload!).toReversed()) : upload;
    }) as AgentRequest;
    const transport = async () => ({
      checksumAlgorithm,
      write: async (input: any) => {
        received.push(Buffer.from(input.bytes));
        upload = { ...upload!, committedOffset: String(Buffer.concat(received).length) };
        return { ok: true as const, requestId: 'ack', ...upload };
      },
    });
    const files = {
      hashFile: jest.fn(async () => integrity.sha256(readFileSync(uri))),
      resolve: async () => ({ uri, entry: { id: attachment.fileEntryId, provenance: 'imported' } }),
      prepareUploadSource: async () => ({
        uri,
        entry: { id: attachment.fileEntryId, provenance: 'imported' },
      }),
    } as unknown as RemoteUploadFiles;
    let tasks = new RemoteAttachmentDrafts(
      'phone:grant:attachments',
      journal,
      files,
      request,
      new AbortController().signal,
      () => {},
      transport,
    );
    const key = newSession ? 'draft:new' : 'session:session';
    const destination = newSession ? target : { sessionId: 'session' };
    tasks.stage(key, destination, [attachment]);
    expect(tasks.get()[0].items[0].state).toBe('uploading');
    expect(() => tasks.ready(key, [attachment])).toThrow();
    await tasks.drain();
    expect(Buffer.concat(received).equals(bytes)).toBe(true);
    const ready = tasks.ready(key, [attachment]);
    tasks.stop();
    tasks = new RemoteAttachmentDrafts(
      'phone:grant:attachments',
      journal,
      files,
      request,
      new AbortController().signal,
      () => {},
      transport,
    );
    tasks.recover();
    await tasks.drain();
    tasks.stage(key, destination, [attachment]);
    expect(tasks.ready(key, [attachment])).toEqual(ready);
    if (newSession) {
      expect(createParams).toEqual([{ ...target, commandId: expect.any(String) }]);
      expect(() =>
        tasks.stage(key, { ...target, model: { providerId: 'provider', modelId: 'other' } }, [
          attachment,
        ]),
      ).toThrow('CONFLICT');
    }
    expect(Buffer.concat(received).equals(bytes)).toBe(true);
    expect(jest.mocked(files.hashFile)).toHaveBeenCalledTimes(checksumAlgorithm ? 2 : 0);
    tasks.stop();
    checksumAlgorithm = checksumAlgorithm ? undefined : 'sha256';
    tasks = new RemoteAttachmentDrafts(
      'phone:grant:attachments',
      journal,
      files,
      request,
      new AbortController().signal,
      () => {},
      transport,
    );
    tasks.recover();
    await tasks.drain();
    const migrated = tasks.ready(key, [attachment]);
    expect(migrated.selectionId).toBe(ready.selectionId);
    expect(migrated.uploaded[0].uploadId).not.toBe(ready.uploaded[0].uploadId);
    expect(cancelled).toEqual([ready.uploaded[0].uploadId]);
    expect(Buffer.concat(received).equals(bytes)).toBe(true);
    expect(jest.mocked(files.hashFile)).toHaveBeenCalledTimes(initialChecksumAlgorithm ? 2 : 1);
    tasks.reconcile(new Set([ready.selectionId]));
    tasks.stop();
    const admitted = new RemoteAttachmentDrafts(
      'phone:grant:attachments',
      journal,
      files,
      (async () => {
        throw new Error('Admitted drafts must recover through the command journal');
      }) as AgentRequest,
      new AbortController().signal,
      () => {},
      transport,
    );
    admitted.recover();
    await admitted.drain();
    expect(admitted.get()).toEqual([]);
    admitted.stop();
  },
);

it('persists removal before abort and cannot revive the attachment from a late write after restart', async () => {
  const uri = path.join(root, 'remove.zip');
  writeFileSync(uri, 'removed attachment');
  const storage = new Map<string, string>();
  const journal = new RemoteAgentCommandJournal({
    getString: (key) => storage.get(key),
    set: (key, value) => {
      storage.set(key, String(value));
    },
    remove: (key) => storage.delete(key),
    getAllKeys: () => [...storage.keys()],
  });
  let started!: () => void;
  const writing = new Promise<void>((resolve) => {
    started = resolve;
  });
  let reply!: () => void;
  const pending = new Promise<void>((resolve) => {
    reply = resolve;
  });
  let draft: any;
  let upload: AgentUploadState;
  const request = (async (method: string, params: any) => {
    switch (method) {
      case 'agent.attachments.present':
        draft = params;
        return { accepted: true };
      case 'agent.uploads.cancel':
        return { cancelled: true };
      case 'agent.uploads.get':
        throw new RemoteAgentError('NOT_FOUND');
      case 'agent.uploads.prepare':
        upload = {
          uploadId: params.uploadId,
          state: 'receiving',
          checksumAlgorithm: 'sha256',
          committedOffset: '0',
          writerEpoch: '0',
          expiresAt: new Date(Date.now() + 60000).toISOString(),
        };
        return upload;
      case 'agent.uploads.resume':
        return { ...upload, writerEpoch: '1' };
      default:
        throw new Error(`Removed attachment must not complete or send: ${method}`);
    }
  }) as AgentRequest;
  const transport = async () => ({
    checksumAlgorithm: 'sha256' as const,
    write: async (input: any) => {
      started();
      await pending;
      return {
        ok: true as const,
        requestId: 'ack',
        ...upload,
        writerEpoch: '1',
        committedOffset: String(input.bytes.length),
      };
    },
  });
  const files = {
    hashFile: async () => integrity.sha256(readFileSync(uri)),
    resolve: async () => ({ uri, entry: { id: attachment.fileEntryId, provenance: 'imported' } }),
    prepareUploadSource: async () => ({
      uri,
      entry: { id: attachment.fileEntryId, provenance: 'imported' },
    }),
  } as unknown as RemoteUploadFiles;
  let tasks = new RemoteAttachmentDrafts(
    'removal',
    journal,
    files,
    request,
    new AbortController().signal,
    () => {},
    transport,
  );
  tasks.stage('session:session', { sessionId: 'session' }, [attachment]);
  await writing;
  tasks.stage('session:session', { sessionId: 'session' }, []);
  tasks.stop();
  reply();
  await tasks.drain();
  tasks = new RemoteAttachmentDrafts(
    'removal',
    journal,
    files,
    request,
    new AbortController().signal,
    () => {},
    transport,
  );
  tasks.recover();
  await tasks.drain();
  expect(draft.items).toEqual([]);
  expect(tasks.get()).toEqual([]);
  tasks.stop();
});

it.each([undefined, 'sha256'] as const)(
  'resumes exact binary bytes from the persisted snapshot after a lost ACK with checksum %s',
  async (checksumAlgorithm) => {
    mockNativeReads.length = 0;
    const bytes = Buffer.alloc(2 * 1024 * 1024 + 19, 63);
    const uri = path.join(root, 'snapshot.bin');
    writeFileSync(uri, bytes);
    const snapshotId = '12345678-1234-4234-8234-123456789def';
    const files = {
      hashFile: jest.fn(async () => integrity.sha256(readFileSync(uri))),
      prepareUploadSource: jest.fn(async () => ({
        uri,
        entry: { id: snapshotId, provenance: 'imported' },
      })),
      resolve: async (id: string) => {
        if (id !== snapshotId) throw new Error('Original source must not be reopened');
        return { uri, entry: { id: snapshotId, provenance: 'imported' } };
      },
    } as unknown as RemoteUploadFiles;
    let saved: SavedUpload[] = [];
    let state: AgentUploadState | undefined;
    const received: Uint8Array[] = [];
    let disconnect = true;
    const request = (async (method: string, input: any) => {
      if (method === 'agent.uploads.get') {
        if (!state) throw new RemoteAgentError('NOT_FOUND');
        return state;
      }
      if (method === 'agent.uploads.prepare') {
        expect(input).not.toHaveProperty('sha256');
        expect(input.checksumAlgorithm).toBe(checksumAlgorithm);
        if (!checksumAlgorithm) expect(input).not.toHaveProperty('checksumAlgorithm');
        expect(mockNativeReads).toEqual([]);
        state = {
          uploadId: input.uploadId,
          state: 'receiving',
          ...(checksumAlgorithm ? { checksumAlgorithm } : {}),
          committedOffset: '0',
          writerEpoch: '0',
          expiresAt: new Date().toISOString(),
        };
      } else if (method === 'agent.uploads.resume') {
        state = { ...state!, writerEpoch: String(Number(state!.writerEpoch) + 1) };
      } else if (method === 'agent.uploads.complete') {
        if (checksumAlgorithm) expect(input.expectedSha256).toBe(integrity.sha256(bytes));
        else expect(input).not.toHaveProperty('expectedSha256');
        state = { ...state!, state: 'ready', sha256: integrity.sha256(Buffer.concat(received)) };
      } else throw new Error('Unexpected upload request: ' + method);
      return state;
    }) as AgentRequest;
    const run = () =>
      uploadAttachments(
        [attachment],
        files,
        request,
        new AbortController().signal,
        () => {},
        saved,
        (value) => {
          saved = JSON.parse(JSON.stringify(value));
        },
        async () => ({
          checksumAlgorithm,
          write: async (input) => {
            expect(Number(input.offset)).toBe(Number(state!.committedOffset));
            expect(input.bytes.length).toBeLessThanOrEqual(1024 * 1024);
            received.push(input.bytes);
            state = {
              ...state!,
              committedOffset: String(Number(input.offset) + input.bytes.length),
            };
            if (disconnect) throw new RemoteAgentError('CONNECTION_LOST', true);
            return {
              ok: true,
              requestId: 'ack',
              uploadId: input.uploadId,
              writerEpoch: input.writerEpoch,
              committedOffset: state.committedOffset,
            };
          },
        }),
        'upload',
      );
    await expect(run()).rejects.toMatchObject({ code: 'CONNECTION_LOST' });
    expect(saved[0].sourceFileEntryId).toBe(snapshotId);
    expect(state!.committedOffset).toBe(String(2 * 1024 * 1024));
    disconnect = false;
    await expect(run()).resolves.toEqual([{ uploadId: 'upload' }]);
    expect(Buffer.concat(received).equals(bytes)).toBe(true);
    expect(received.map((chunk) => chunk.length)).toEqual([1048576, 1048576, 19]);
    expect(files.prepareUploadSource).toHaveBeenCalledTimes(1);
    if (!checksumAlgorithm) expect(files.hashFile).not.toHaveBeenCalled();
  },
);

function verifiedUpload() {
  const uri = path.join(root, 'verified.bin');
  writeFileSync(uri, 'source bytes');
  let state: AgentUploadState | undefined;
  let saved: SavedUpload[] = [];
  const writes: number[] = [];
  const completions: string[] = [];
  const files = {
    resolve: async () => ({ uri, entry: { id: attachment.fileEntryId, provenance: 'imported' } }),
    prepareUploadSource: async () => ({
      uri,
      entry: { id: attachment.fileEntryId, provenance: 'imported' },
    }),
    hashFile: jest.fn(async (_id: string, _signal: AbortSignal) =>
      integrity.sha256(readFileSync(uri)),
    ),
  } as unknown as RemoteUploadFiles;
  const request = jest.fn(async (method: string, input: any) => {
    if (method === 'agent.uploads.get') {
      if (!state) throw new RemoteAgentError('NOT_FOUND');
      return state;
    }
    if (method === 'agent.uploads.prepare') {
      state = {
        uploadId: input.uploadId,
        checksumAlgorithm: input.checksumAlgorithm,
        state: 'receiving',
        committedOffset: '0',
        writerEpoch: '0',
        expiresAt: new Date().toISOString(),
      };
    } else if (method === 'agent.uploads.resume') {
      state = { ...state!, writerEpoch: String(Number(state!.writerEpoch) + 1) };
    } else if (method === 'agent.uploads.complete') {
      completions.push(input.expectedSha256);
      state = { ...state!, state: 'ready', sha256: input.expectedSha256 };
    } else throw new Error(method);
    return state;
  });
  const write = jest.fn(async (input: any) => {
    writes.push(Number(input.offset));
    state = { ...state!, committedOffset: String(Number(input.offset) + input.bytes.length) };
    return { ...state, requestId: 'ack', ok: true as const };
  });
  const progress = jest.fn();
  const run = (signal = new AbortController().signal) =>
    uploadAttachments(
      [attachment],
      files,
      request as AgentRequest,
      signal,
      progress,
      saved,
      (value) => {
        saved = structuredClone(value);
      },
      async () => ({ checksumAlgorithm: 'sha256', write }),
    );
  return { uri, files, request, write, progress, run, completions, writes, saved: () => saved };
}

it('starts DATA before native hashing finishes and cannot complete until both readers finish', async () => {
  const task = verifiedUpload();
  let hashDone!: (digest: string) => void;
  jest.mocked(task.files.hashFile).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        hashDone = resolve;
      }),
  );
  const work = task.run();
  while (!task.writes.length) await new Promise((resolve) => setTimeout(resolve, 1));
  await new Promise((resolve) => setTimeout(resolve, 40));
  expect(task.completions).toEqual([]);
  expect(task.progress.mock.calls.at(-1)).toEqual([12, 12, 'verifying']);
  const digest = integrity.sha256(readFileSync(task.uri));
  hashDone(digest);
  await work;
  expect(task.completions).toEqual([digest]);
  expect(task.saved()[0].expectedSha256).toBe(digest);
});

it('rejects a same-size source change before any resume request or DATA', async () => {
  const task = verifiedUpload();
  await task.run();
  writeFileSync(task.uri, 'mutant bytes');
  task.request.mockClear();
  task.writes.length = 0;
  await expect(task.run()).rejects.toMatchObject({ code: 'UPLOAD_SOURCE_CHANGED' });
  expect(task.request.mock.calls).toEqual([]);
  expect(task.writes).toEqual([]);
});

it('aborts and drains native hashing after a lost connection without persisting a late digest', async () => {
  const task = verifiedUpload();
  let hashDone!: (digest: string) => void;
  let nativeCancelled!: () => void;
  const cancelled = new Promise<void>((resolve) => {
    nativeCancelled = resolve;
  });
  jest.mocked(task.files.hashFile).mockImplementationOnce((_id, signal) => {
    signal.addEventListener('abort', nativeCancelled, { once: true });
    return new Promise((resolve) => {
      hashDone = resolve;
    });
  });
  task.write.mockRejectedValueOnce(new RemoteAgentError('CONNECTION_LOST', true));
  let settled = false;
  const work = task.run().finally(() => {
    settled = true;
  });
  const failure = expect(work).rejects.toMatchObject({ code: 'CONNECTION_LOST' });
  await cancelled;
  expect(settled).toBe(false);
  hashDone(integrity.sha256(readFileSync(task.uri)));
  await failure;
  expect(task.saved()[0].expectedSha256).toBeUndefined();
  expect(task.completions).toEqual([]);
});

it('does not accept a ready response with a different desktop digest', async () => {
  const task = verifiedUpload();
  await task.run();
  task.request.mockImplementationOnce(async () => ({
    uploadId: task.saved()[0].metadata.uploadId,
    checksumAlgorithm: 'sha256',
    state: 'ready',
    committedOffset: '12',
    writerEpoch: '1',
    expiresAt: new Date().toISOString(),
    sha256: '0'.repeat(64),
  }));
  await expect(task.run()).rejects.toMatchObject({ code: 'INVALID_ATTACHMENT' });
});

it('rejects an unsupported desktop before retaining, hashing or transmitting source bytes', async () => {
  const task = verifiedUpload();
  await expect(
    uploadAttachments(
      [attachment],
      task.files,
      task.request as AgentRequest,
      new AbortController().signal,
      task.progress,
      [],
      () => {
        throw new Error('Must not persist an unsupported upload');
      },
      async () => {
        throw new RemoteAgentError('UPGRADE_REQUIRED');
      },
    ),
  ).rejects.toMatchObject({ code: 'UPGRADE_REQUIRED' });
  expect(task.request.mock.calls).toEqual([]);
  expect(jest.mocked(task.files.hashFile).mock.calls).toEqual([]);
  expect(task.writes).toEqual([]);
});

it('forwards draft effort during preupload session creation, retries without effort on UPGRADE_REQUIRED, and allows effort updates without CONFLICT', async () => {
  const store = new Map<string, string>();
  const journal = {
    read: (key: string) => store.get(key) ?? null,
    write: (key: string, value: string) => {
      store.set(key, value);
    },
  } as unknown as RemoteAgentCommandJournal;
  const uri = path.join(root, 'effort-attachment.txt');
  writeFileSync(uri, 'hello effort');
  const createParams: Record<string, unknown>[] = [];
  let rejectEffort = false;
  let upload: AgentUploadState | undefined;
  const request = (async (method: string, params: any) => {
    switch (method) {
      case 'agent.sessions.create':
        createParams.push(params);
        if (rejectEffort && 'effort' in params) throw new RemoteAgentError('UPGRADE_REQUIRED');
        return {
          commandId: params.commandId,
          method,
          status: 'applied',
          admittedAt: new Date().toISOString(),
          sessionId: 'sess-effort',
        };
      case 'agent.attachments.present':
        return { accepted: true };
      case 'agent.uploads.get':
        if (!upload) throw new RemoteAgentError('NOT_FOUND');
        return upload;
      case 'agent.uploads.prepare':
        upload = {
          uploadId: params.uploadId,
          state: 'receiving',
          checksumAlgorithm: 'sha256',
          committedOffset: '0',
          writerEpoch: '0',
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        };
        return upload;
      case 'agent.uploads.resume':
        upload = { ...upload!, writerEpoch: '1' };
        return upload;
      case 'agent.uploads.complete':
        upload = {
          ...upload!,
          state: 'ready',
          committedOffset: '12',
          sha256: integrity.sha256(readFileSync(uri)),
        };
        return upload;
      default:
        throw new Error(`Unexpected method ${method}`);
    }
  }) as AgentRequest;
  const transport = async () => ({
    checksumAlgorithm: 'sha256' as const,
    write: async (input: any) => {
      upload = { ...upload!, committedOffset: String(input.bytes.length) };
      return { ok: true as const, requestId: 'ack', ...upload };
    },
  });
  const files = {
    hashFile: async () => integrity.sha256(readFileSync(uri)),
    resolve: async () => ({ uri, entry: { id: attachment.fileEntryId, provenance: 'imported' } }),
    prepareUploadSource: async () => ({
      uri,
      entry: { id: attachment.fileEntryId, provenance: 'imported' },
    }),
  } as unknown as RemoteUploadFiles;

  // 1) v0.15.0: forwards effort on agent.sessions.create and allows later effort change without CONFLICT.
  const drafts = new RemoteAttachmentDrafts(
    'effort-v15',
    journal,
    files,
    request,
    new AbortController().signal,
    () => {},
    transport,
  );
  const prepared = await drafts.prepare(
    'draft:d1',
    {
      agentId: 'a1',
      workspace: { kind: 'registered', id: 'w1' },
      effort: { controlId: 'thought', value: 'high' },
    },
    [attachment],
  );
  expect(createParams[0]).toMatchObject({ effort: { controlId: 'thought', value: 'high' } });
  expect(prepared.createdWithEffort).toEqual({ controlId: 'thought', value: 'high' });

  const rePrepared = await drafts.prepare(
    'draft:d1',
    {
      agentId: 'a1',
      workspace: { kind: 'registered', id: 'w1' },
      effort: { controlId: 'thought', value: 'low' },
    },
    [attachment],
  );
  expect(rePrepared.sessionId).toBe('sess-effort');
  expect(rePrepared.createdWithEffort).toEqual({ controlId: 'thought', value: 'high' });
  drafts.stop();

  // 2) v0.14.1: retries without effort when desktop rejects effort with UPGRADE_REQUIRED.
  rejectEffort = true;
  upload = undefined;
  createParams.length = 0;
  const legacyDrafts = new RemoteAttachmentDrafts(
    'effort-v14',
    journal,
    files,
    request,
    new AbortController().signal,
    () => {},
    transport,
  );
  const legacyPrepared = await legacyDrafts.prepare(
    'draft:d2',
    {
      agentId: 'a1',
      workspace: { kind: 'registered', id: 'w1' },
      effort: { controlId: 'thought', value: 'high' },
    },
    [attachment],
  );
  expect(createParams).toHaveLength(2);
  expect(createParams[0]).toHaveProperty('effort');
  expect(createParams[1]).not.toHaveProperty('effort');
  expect(legacyPrepared.createdWithEffort).toBeUndefined();
  legacyDrafts.stop();
});
