import { storageMutationGate } from '@/backend/core/storage/StorageMutationGate';
import type { SystemSharedFile } from '@/shared/contracts/systemEntry';

import type {
  NativeSystemEntry,
  SystemIntegrationNativeModule,
} from '../../../../../modules/system-integration';
import { createSystemEntryModule } from '../createSystemEntryModule';

const id = '42f7f701-37d6-4731-b7a8-8e7f3040be55';
const file: SystemSharedFile = {
  fileEntryId: 'ac3a0b0e-1f30-4e5c-8a51-6d0f51a5b2c7',
  mediaType: 'image/jpeg',
  name: 'photo.jpg',
  size: 1024,
  uri: 'file:///library/photo.jpg',
};

function setup() {
  const entry: NativeSystemEntry = {
    version: 1,
    id,
    createdAt: Date.now(),
    kind: 'share.receive',
    text: 'hello',
    files: [
      { uri: 'file:///staged/photo.jpg', name: 'photo.jpg', mediaType: 'image/jpeg', size: 1024 },
    ],
  };
  const native = {
    claimNextEntry: jest.fn(async () => entry),
    completeEntry: jest.fn(async () => {}),
    releaseEntry: jest.fn(async () => {}),
    addListener: jest.fn(() => ({ remove: jest.fn() })),
  };
  const importFiles = jest.fn(async (_entry: NativeSystemEntry, _signal: AbortSignal) => [file]);
  const runtime = createSystemEntryModule({
    importFiles,
    native: native as unknown as SystemIntegrationNativeModule,
  });
  return { runtime, native, importFiles };
}

test('claiming reserves a share without importing until accepted, then drops staging', async () => {
  const { runtime, native, importFiles } = setup();

  const share = await runtime.module.claimNext();

  expect(share).toEqual({ kind: 'share.receive', id });
  expect(importFiles).not.toHaveBeenCalled();
  expect(native.completeEntry).not.toHaveBeenCalled();
  expect(native.releaseEntry).not.toHaveBeenCalled();

  const action = await runtime.module.accept(id);

  expect(action).toEqual({ kind: 'share.receive', text: 'hello', files: [file] });
  expect(importFiles).toHaveBeenCalledTimes(1);
  expect(native.completeEntry).toHaveBeenCalledWith(id);
  expect(native.releaseEntry).not.toHaveBeenCalled();
  await runtime.dispose();
});

test('discarding a reserved share removes staging without importing files', async () => {
  const { runtime, native, importFiles } = setup();

  const share = await runtime.module.claimNext();
  expect(share).toEqual({ kind: 'share.receive', id });

  await runtime.module.discard(id);

  expect(importFiles).not.toHaveBeenCalled();
  expect(native.completeEntry).toHaveBeenCalledWith(id);
  await expect(runtime.module.accept(id)).rejects.toThrow(`System share is unavailable: ${id}`);
  await runtime.dispose();
  expect(native.releaseEntry).not.toHaveBeenCalled();
});

test('a share reports receiving only while an accepted share imports its attachments', async () => {
  const { runtime, importFiles } = setup();
  const observed: boolean[] = [];
  runtime.module.subscribeReceiving(() => observed.push(runtime.module.isReceiving()));
  let finish!: () => void;
  importFiles.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve([file]);
      }),
  );

  await runtime.module.claimNext();
  expect(runtime.module.isReceiving()).toBe(false);
  const accept = runtime.module.accept(id);
  await Promise.resolve();
  expect(runtime.module.isReceiving()).toBe(true);
  finish();
  await accept;

  expect(runtime.module.isReceiving()).toBe(false);
  expect(observed).toEqual([true, false]);
  await runtime.dispose();
});

test('an import failure on accept leaves the share staged for a later claim', async () => {
  const { runtime, native, importFiles } = setup();
  importFiles.mockRejectedValueOnce(new Error('disk full'));

  await runtime.module.claimNext();
  await expect(runtime.module.accept(id)).rejects.toThrow('System share import failed');
  expect(native.releaseEntry).toHaveBeenCalledWith(id);
  expect(native.completeEntry).not.toHaveBeenCalled();
  await runtime.dispose();
});

test('a frozen accept releases the reservation without starting an import and can be retried', async () => {
  const { runtime, native, importFiles } = setup();
  const receiving = jest.fn();
  runtime.module.subscribeReceiving(receiving);
  await runtime.module.claimNext();
  const thaw = storageMutationGate.freeze();
  try {
    await expect(runtime.module.accept(id)).rejects.toThrow('System share import failed');
    expect(importFiles).not.toHaveBeenCalled();
    expect(receiving).not.toHaveBeenCalled();
    expect(native.releaseEntry).toHaveBeenCalledWith(id);
    expect(native.completeEntry).not.toHaveBeenCalled();
  } finally {
    thaw();
  }

  await runtime.module.claimNext();
  await expect(runtime.module.accept(id)).resolves.toMatchObject({ files: [file] });
  expect(native.completeEntry).toHaveBeenCalledWith(id);
  await runtime.dispose();
});

test('a freeze while importing keeps staging even when the last file succeeds', async () => {
  const { runtime, native, importFiles } = setup();
  const imported = Promise.withResolvers<SystemSharedFile[]>();
  importFiles.mockReturnValueOnce(imported.promise);
  await runtime.module.claimNext();
  const accepting = runtime.module.accept(id);
  expect(importFiles).toHaveBeenCalledTimes(1);
  const thaw = storageMutationGate.freeze();
  try {
    imported.resolve([file]);
    await expect(accepting).rejects.toThrow('System share import failed');
    expect(native.completeEntry).not.toHaveBeenCalled();
    expect(native.releaseEntry).toHaveBeenCalledWith(id);
    expect(runtime.module.isReceiving()).toBe(false);
  } finally {
    thaw();
    await runtime.dispose();
  }
});

test('an invalid entry does not block the next valid share in the same pass', async () => {
  const { runtime, native } = setup();
  const rejectedId = '6720369c-029e-42f1-9d41-89f2873dbe5a';
  native.claimNextEntry.mockResolvedValueOnce({
    version: 1,
    id: rejectedId,
    createdAt: Date.now(),
    kind: 'share.receive',
    text: '',
    files: [],
  });

  const share = await runtime.module.claimNext();

  expect(share).toEqual({ kind: 'share.receive', id });
  expect(native.completeEntry).toHaveBeenCalledWith(rejectedId);
  await runtime.dispose();
  expect(native.releaseEntry).toHaveBeenCalledWith(id);
});

test('disposal aborts an in-flight import and releases both active and unaccepted shares', async () => {
  const { runtime, native, importFiles } = setup();
  let observed: AbortSignal | undefined;
  importFiles.mockImplementationOnce(
    (_entry, signal) =>
      new Promise((_resolve, reject) => {
        observed = signal;
        signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      }),
  );

  await runtime.module.claimNext();
  const accept = runtime.module.accept(id);
  await Promise.resolve();
  await runtime.dispose();

  await expect(accept).rejects.toThrow('System share import failed');
  expect(observed?.aborted).toBe(true);
  expect(native.releaseEntry).toHaveBeenCalledWith(id);
});

test('disposal retains staging even if the last attachment finishes importing successfully', async () => {
  const { runtime, native, importFiles } = setup();
  let finish!: () => void;
  importFiles.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve([file]);
      }),
  );
  await runtime.module.claimNext();
  const accept = runtime.module.accept(id);
  const rejected = expect(accept).rejects.toThrow('System share import failed');
  await Promise.resolve();

  const disposing = runtime.dispose();
  finish();
  await rejected;
  await disposing;

  expect(native.completeEntry).not.toHaveBeenCalled();
  expect(native.releaseEntry).toHaveBeenCalledWith(id);
  expect(runtime.module.isReceiving()).toBe(false);
});
