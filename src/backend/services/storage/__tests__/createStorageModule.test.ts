import * as SecureStore from 'expo-secure-store';

import { BackupError } from '@/shared/contracts/backup';
import { StorageError } from '@/shared/contracts/storage';
import { getActiveProfile, setActiveProfile } from '@/shared/data/activeProfile';

import { createStorageModule, type StorageLeaseProbe } from '..';
import type { StorageFileSystem, StorageFsEntry, StorageFsNodeKind } from '../storageFileSystem';
import { normalizeFileUri } from '../storagePathGuard';

jest.mock('expo-secure-store', () => ({
  getItem: jest.fn(),
  setItem: jest.fn(),
  deleteItemAsync: jest.fn(async () => undefined),
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1,
}));

type FakeNode = {
  kind: StorageFsNodeKind;
  size?: number;
  isSymbolicLink?: boolean;
  canonicalUri?: string;
};

class FakeStorageFileSystem implements StorageFileSystem {
  readonly nodes = new Map<string, FakeNode>();
  readonly deletedUris: string[] = [];

  addDir(uri: string, extra?: { isSymbolicLink?: boolean; canonicalUri?: string }) {
    const normalized = normalizeFileUri(uri)!;
    this.ensureParents(normalized);
    this.nodes.set(normalized, { kind: 'directory', ...extra });
  }

  addFile(uri: string, size: number, extra?: { isSymbolicLink?: boolean; canonicalUri?: string }) {
    const normalized = normalizeFileUri(uri)!;
    this.ensureParents(normalized);
    this.nodes.set(normalized, { kind: 'file', size, ...extra });
  }

  private ensureParents(uri: string) {
    const parts = uri
      .replace(/^file:\/\//, '')
      .split('/')
      .filter(Boolean);
    let current = 'file://';
    for (let index = 0; index < parts.length - 1; index++) {
      current += `/${parts[index]}`;
      if (!this.nodes.has(current)) {
        this.nodes.set(current, { kind: 'directory' });
      }
    }
  }

  stat(uri: string): StorageFsEntry | null {
    const normalized = normalizeFileUri(uri);
    if (!normalized) return null;
    const node = this.nodes.get(normalized);
    if (!node) return null;
    return node;
  }

  async list(directoryUri: string): Promise<string[]> {
    const prefix = `${directoryUri}/`;
    const names: string[] = [];
    for (const uri of this.nodes.keys()) {
      if (!uri.startsWith(prefix)) continue;
      const name = uri.slice(prefix.length);
      if (name && !name.includes('/')) names.push(decodeURIComponent(name));
    }
    return names;
  }

  async fileSize(uri: string) {
    return this.nodes.get(uri)?.size ?? null;
  }

  deleteFile(uri: string): number | null {
    const node = this.nodes.get(uri);
    if (!node) return null;
    if (node.kind !== 'file') throw new Error('Not a regular file');
    this.deletedUris.push(uri);
    this.nodes.delete(uri);
    return node.size ?? 0;
  }

  resolveCanonicalUri(uri: string): string | null {
    const normalized = normalizeFileUri(uri);
    if (!normalized) return null;
    return this.nodes.get(normalized)?.canonicalUri ?? normalized;
  }
}

function createHarness(overrides?: {
  fs?: FakeStorageFileSystem;
  workingStorageBytes?: number;
  clearWorkingStorage?: () => Promise<void>;
  voiceModelBaseDir?: string | null;
  leases?: Partial<StorageLeaseProbe>;
}) {
  const fs = overrides?.fs ?? new FakeStorageFileSystem();
  let workingBytes = overrides?.workingStorageBytes ?? 0;
  const clearWorkingStorage =
    overrides?.clearWorkingStorage ??
    jest.fn(async () => {
      workingBytes = 0;
    });
  const storage = createStorageModule({
    fs,
    now: () => 1_700_000_000_000,
    getWorkingStorageSize: async () => workingBytes,
    clearWorkingStorage,
    paths: {
      getCacheRootUri: () => 'file:///cache',
      getDatabaseDirectoryUri: () => 'file:///documents/SQLite',
      getProfileRootUri: () => 'file:///documents',
      getStorageDirectoryUri: () => 'file:///documents',
      getVoiceModelBaseDirectoryUri: async () =>
        overrides?.voiceModelBaseDir === undefined ? 'file:///models' : overrides.voiceModelBaseDir,
    },
    leases: {
      isStorageMutationGateFrozen: () => false,
      isBackupActive: () => false,
      hasPendingAgentWork: () => false,
      hasPendingSshStorageWork: () => false,
      hasPendingFileImport: () => false,
      hasActiveDocumentExport: () => false,
      getActiveDownloadDestinations: () => [],
      hasPendingConversationImport: () => false,
      hasPendingSkillStorageWork: () => false,
      isVoiceActive: () => false,
      getActiveDiagnosticTemporaryRootUri: () => undefined,
      ...overrides?.leases,
    },
  });

  return {
    fs,
    storage,
    clearWorkingStorage,
    setWorkingBytes(next: number) {
      workingBytes = next;
    },
  };
}

describe('createStorageModule', () => {
  test('keeps card snapshots on this device under the original profile-scoped keys', async () => {
    const { storage } = createHarness();
    const previous = getActiveProfile();
    const entries = new Map<string, string>();
    jest.mocked(SecureStore.getItem).mockImplementation((key) => entries.get(key) ?? null);
    jest.mocked(SecureStore.setItem).mockImplementation((key, value) => {
      entries.set(key, value);
    });
    jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async (key) => {
      entries.delete(key);
    });
    try {
      const text = { $note: 'private' };
      const ref = storage.saveCardTextSnapshot('draft', text)!;
      expect(SecureStore.setItem).toHaveBeenCalledWith('card.draft.' + ref, JSON.stringify(text), {
        keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      });
      setActiveProfile({
        id: 'ent-1',
        address: 'https://ent.example.com',
        identity: { deployment: 'dep', subject: 'sub', authentication: 'password' },
      });
      expect(storage.readCardTextSnapshot('draft', ref)).toBeNull();
      setActiveProfile(previous);
      expect(storage.readCardTextSnapshot('draft', ref)).toEqual(text);
      expect(await storage.removeCardTextSnapshot('draft', ref)).toBe(true);
      expect(storage.readCardTextSnapshot('draft', ref)).toBeNull();
    } finally {
      setActiveProfile(previous);
    }
  });

  test('reports unreadable card text and failed device writes or removals', async () => {
    const { storage } = createHarness();
    jest.mocked(SecureStore.getItem).mockReturnValueOnce('{"$note":42}');
    expect(storage.readCardTextSnapshot('draft', 'ref')).toBeNull();
    jest.mocked(SecureStore.setItem).mockImplementationOnce(() => {
      throw new Error('locked');
    });
    expect(storage.saveCardTextSnapshot('draft', { $note: 'private' })).toBeNull();
    jest.mocked(SecureStore.deleteItemAsync).mockRejectedValueOnce(new Error('locked'));
    expect(await storage.removeCardTextSnapshot('draft', 'ref')).toBe(false);
  });

  test('counts installed skills and both preview caches once, separately from reclaimable storage', async () => {
    const fs = new FakeStorageFileSystem();
    // Conversations: cherry.db + WAL + SHM + avatars + chat background + FilePreviewImages
    fs.addFile('file:///documents/SQLite/cherry.db', 4_000);
    fs.addFile('file:///documents/SQLite/cherry.db-wal', 500);
    fs.addFile('file:///documents/SQLite/cherry.db-shm', 100);
    fs.addFile('file:///documents/user-avatar/me.webp', 300);
    fs.addFile('file:///documents/agent-avatars/bot.webp', 200);
    fs.addFile('file:///documents/chat-backgrounds/bg.webp', 900);
    fs.addFile('file:///cache/FilePreviewImages/v1_a_1.webp', 1_000);
    fs.addFile('file:///cache/FilePreview/quicklook.png', 450);
    fs.addFile('file:///documents/profiles/other/Data/Skills/private/SKILL.md', 10_000);

    // Files: managed file library
    fs.addFile('file:///documents/Data/Files/report.docx', 8_000);
    fs.addFile('file:///documents/Data/Files/painting.png', 12_000);

    // Durable non-cache data (skills, ssh) must not inflate tempCache
    fs.addFile('file:///documents/Data/Skills/demo/SKILL.md', 5_000);
    fs.addFile('file:///documents/ssh/profiles.mmkv', 2_000);

    // Voice models: SenseVoiceSmall
    fs.addFile('file:///models/sensevoice-int8-2024-07-17/model.int8.onnx', 50_000);
    fs.addFile('file:///models/sensevoice-int8-2024-07-17/tokens.txt', 500);

    // Temp cache: Pi working storage (6_000) + allowlisted cache dirs/entries
    fs.addFile('file:///cache/PdfText/doc.json', 2_500);
    fs.addFile('file:///cache/DocumentExport/run1/out.pdf', 1_500);
    fs.addFile('file:///cache/deepseek-import-abc/export.zip', 1_200);
    fs.addFile('file:///cache/deepseek-asr-1234.wav', 800);

    const { storage } = createHarness({
      fs,
      workingStorageBytes: 6_000,
    });

    const snapshot = await storage.inspect();
    const byId = Object.fromEntries(snapshot.categories.map((category) => [category.id, category]));

    expect(snapshot.categories.map((category) => category.id)).toEqual([
      'conversations',
      'files',
      'voiceModels',
      'miniApps',
      'browserData',
      'tempCache',
    ]);
    expect(byId.conversations?.bytes).toBe(7_450);
    expect(byId.conversations?.clearable).toBe(false);
    expect(byId.files?.bytes).toBe(25_000);
    expect(byId.files?.clearable).toBe(false);
    expect(byId.voiceModels?.bytes).toBe(50_500);
    expect(byId.voiceModels?.clearable).toBe(false);
    expect(byId.miniApps).toEqual({
      id: 'miniApps',
      bytes: 0,
      itemCount: 0,
      available: false,
      clearable: false,
    });
    expect(byId.browserData).toEqual({
      id: 'browserData',
      bytes: 0,
      itemCount: 0,
      available: false,
      clearable: false,
    });
    // Temp cache = 6_000 (Pi) + 2_500 + 1_500 + 1_200 + 800 = 12_000 (no FilePreviewImages!)
    expect(byId.tempCache?.bytes).toBe(12_000);
    expect(byId.tempCache?.clearable).toBe(true);
    expect(snapshot.totalBytes).toBe(7_450 + 25_000 + 50_500 + 12_000);
    expect(snapshot.clearableBytes).toBe(12_000);
  });

  test('accounts for optional directories only when present and never clears them', async () => {
    const { fs, storage } = createHarness();
    fs.addFile('file:///documents/Data/MiniApps/app1/index.html', 4_200);
    fs.addFile('file:///cache/AgentBrowserCache/page.bin', 3_600);
    fs.addFile('file:///cache/PdfText/cache.json', 1_000);

    expect((await storage.clearTempCache()).reclaimedBytes).toBe(1_000);
    const after = await storage.inspect();
    expect(after.categories.find((item) => item.id === 'miniApps')).toMatchObject({
      bytes: 4_200,
      available: true,
      clearable: false,
    });
    expect(after.categories.find((item) => item.id === 'browserData')).toMatchObject({
      bytes: 3_600,
      available: true,
      clearable: false,
    });
    expect(after.totalBytes).toBe(7_800);
  });

  test('One-Tap Clear Cache only removes allowlisted tempCache and never touches chats, files, previews, skills, or voice models', async () => {
    const fs = new FakeStorageFileSystem();
    fs.addFile('file:///documents/SQLite/cherry.db', 10_000);
    fs.addFile('file:///documents/Data/Files/keep.pdf', 9_000);
    fs.addFile('file:///documents/Data/Skills/skill-a/SKILL.md', 2_000);
    fs.addFile('file:///documents/Data/MiniApps/app1/index.html', 3_000);
    fs.addFile('file:///cache/AgentBrowserCache/page.bin', 2_500);
    fs.addFile('file:///cache/FilePreviewImages/thumb.webp', 1_800);
    fs.addFile('file:///cache/DiagnosticScreenshots/draft.png', 1_100);
    fs.addFile('file:///models/sensevoice-int8-2024-07-17/model.int8.onnx', 50_000);

    // Clearable temp cache items
    const speechTempId = '8a1f4e9c-2b7d-4c1a-9e3f-1d2c3b4a5f60';
    fs.addFile('file:///cache/PdfText/doc.json', 4_000);
    fs.addFile('file:///cache/ImageExports/card.png', 2_000);
    fs.addFile(`file:///cache/deepseek-speech-${speechTempId}.wav`, 500);

    const protectedFiles = [
      'file:///documents/SQLite/cherry.db-wal',
      'file:///documents/SQLite/cherry.db-shm',
      'file:///cache/FilePreview/preview.png',
      'file:///cache/app-updates/update.apk',
      'file:///cache/RemoteAgentAvatars/avatar.png',
      'file:///cache/RemoteAttachments/key/in-flight.part',
      'file:///cache/RemoteAttachments/key/completed.bin',
      'file:///cache/SshPreviews/view/preview.txt',
      'file:///cache/deepseek-speech-not-a-uuid.wav',
    ];
    for (const uri of protectedFiles) fs.addFile(uri, 5_000);

    const { storage } = createHarness({ fs, workingStorageBytes: 3_000 });
    const result = await storage.clearTempCache();

    expect(result.reclaimedBytes).toBe(9_500);
    expect(result.removedEntries).toBe(4);
    expect(result.failedEntries).toBe(0);
    for (const uri of protectedFiles) expect(fs.stat(uri)).not.toBeNull();
    expect(result.skippedLeases).toEqual([]);
    expect(result.skippedBoundaryViolations).toBe(0);

    // Protected data must remain intact
    expect(fs.stat('file:///documents/SQLite/cherry.db')).not.toBeNull();
    expect(fs.stat('file:///documents/Data/Files/keep.pdf')).not.toBeNull();
    expect(fs.stat('file:///documents/Data/Skills/skill-a/SKILL.md')).not.toBeNull();
    expect(fs.stat('file:///documents/Data/MiniApps/app1/index.html')).not.toBeNull();
    expect(fs.stat('file:///cache/AgentBrowserCache/page.bin')).not.toBeNull();
    expect(fs.stat('file:///cache/FilePreviewImages/thumb.webp')).not.toBeNull();
    expect(fs.stat('file:///cache/DiagnosticScreenshots/draft.png')).not.toBeNull();
    expect(fs.stat('file:///models/sensevoice-int8-2024-07-17/model.int8.onnx')).not.toBeNull();
    expect(fs.deletedUris).not.toContain('file:///cache');

    // Clearable temp files are gone
    expect(fs.stat('file:///cache/PdfText/doc.json')).toBeNull();
    expect(fs.stat('file:///cache/ImageExports/card.png')).toBeNull();
    expect(fs.stat(`file:///cache/deepseek-speech-${speechTempId}.wav`)).toBeNull();
  });

  test('skips targets held by active backup, export, download, import, skill, voice, diagnostic, and agent leases', async () => {
    const fs = new FakeStorageFileSystem();
    const speechTempId = '8a1f4e9c-2b7d-4c1a-9e3f-1d2c3b4a5f60';
    fs.addFile('file:///cache/backups/proc1/export.zip', 1_000);
    fs.addFile('file:///cache/DocumentExport/session1/doc.pdf', 2_000);
    fs.addFile('file:///cache/ImagePicker/transfer.bin', 3_000);
    fs.addFile('file:///cache/conversation-import-001/archive.zip', 4_000);
    fs.addFile('file:///cache/SkillStaging/pkg/SKILL.md', 5_000);
    fs.addFile('file:///cache/deepseek-asr-abc123.wav', 600);
    fs.addFile(`file:///cache/deepseek-speech-${speechTempId}.wav`, 800);
    fs.addFile('file:///cache/Diagnostics/run-active/trace.jsonl', 700);
    fs.addFile('file:///cache/Diagnostics/run-stale/trace.jsonl', 900);
    fs.addFile('file:///cache/PdfText/unleased.json', 1_100);

    const { storage } = createHarness({
      fs,
      workingStorageBytes: 2_500,
      clearWorkingStorage: async () => {
        throw new BackupError('busy');
      },
      leases: {
        isBackupActive: () => false,
        hasActiveDocumentExport: () => true,
        getActiveDownloadDestinations: () => ['file:///cache/ImagePicker/transfer.bin'],
        hasPendingConversationImport: () => true,
        hasPendingSkillStorageWork: () => true,
        isVoiceActive: () => true,
        getActiveDiagnosticTemporaryRootUri: () => 'file:///cache/Diagnostics/run-active',
      },
    });

    const result = await storage.clearTempCache();

    // Unleased items reclaimed: backups (1_000, backup was idle), Diagnostics/run-stale (900), PdfText (1_100) = 3_000
    expect(result.reclaimedBytes).toBe(3_000);
    expect(result.failedEntries).toBe(0);
    expect(result.skippedLeases).toEqual(
      expect.arrayContaining([
        'agent-working-storage',
        'document-export',
        'download',
        'conversation-import',
        'skill-staging',
        'voice',
        'diagnostics',
      ]),
    );

    // Active leased items survive
    expect(fs.stat('file:///cache/DocumentExport/session1/doc.pdf')).not.toBeNull();
    expect(fs.stat('file:///cache/ImagePicker/transfer.bin')).not.toBeNull();
    expect(fs.stat('file:///cache/conversation-import-001/archive.zip')).not.toBeNull();
    expect(fs.stat('file:///cache/SkillStaging/pkg/SKILL.md')).not.toBeNull();
    expect(fs.stat('file:///cache/deepseek-asr-abc123.wav')).not.toBeNull();
    expect(fs.stat(`file:///cache/deepseek-speech-${speechTempId}.wav`)).not.toBeNull();
    expect(fs.stat('file:///cache/Diagnostics/run-active/trace.jsonl')).not.toBeNull();

    // Stale unleased items were removed
    expect(fs.stat('file:///cache/Diagnostics/run-stale/trace.jsonl')).toBeNull();
    expect(fs.stat('file:///cache/PdfText/unleased.json')).toBeNull();
    expect(fs.stat('file:///cache/backups/proc1/export.zip')).toBeNull();
  });

  test('skips backups and Pi working storage while backup or storageMutationGate is active', async () => {
    const fs = new FakeStorageFileSystem();
    fs.addFile('file:///cache/backups/proc1/staging.zip', 5_000);
    fs.addFile('file:///cache/DocumentPicker/picked.zip', 2_000);
    fs.addFile('file:///cache/PdfText/safe.json', 800);

    const clearWorkingStorage = jest.fn(async () => {});
    const { storage } = createHarness({
      fs,
      workingStorageBytes: 4_000,
      clearWorkingStorage,
      leases: {
        isBackupActive: () => true,
        isStorageMutationGateFrozen: () => true,
      },
    });

    const result = await storage.clearTempCache();

    expect(clearWorkingStorage).not.toHaveBeenCalled();
    expect(result.reclaimedBytes).toBe(800);
    expect(result.skippedBusyEntries).toBe(3);
    expect(result.skippedLeases).toEqual(expect.arrayContaining(['backup', 'storage-gate']));
    expect(fs.stat('file:///cache/backups/proc1/staging.zip')).not.toBeNull();
    expect(fs.stat('file:///cache/DocumentPicker/picked.zip')).not.toBeNull();
    expect(fs.stat('file:///cache/PdfText/safe.json')).toBeNull();
  });

  test('protects Agent-owned staging caches and Pi working storage while an Agent turn is active', async () => {
    const fs = new FakeStorageFileSystem();
    fs.addFile('file:///cache/FileExports/AgentFileWrites/k1/part.txt', 1_200);
    fs.addFile('file:///cache/OfficeJobs/job1/draft.docx', 2_300);
    fs.addFile('file:///cache/ModelImages/model-image-1.jpg', 1_500);
    fs.addFile('file:///cache/WecomFiles/doc.pdf', 800);
    fs.addFile('file:///cache/DeepseekFiles/upload.json', 400);
    fs.addFile('file:///cache/PdfText/unleased.json', 900);

    const clearWorkingStorage = jest.fn(async () => {});
    const { storage } = createHarness({
      fs,
      workingStorageBytes: 5_000,
      clearWorkingStorage,
      leases: {
        hasPendingAgentWork: () => true,
      },
    });

    const result = await storage.clearTempCache();

    expect(clearWorkingStorage).not.toHaveBeenCalled();
    expect(result.reclaimedBytes).toBe(900);
    expect(result.skippedBusyEntries).toBe(6);
    expect(result.skippedLeases).toEqual(['agent-working-storage']);
    expect(fs.stat('file:///cache/FileExports/AgentFileWrites/k1/part.txt')).not.toBeNull();
    expect(fs.stat('file:///cache/OfficeJobs/job1/draft.docx')).not.toBeNull();
    expect(fs.stat('file:///cache/ModelImages/model-image-1.jpg')).not.toBeNull();
    expect(fs.stat('file:///cache/WecomFiles/doc.pdf')).not.toBeNull();
    expect(fs.stat('file:///cache/DeepseekFiles/upload.json')).not.toBeNull();
    expect(fs.stat('file:///cache/PdfText/unleased.json')).toBeNull();
  });

  test('re-evaluates newly registered download and diagnostic leases mid-sweep across cooperative yields', async () => {
    const fs = new FakeStorageFileSystem();
    fs.addFile('file:///cache/DocumentExport/run1/out.pdf', 1_000);
    fs.addFile('file:///cache/WecomFiles/transfer.bin', 4_000);
    fs.addFile('file:///cache/Diagnostics/run-new/trace.jsonl', 600);
    fs.addFile('file:///cache/Diagnostics/run-old/trace.jsonl', 500);

    const activeDownloads: string[] = [];
    let activeDiagnosticRoot: string | undefined;

    const originalDelete = fs.deleteFile.bind(fs);
    fs.deleteFile = (uri) => {
      const bytes = originalDelete(uri);
      // Simulate a download and diagnostic capture starting mid-sweep after the first deletion.
      if (uri === 'file:///cache/DocumentExport/run1/out.pdf') {
        activeDownloads.push('file:///cache/WecomFiles/transfer.bin');
        activeDiagnosticRoot = 'file:///cache/Diagnostics/run-new';
      }
      return bytes;
    };

    const { storage } = createHarness({
      fs,
      leases: {
        getActiveDownloadDestinations: () => activeDownloads,
        getActiveDiagnosticTemporaryRootUri: () => activeDiagnosticRoot,
      },
    });

    const result = await storage.clearTempCache();

    expect(result.reclaimedBytes).toBe(1_500);
    expect(result.skippedLeases).toEqual(expect.arrayContaining(['download', 'diagnostics']));
    expect(fs.stat('file:///cache/DocumentExport/run1/out.pdf')).toBeNull();
    expect(fs.stat('file:///cache/Diagnostics/run-old/trace.jsonl')).toBeNull();
    // Mid-sweep newly leased entries must survive untouched.
    expect(fs.stat('file:///cache/WecomFiles/transfer.bin')).not.toBeNull();
    expect(fs.stat('file:///cache/Diagnostics/run-new/trace.jsonl')).not.toBeNull();
  });

  test('leaves directories and files created after enumeration intact', async () => {
    const { fs, storage } = createHarness();
    const directory = 'file:///cache/Diagnostics/run-stale';
    fs.addFile(`${directory}/trace.jsonl`, 500);
    const originalDelete = fs.deleteFile.bind(fs);
    fs.deleteFile = (uri) => {
      const bytes = originalDelete(uri);
      fs.addFile(`${directory}/new.jsonl`, 300);
      return bytes;
    };

    const result = await storage.clearTempCache();

    expect(result.reclaimedBytes).toBe(500);
    expect(fs.deletedUris).toEqual([`${directory}/trace.jsonl`]);
    expect(fs.stat(directory)).toMatchObject({ kind: 'directory' });
    expect(fs.stat(`${directory}/new.jsonl`)).not.toBeNull();
  });

  test('keeps an unreadable subtree intact and still cleans its verified sibling', async () => {
    const { fs, storage } = createHarness();
    const locked = 'file:///cache/DocumentExport/locked';
    fs.addFile(`${locked}/nested/keep.pdf`, 700);
    fs.addFile('file:///cache/DocumentExport/free.pdf', 80);
    const list = fs.list.bind(fs);
    fs.list = async (uri) => {
      if (uri === locked) throw new Error('Permission denied');
      return list(uri);
    };

    await expect(storage.clearTempCache()).resolves.toMatchObject({
      failedEntries: 1,
      reclaimedBytes: 80,
      removedEntries: 1,
      skippedLeases: [],
    });
    expect(fs.deletedUris).toEqual(['file:///cache/DocumentExport/free.pdf']);
    expect(fs.stat(`${locked}/nested/keep.pdf`)).not.toBeNull();
  });

  test('admits no cache targets when the cache root cannot be listed', async () => {
    const { fs, storage } = createHarness();
    fs.addFile('file:///cache/PdfText/keep.json', 500);
    fs.list = async () => {
      throw new Error('Cannot enumerate root');
    };

    await expect(storage.clearTempCache()).resolves.toMatchObject({
      failedEntries: 1,
      reclaimedBytes: 0,
      skippedLeases: [],
    });
    expect(fs.deletedUris).toEqual([]);
  });

  test('rechecks pending SSH work after listing the transfer folder', async () => {
    let active = false;
    const { fs, storage } = createHarness({ leases: { hasPendingSshStorageWork: () => active } });
    const stage = 'file:///cache/SshTransfers/task/transfer';
    fs.addFile(stage, 405);
    const list = fs.list.bind(fs);
    fs.list = async (uri) => {
      const names = await list(uri);
      if (uri === 'file:///cache/SshTransfers/task') active = true;
      return names;
    };
    await expect(storage.clearTempCache()).resolves.toMatchObject({
      reclaimedBytes: 0,
      failedEntries: 0,
      skippedLeases: ['ssh'],
    });
    expect(fs.stat(stage)).not.toBeNull();
    active = false;
    fs.list = list;
    expect((await storage.clearTempCache()).reclaimedBytes).toBe(405);
    expect(fs.stat(stage)).toBeNull();
  });

  test('matches MCP scratch files only and protects imports until the copy finishes', async () => {
    let importing = true;
    const { fs, storage } = createHarness({ leases: { hasPendingFileImport: () => importing } });
    const file = 'file:///cache/mcp-12345678-1234-4234-8234-123456789abc';
    const directory = 'file:///cache/mcp-12345678-1234-4234-8234-123456789abd';
    fs.addFile(file, 123);
    fs.addFile(`${directory}/keep.txt`, 900);
    fs.addFile('file:///cache/mcp-unrelated', 800);

    expect((await storage.inspect()).clearableBytes).toBe(123);
    expect((await storage.clearTempCache()).skippedLeases).toEqual(['file-import']);
    expect(fs.stat(file)).not.toBeNull();
    importing = false;
    expect((await storage.clearTempCache()).reclaimedBytes).toBe(123);
    expect(fs.deletedUris).toEqual([file]);
  });

  test('counts only successful deletes alongside busy work, unrelated changes and failures', async () => {
    const { fs, storage } = createHarness({
      workingStorageBytes: 3_000,
      clearWorkingStorage: async () => {
        throw new Error('Disk error');
      },
      leases: { isVoiceActive: () => true },
    });
    fs.addFile('file:///cache/deepseek-asr-abc.wav', 600);
    fs.addFile('file:///cache/PdfText/cleared.json', 120);
    fs.addFile('file:///cache/PdfText/failed.json', 900);
    fs.addFile('file:///cache/PdfText/gone.json', 2_000);
    const unlink = fs.deleteFile.bind(fs);
    fs.deleteFile = (uri) => {
      if (uri.endsWith('/failed.json')) throw new Error('Read-only');
      fs.nodes.delete('file:///cache/PdfText/gone.json');
      fs.addFile('file:///cache/PdfText/new.json', 4_000);
      return unlink(uri);
    };

    await expect(storage.clearTempCache()).resolves.toMatchObject({
      reclaimedBytes: 120,
      removedEntries: 1,
      failedEntries: 2,
      skippedBusyEntries: 1,
      skippedLeases: ['voice'],
    });
    expect(fs.stat('file:///cache/PdfText/failed.json')).not.toBeNull();
    expect(fs.stat('file:///cache/PdfText/new.json')).not.toBeNull();
  });

  test('discounts Agent storage recreated on reopen', async () => {
    const harness = createHarness({
      workingStorageBytes: 2_000,
      clearWorkingStorage: async () => {
        harness.setWorkingBytes(400);
      },
    });
    expect((await harness.storage.clearTempCache()).reclaimedBytes).toBe(1_600);
  });

  test('blocks symlink traversal and canonical sandbox escapes during measurement and deletion', async () => {
    const fs = new FakeStorageFileSystem();
    fs.addFile('file:///documents/Data/Files/secret.pdf', 99_000);
    fs.addFile('file:///cache/PdfText/legit.json', 1_200);
    // Symlink pointing outside cache into Data/Files
    fs.addDir('file:///cache/PdfText/escape-link', {
      isSymbolicLink: true,
      canonicalUri: 'file:///documents/Data/Files',
    });
    // Entry without isSymbolicLink flag whose canonical path escapes cache
    fs.addFile('file:///cache/ImageEdits/canonical-escape.png', 7_777, {
      canonicalUri: 'file:///documents/Data/Files/secret.pdf',
    });
    // Cycle inside a cache directory
    fs.addDir('file:///cache/ModelImages/loop', {
      canonicalUri: 'file:///cache/ModelImages',
    });

    const { storage } = createHarness({ fs });
    const snapshot = await storage.inspect();
    const tempCache = snapshot.categories.find((category) => category.id === 'tempCache');
    expect(tempCache?.bytes).toBe(1_200);

    const cleared = await storage.clearTempCache();
    expect(cleared.reclaimedBytes).toBe(1_200);
    expect(cleared.skippedBoundaryViolations).toBeGreaterThanOrEqual(2);
    // Safe sibling file removed; escaping targets and real user files remain untouched
    expect(fs.stat('file:///cache/PdfText/legit.json')).toBeNull();
    expect(fs.stat('file:///documents/Data/Files/secret.pdf')).not.toBeNull();
    expect(fs.deletedUris).not.toContain('file:///documents/Data/Files');
    expect(fs.deletedUris).not.toContain('file:///cache/PdfText/escape-link');
    expect(fs.deletedUris).not.toContain('file:///cache/ImageEdits/canonical-escape.png');
  });

  test('honors AbortSignal cancellation and serializes concurrent clearTempCache calls', async () => {
    const controller = new AbortController();
    controller.abort();
    const { storage } = createHarness();
    await expect(storage.inspect({ signal: controller.signal })).rejects.toBeDefined();

    let resolveClear!: () => void;
    const gate = new Promise<void>((resolve) => {
      resolveClear = resolve;
    });
    const concurrent = createHarness({
      workingStorageBytes: 1_000,
      clearWorkingStorage: () => gate,
    });

    const first = concurrent.storage.clearTempCache();
    await expect(concurrent.storage.clearTempCache()).rejects.toMatchObject({
      name: 'StorageError',
      code: 'busy',
    } satisfies Partial<StorageError>);

    resolveClear();
    await first;
  });
});
