import { BackupError } from '@/shared/contracts/backup';
import { StorageError } from '@/shared/contracts/storage';
import { VoiceError, type VoiceModelState } from '@/shared/contracts/voice';

import {
  createStorageModule,
  type StorageLeaseProbe,
  type StorageModuleDependencies,
} from '../createStorageModule';
import type { StorageFileSystem, StorageFsEntry, StorageFsNodeKind } from '../storageFileSystem';
import { normalizeFileUri } from '../storagePathGuard';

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
    return {
      uri: normalized,
      name: normalized.slice(normalized.lastIndexOf('/') + 1),
      kind: node.kind,
      size: node.size,
      isSymbolicLink: node.isSymbolicLink,
      canonicalUri: node.canonicalUri,
    };
  }

  list(directoryUri: string): readonly StorageFsEntry[] {
    const normalized = normalizeFileUri(directoryUri);
    if (!normalized) return [];
    const node = this.nodes.get(normalized);
    if (!node || node.kind !== 'directory') return [];

    const prefix = `${normalized}/`;
    const entries: StorageFsEntry[] = [];
    for (const [uri, child] of this.nodes.entries()) {
      if (!uri.startsWith(prefix)) continue;
      const rest = uri.slice(prefix.length);
      if (!rest || rest.includes('/')) continue;
      entries.push({
        uri,
        name: rest,
        kind: child.kind,
        size: child.size,
        isSymbolicLink: child.isSymbolicLink,
        canonicalUri: child.canonicalUri,
      });
    }
    return entries;
  }

  delete(uri: string, kind: StorageFsNodeKind): void {
    const normalized = normalizeFileUri(uri);
    if (!normalized) return;
    this.deletedUris.push(normalized);
    if (kind === 'file') {
      this.nodes.delete(normalized);
      return;
    }
    const prefix = `${normalized}/`;
    for (const key of [...this.nodes.keys()]) {
      if (key === normalized || key.startsWith(prefix)) {
        this.nodes.delete(key);
      }
    }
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
  voiceModelState?: VoiceModelState;
  removeVoiceModel?: () => Promise<void>;
  voiceModelBaseDir?: string | null;
  leases?: Partial<StorageLeaseProbe>;
  providers?: StorageModuleDependencies['providers'];
}) {
  const fs = overrides?.fs ?? new FakeStorageFileSystem();
  let workingBytes = overrides?.workingStorageBytes ?? 0;
  let voiceState: VoiceModelState = overrides?.voiceModelState ?? {
    status: 'not-downloaded',
    receivedBytes: 0,
    totalBytes: 239_549_735,
  };

  const clearWorkingStorage =
    overrides?.clearWorkingStorage ??
    jest.fn(async () => {
      workingBytes = 0;
    });
  const removeVoiceModel =
    overrides?.removeVoiceModel ??
    jest.fn(async () => {
      fs.delete('file:///models/sensevoice-int8-2024-07-17', 'directory');
      voiceState = { status: 'not-downloaded', receivedBytes: 0, totalBytes: 239_549_735 };
    });

  const storage = createStorageModule({
    fs,
    now: () => 1_700_000_000_000,
    getWorkingStorageSize: async () => workingBytes,
    clearWorkingStorage,
    getVoiceModelState: () => voiceState,
    removeVoiceModel,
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
      hasActiveDocumentExport: () => false,
      getActiveDownloadDestinations: () => [],
      hasPendingDeepseekImport: () => false,
      hasPendingSkillStorageWork: () => false,
      isVoiceActive: () => false,
      getActiveDiagnosticTemporaryRootUri: () => undefined,
      ...overrides?.leases,
    },
    providers: overrides?.providers,
  });

  return {
    fs,
    storage,
    clearWorkingStorage,
    removeVoiceModel,
    setWorkingBytes(next: number) {
      workingBytes = next;
    },
  };
}

describe('createStorageModule', () => {
  test('aggregates all 6 categories without double-counting and gracefully reports 0 B for absent M1/M3 slots', async () => {
    const fs = new FakeStorageFileSystem();
    // Conversations: cherry.db + WAL + SHM + avatars + chat background + FilePreviewImages
    fs.addFile('file:///documents/SQLite/cherry.db', 4_000);
    fs.addFile('file:///documents/SQLite/cherry.db-wal', 500);
    fs.addFile('file:///documents/SQLite/cherry.db-shm', 100);
    fs.addFile('file:///documents/user-avatar/me.webp', 300);
    fs.addFile('file:///documents/agent-avatars/bot.webp', 200);
    fs.addFile('file:///documents/chat-backgrounds/bg.webp', 900);
    fs.addFile('file:///cache/FilePreviewImages/v1_a_1.webp', 1_000);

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
      voiceModelState: { status: 'ready', receivedBytes: 50_500, totalBytes: 50_500 },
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
    expect(byId.conversations?.bytes).toBe(7_000);
    expect(byId.conversations?.clearable).toBe(false);
    expect(byId.files?.bytes).toBe(20_000);
    expect(byId.files?.clearable).toBe(false);
    expect(byId.voiceModels?.bytes).toBe(50_500);
    expect(byId.voiceModels?.voiceModels).toEqual([
      {
        id: 'sensevoice',
        name: 'SenseVoiceSmall',
        bytes: 50_500,
        status: 'ready',
        isDeletable: true,
        isInUse: false,
      },
    ]);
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
      browserData: { cacheBytes: 0, cookieBytes: 0, preservesSessions: true },
    });
    // Temp cache = 6_000 (Pi) + 2_500 + 1_500 + 1_200 + 800 = 12_000 (no FilePreviewImages!)
    expect(byId.tempCache?.bytes).toBe(12_000);
    expect(byId.tempCache?.clearable).toBe(true);
    expect(snapshot.totalBytes).toBe(7_000 + 20_000 + 50_500 + 12_000);
    expect(snapshot.clearableBytes).toBe(12_000);
  });

  test('supports extensible M1 miniApps and M3 browserData providers while keeping them untouched by Clear Cache', async () => {
    const fs = new FakeStorageFileSystem();
    fs.addFile('file:///cache/PdfText/cached.json', 1_000);

    const { storage } = createHarness({
      fs,
      providers: {
        miniApps: {
          measure: async () => ({ bytes: 4_200, itemCount: 3, available: true }),
        },
        browserData: {
          measure: async () => ({
            cacheBytes: 3_000,
            cookieBytes: 600,
            itemCount: 12,
            available: true,
          }),
        },
      },
    });

    const before = await storage.inspect();
    const miniApps = before.categories.find((category) => category.id === 'miniApps');
    const browserData = before.categories.find((category) => category.id === 'browserData');

    expect(miniApps).toEqual({
      id: 'miniApps',
      bytes: 4_200,
      itemCount: 3,
      available: true,
      clearable: false,
    });
    expect(browserData).toEqual({
      id: 'browserData',
      bytes: 3_600,
      itemCount: 12,
      available: true,
      clearable: false,
      browserData: { cacheBytes: 3_000, cookieBytes: 600, preservesSessions: true },
    });

    const cleared = await storage.clearTempCache();
    expect(cleared.reclaimedBytes).toBe(1_000);

    const after = await storage.inspect();
    expect(after.categories.find((category) => category.id === 'miniApps')?.bytes).toBe(4_200);
    expect(after.categories.find((category) => category.id === 'browserData')?.bytes).toBe(3_600);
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
    fs.addFile('file:///cache/PdfText/doc.json', 4_000);
    fs.addFile('file:///cache/ImageExports/card.png', 2_000);
    fs.addFile('file:///cache/app-updates/update.apk', 5_000);

    const { storage } = createHarness({ fs, workingStorageBytes: 3_000 });
    const result = await storage.clearTempCache();

    expect(result.beforeBytes).toBe(14_000);
    expect(result.afterBytes).toBe(0);
    expect(result.reclaimedBytes).toBe(14_000);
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
    expect(fs.stat('file:///cache/app-updates/update.apk')).toBeNull();
  });

  test('skips targets held by active backup, export, download, import, skill, voice, diagnostic, and agent leases', async () => {
    const fs = new FakeStorageFileSystem();
    fs.addFile('file:///cache/backups/proc1/export.zip', 1_000);
    fs.addFile('file:///cache/DocumentExport/session1/doc.pdf', 2_000);
    fs.addFile('file:///cache/app-updates/update.apk', 3_000);
    fs.addFile('file:///cache/deepseek-import-001/archive.zip', 4_000);
    fs.addFile('file:///cache/SkillStaging/pkg/SKILL.md', 5_000);
    fs.addFile('file:///cache/deepseek-asr-abc123.wav', 600);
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
        getActiveDownloadDestinations: () => ['file:///cache/app-updates/update.apk'],
        hasPendingDeepseekImport: () => true,
        hasPendingSkillStorageWork: () => true,
        isVoiceActive: () => true,
        getActiveDiagnosticTemporaryRootUri: () => 'file:///cache/Diagnostics/run-active',
      },
    });

    const result = await storage.clearTempCache();

    // Unleased items reclaimed: backups (1_000, backup was idle), Diagnostics/run-stale (900), PdfText (1_100) = 3_000
    expect(result.reclaimedBytes).toBe(3_000);
    expect(result.skippedLeases).toEqual(
      expect.arrayContaining([
        'agent-working-storage',
        'document-export',
        'download',
        'deepseek-import',
        'skill-staging',
        'voice',
        'diagnostics',
      ]),
    );

    // Active leased items survive
    expect(fs.stat('file:///cache/DocumentExport/session1/doc.pdf')).not.toBeNull();
    expect(fs.stat('file:///cache/app-updates/update.apk')).not.toBeNull();
    expect(fs.stat('file:///cache/deepseek-import-001/archive.zip')).not.toBeNull();
    expect(fs.stat('file:///cache/SkillStaging/pkg/SKILL.md')).not.toBeNull();
    expect(fs.stat('file:///cache/deepseek-asr-abc123.wav')).not.toBeNull();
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
    fs.addFile('file:///cache/app-updates/update.apk', 4_000);
    fs.addFile('file:///cache/Diagnostics/run-new/trace.jsonl', 600);
    fs.addFile('file:///cache/Diagnostics/run-old/trace.jsonl', 500);

    const activeDownloads: string[] = [];
    let activeDiagnosticRoot: string | undefined;

    const originalDelete = fs.delete.bind(fs);
    fs.delete = (uri: string, kind: StorageFsNodeKind) => {
      originalDelete(uri, kind);
      // Simulate a download and diagnostic capture starting mid-sweep after the first deletion.
      if (uri === 'file:///cache/DocumentExport/run1/out.pdf') {
        activeDownloads.push('file:///cache/app-updates/update.apk');
        activeDiagnosticRoot = 'file:///cache/Diagnostics/run-new';
      }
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
    expect(fs.stat('file:///cache/app-updates/update.apk')).not.toBeNull();
    expect(fs.stat('file:///cache/Diagnostics/run-new/trace.jsonl')).not.toBeNull();
  });

  test('preserves Diagnostics directory if a diagnostic root is created after clearing its stale children', async () => {
    const fs = new FakeStorageFileSystem();
    fs.addFile('file:///cache/Diagnostics/run-stale/trace.jsonl', 500);

    let activeDiagnosticRoot: string | undefined;
    const originalDelete = fs.delete.bind(fs);
    fs.delete = (uri: string, kind: StorageFsNodeKind) => {
      originalDelete(uri, kind);
      // Simulate a new diagnostic run starting right after the only stale child is unlinked.
      if (uri === 'file:///cache/Diagnostics/run-stale') {
        activeDiagnosticRoot = 'file:///cache/Diagnostics/run-late';
        fs.addFile('file:///cache/Diagnostics/run-late/trace.jsonl', 300);
      }
    };

    const { storage } = createHarness({
      fs,
      leases: {
        getActiveDiagnosticTemporaryRootUri: () => activeDiagnosticRoot,
      },
    });

    const result = await storage.clearTempCache();

    expect(result.skippedLeases).toContain('diagnostics');
    expect(fs.stat('file:///cache/Diagnostics/run-stale')).toBeNull();
    expect(fs.stat('file:///cache/Diagnostics/run-late/trace.jsonl')).not.toBeNull();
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

  test('deleteVoiceModel delegates to VoiceModel removal and respects active VoiceRuntime lease', async () => {
    const fs = new FakeStorageFileSystem();
    fs.addFile('file:///models/sensevoice-int8-2024-07-17/model.int8.onnx', 42_000);

    const busyHarness = createHarness({
      fs,
      removeVoiceModel: async () => {
        throw new VoiceError('busy', 'The offline model is busy.');
      },
    });
    await expect(busyHarness.storage.deleteVoiceModel('sensevoice')).rejects.toMatchObject({
      name: 'VoiceError',
      code: 'busy',
    });
    expect(fs.stat('file:///models/sensevoice-int8-2024-07-17/model.int8.onnx')).not.toBeNull();

    const idleHarness = createHarness({ fs });
    const result = await idleHarness.storage.deleteVoiceModel('sensevoice');
    expect(result.reclaimedBytes).toBe(42_000);
    expect(fs.stat('file:///models/sensevoice-int8-2024-07-17/model.int8.onnx')).toBeNull();
  });
});
