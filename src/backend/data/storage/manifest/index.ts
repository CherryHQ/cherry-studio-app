import { DIAGNOSTIC_SCREENSHOT_DIRECTORY } from '@/shared/contracts/diagnostics';
import type { StorageCategoryId, StorageLeaseKind } from '@/shared/contracts/storage';

export type DurableStorageCategoryId = Extract<
  StorageCategoryId,
  'conversations' | 'files' | 'miniApps'
>;

export type CacheStorageCategoryId = Exclude<StorageCategoryId, 'tempCache' | 'voiceModels'>;

export type DurableStorageResource = {
  readonly kind: 'durable';
  readonly root: 'storage' | 'profile';
  readonly segments: readonly [string, ...string[]];
  readonly category: DurableStorageCategoryId | null;
  readonly backup:
    | { readonly kind: 'flat'; readonly prefix: string; readonly scanOnCapture: boolean }
    | { readonly kind: 'tree'; readonly prefix: string }
    | { readonly kind: 'excluded' };
  readonly legacyCleanup: boolean;
};

export type CacheRestoreResetMode = 'generic' | 'custom' | 'none';

export type CacheStorageResource = {
  readonly kind: 'cache';
  readonly name: string;
  readonly category: CacheStorageCategoryId | null;
  readonly resetOnProfileChange: boolean;
  readonly restoreReset: CacheRestoreResetMode;
  readonly clear:
    | { readonly kind: 'protected' }
    | {
        readonly kind: 'allowlisted';
        readonly leases: readonly StorageLeaseKind[];
        readonly preserveActiveDiagnosticRoot?: true;
      };
};

export type CacheRootTempResource = {
  readonly kind: 'directory' | 'file';
  readonly clearPattern: RegExp;
  readonly profileResetPattern: RegExp;
  readonly leases: readonly StorageLeaseKind[];
  readonly resetOnProfileChange: boolean;
};

const CACHE_TEMP_UUID = '[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}';
export const SPEECH_PLAYBACK_PREFIX = 'speech-playback-';
// Before the common playback prefix, an interrupted session could leave an engine-named file.
const SPEECH_PLAYBACK_FILE = new RegExp(
  `^(?:${SPEECH_PLAYBACK_PREFIX}|(?:deepseek|mili|chibi|kitten)-speech-)${CACHE_TEMP_UUID}\\.wav$`,
);

/** Single source of truth for generated top-level entries directly inside `Paths.cache`. */
export const CACHE_ROOT_TEMP_RESOURCES = {
  workspaceHotspots: {
    kind: 'file',
    clearPattern: /^workspace-jit-v1-[a-f0-9]{64}$/,
    profileResetPattern: /^workspace-jit-v1-[a-f0-9]{64}$/,
    leases: [],
    resetOnProfileChange: true,
  },
  conversationImport: {
    kind: 'directory',
    clearPattern: /^(?:deepseek|conversation)-import-[\da-f-]+$/i,
    profileResetPattern: new RegExp(`^(?:deepseek|conversation)-import-${CACHE_TEMP_UUID}$`),
    leases: ['conversation-import', 'download'],
    resetOnProfileChange: true,
  },
  deepseekAsr: {
    kind: 'file',
    clearPattern: /^deepseek-asr-[\da-f-]+\.wav$/i,
    profileResetPattern: new RegExp(`^deepseek-asr-${CACHE_TEMP_UUID}\\.wav$`),
    leases: ['voice'],
    resetOnProfileChange: true,
  },
  speechPlayback: {
    kind: 'file',
    clearPattern: SPEECH_PLAYBACK_FILE,
    profileResetPattern: SPEECH_PLAYBACK_FILE,
    leases: ['voice'],
    resetOnProfileChange: true,
  },
  mcpTempFile: {
    kind: 'file',
    clearPattern: new RegExp(`^mcp-${CACHE_TEMP_UUID}$`, 'i'),
    profileResetPattern: new RegExp(`^mcp-${CACHE_TEMP_UUID}$`),
    leases: ['file-import', 'storage-gate'],
    resetOnProfileChange: true,
  },
  backupSchema: {
    kind: 'directory',
    clearPattern: /^backup-schema-[\da-f-]{36}$/i,
    profileResetPattern: new RegExp(`^backup-schema-${CACHE_TEMP_UUID}$`),
    leases: ['backup', 'storage-gate'],
    resetOnProfileChange: true,
  },
} as const satisfies Record<string, CacheRootTempResource>;

export type AllowlistedTempCacheSpec = {
  readonly name: string;
  readonly leases: readonly StorageLeaseKind[];
  readonly preserveActiveDiagnosticRoot?: true;
};

export const DURABLE_STORAGE_RESOURCES = {
  managedFiles: {
    kind: 'durable',
    root: 'storage',
    segments: ['Data', 'Files'],
    category: 'files',
    backup: { kind: 'flat', prefix: 'files', scanOnCapture: false },
    legacyCleanup: true,
  },
  skills: {
    kind: 'durable',
    root: 'storage',
    segments: ['Data', 'Skills'],
    category: 'files',
    backup: { kind: 'tree', prefix: 'skills' },
    legacyCleanup: true,
  },
  miniApps: {
    kind: 'durable',
    root: 'storage',
    segments: ['Data', 'MiniApps'],
    category: 'miniApps',
    backup: { kind: 'tree', prefix: 'miniapps' },
    legacyCleanup: true,
  },
  userAvatar: {
    kind: 'durable',
    root: 'storage',
    segments: ['user-avatar'],
    category: 'conversations',
    backup: { kind: 'flat', prefix: 'avatars/user', scanOnCapture: true },
    legacyCleanup: true,
  },
  agentAvatars: {
    kind: 'durable',
    root: 'storage',
    segments: ['agent-avatars'],
    category: 'conversations',
    backup: { kind: 'flat', prefix: 'avatars/agents', scanOnCapture: true },
    legacyCleanup: true,
  },
  providerAvatars: {
    kind: 'durable',
    root: 'storage',
    segments: ['provider-avatars'],
    category: 'conversations',
    backup: { kind: 'flat', prefix: 'avatars/providers', scanOnCapture: true },
    legacyCleanup: true,
  },
  ssh: {
    kind: 'durable',
    root: 'storage',
    segments: ['ssh'],
    category: null,
    backup: { kind: 'excluded' },
    legacyCleanup: true,
  },
  chatBackgrounds: {
    kind: 'durable',
    root: 'profile',
    segments: ['chat-backgrounds'],
    category: 'conversations',
    backup: { kind: 'excluded' },
    legacyCleanup: false,
  },
} as const satisfies Record<string, DurableStorageResource>;

export const CACHE_STORAGE_RESOURCES = {
  // Temporary export & conversion artifacts
  documentExport: {
    kind: 'cache',
    name: 'DocumentExport',
    category: null,
    resetOnProfileChange: true,
    restoreReset: 'generic',
    clear: { kind: 'allowlisted', leases: ['document-export', 'download'] },
  },
  documentExportStitch: {
    kind: 'cache',
    name: 'DocumentExportStitch',
    category: null,
    resetOnProfileChange: true,
    restoreReset: 'none',
    clear: { kind: 'allowlisted', leases: ['document-export'] },
  },
  htmlConversion: {
    kind: 'cache',
    name: 'HtmlConversion',
    category: null,
    resetOnProfileChange: true,
    restoreReset: 'none',
    clear: { kind: 'allowlisted', leases: ['document-export'] },
  },
  imageExports: {
    kind: 'cache',
    name: 'ImageExports',
    category: null,
    resetOnProfileChange: true,
    restoreReset: 'none',
    clear: { kind: 'allowlisted', leases: ['document-export'] },
  },
  fileExports: {
    kind: 'cache',
    name: 'FileExports',
    category: null,
    resetOnProfileChange: true,
    restoreReset: 'generic',
    clear: { kind: 'allowlisted', leases: ['document-export', 'agent-working-storage'] },
  },
  officeJobs: {
    kind: 'cache',
    name: 'OfficeJobs',
    category: null,
    resetOnProfileChange: true,
    restoreReset: 'none',
    clear: {
      kind: 'allowlisted',
      leases: ['document-export', 'agent-working-storage', 'storage-gate'],
    },
  },
  wecomFiles: {
    kind: 'cache',
    name: 'WecomFiles',
    category: null,
    resetOnProfileChange: true,
    restoreReset: 'generic',
    clear: {
      kind: 'allowlisted',
      leases: ['document-export', 'agent-working-storage', 'download'],
    },
  },
  textExports: {
    kind: 'cache',
    name: 'TextExports',
    category: null,
    resetOnProfileChange: true,
    restoreReset: 'none',
    clear: { kind: 'protected' },
  },

  // Transfer staging & SSH preview caches
  sshTransfers: {
    kind: 'cache',
    name: 'SshTransfers',
    category: null,
    resetOnProfileChange: true,
    restoreReset: 'none',
    clear: { kind: 'allowlisted', leases: ['ssh', 'storage-gate'] },
  },
  sshPreviews: {
    kind: 'cache',
    name: 'SshPreviews',
    category: 'files',
    resetOnProfileChange: true,
    restoreReset: 'none',
    clear: { kind: 'protected' },
  },

  // Image decode, picker scratch, OCR text, and catalog caches
  modelImages: {
    kind: 'cache',
    name: 'ModelImages',
    category: null,
    resetOnProfileChange: true,
    restoreReset: 'none',
    clear: { kind: 'allowlisted', leases: ['agent-working-storage', 'storage-gate'] },
  },
  imageEdits: {
    kind: 'cache',
    name: 'ImageEdits',
    category: null,
    resetOnProfileChange: true,
    restoreReset: 'none',
    clear: { kind: 'allowlisted', leases: ['storage-gate'] },
  },
  imagePicker: {
    kind: 'cache',
    name: 'ImagePicker',
    category: null,
    resetOnProfileChange: true,
    restoreReset: 'none',
    clear: { kind: 'allowlisted', leases: ['file-import'] },
  },
  documentPicker: {
    kind: 'cache',
    name: 'DocumentPicker',
    category: null,
    resetOnProfileChange: true,
    restoreReset: 'none',
    clear: { kind: 'allowlisted', leases: ['backup', 'file-import', 'conversation-import'] },
  },
  imageManipulator: {
    kind: 'cache',
    name: 'ImageManipulator',
    category: null,
    resetOnProfileChange: true,
    restoreReset: 'none',
    clear: { kind: 'allowlisted', leases: [] },
  },
  pdfText: {
    kind: 'cache',
    name: 'PdfText',
    category: null,
    resetOnProfileChange: true,
    restoreReset: 'custom',
    clear: { kind: 'allowlisted', leases: [] },
  },
  deepseekFiles: {
    kind: 'cache',
    name: 'DeepseekFiles',
    category: null,
    resetOnProfileChange: true,
    restoreReset: 'generic',
    clear: { kind: 'allowlisted', leases: ['agent-working-storage'] },
  },
  mcpToolCatalog: {
    kind: 'cache',
    name: 'mcp-tool-catalog',
    category: null,
    resetOnProfileChange: true,
    restoreReset: 'generic',
    clear: { kind: 'allowlisted', leases: [] },
  },
  skillMarketplace: {
    kind: 'cache',
    name: 'skill-marketplace',
    category: null,
    resetOnProfileChange: true,
    restoreReset: 'generic',
    clear: { kind: 'allowlisted', leases: [] },
  },

  // Staging & scratch guarded by dedicated leases
  backups: {
    kind: 'cache',
    name: 'backups',
    category: null,
    resetOnProfileChange: true,
    restoreReset: 'none',
    clear: { kind: 'allowlisted', leases: ['backup', 'storage-gate'] },
  },
  skillStaging: {
    kind: 'cache',
    name: 'SkillStaging',
    category: null,
    resetOnProfileChange: true,
    restoreReset: 'none',
    clear: { kind: 'allowlisted', leases: ['skill-staging', 'storage-gate'] },
  },
  diagnostics: {
    kind: 'cache',
    name: 'Diagnostics',
    category: null,
    resetOnProfileChange: true,
    restoreReset: 'none',
    clear: { kind: 'allowlisted', leases: [], preserveActiveDiagnosticRoot: true },
  },
  diagnosticScreenshots: {
    kind: 'cache',
    name: DIAGNOSTIC_SCREENSHOT_DIRECTORY,
    category: null,
    resetOnProfileChange: true,
    restoreReset: 'none',
    clear: { kind: 'protected' },
  },

  // Exported packages may still be in use by the share destination. The packer owns
  // removal of its own staging file after the managed file handoff.
  miniAppExports: {
    kind: 'cache',
    name: 'MiniAppExports',
    category: null,
    resetOnProfileChange: false,
    restoreReset: 'none',
    clear: { kind: 'protected' },
  },
  miniAppPackTemp: {
    kind: 'cache',
    name: 'MiniAppPackTemp',
    category: null,
    resetOnProfileChange: false,
    restoreReset: 'none',
    clear: { kind: 'protected' },
  },

  // Protected preview, remote, and browser caches
  filePreviewImages: {
    kind: 'cache',
    name: 'FilePreviewImages',
    category: 'conversations',
    resetOnProfileChange: true,
    restoreReset: 'custom',
    clear: { kind: 'protected' },
  },
  filePreview: {
    kind: 'cache',
    name: 'FilePreview',
    category: 'conversations',
    resetOnProfileChange: false,
    restoreReset: 'none',
    clear: { kind: 'protected' },
  },
  filePreviews: {
    kind: 'cache',
    name: 'FilePreviews',
    category: null,
    resetOnProfileChange: true,
    restoreReset: 'none',
    clear: { kind: 'protected' },
  },
  remoteAgentAvatars: {
    kind: 'cache',
    name: 'RemoteAgentAvatars',
    category: 'conversations',
    resetOnProfileChange: true,
    restoreReset: 'none',
    clear: { kind: 'protected' },
  },
  remoteAttachments: {
    kind: 'cache',
    name: 'RemoteAttachments',
    category: 'files',
    resetOnProfileChange: true,
    restoreReset: 'none',
    clear: { kind: 'protected' },
  },
  agentBrowserCache: {
    kind: 'cache',
    name: 'AgentBrowserCache',
    category: 'browserData',
    resetOnProfileChange: false,
    restoreReset: 'none',
    clear: { kind: 'protected' },
  },
} as const satisfies Record<string, CacheStorageResource>;

const durableEntries: readonly DurableStorageResource[] = Object.values(DURABLE_STORAGE_RESOURCES);
const cacheEntries: readonly CacheStorageResource[] = Object.values(CACHE_STORAGE_RESOURCES);

export const LEGACY_CLEANUP_STORAGE_SUBDIRS: readonly (readonly [string, ...string[]])[] =
  durableEntries.flatMap((resource) => (resource.legacyCleanup ? [resource.segments] : []));

export const STORAGE_GENERATION_CACHE_DIRECTORIES: readonly string[] = cacheEntries.flatMap(
  (resource) => (resource.restoreReset === 'generic' ? [resource.name] : []),
);

export const PROFILE_RESET_CACHE_DIRECTORIES: readonly string[] = cacheEntries.flatMap((resource) =>
  resource.resetOnProfileChange ? [resource.name] : [],
);

export const ALLOWLISTED_TEMP_CACHE_SPECS: readonly AllowlistedTempCacheSpec[] =
  cacheEntries.flatMap((resource) =>
    resource.clear.kind === 'allowlisted'
      ? [
          {
            name: resource.name,
            leases: resource.clear.leases,
            ...(resource.clear.preserveActiveDiagnosticRoot
              ? { preserveActiveDiagnosticRoot: true as const }
              : {}),
          },
        ]
      : [],
  );

export const BACKUP_FLAT_RESOURCE_DIRECTORIES: Readonly<
  Record<string, readonly [string, ...string[]]>
> = Object.fromEntries(
  durableEntries.flatMap((resource) =>
    resource.backup.kind === 'flat' ? [[resource.backup.prefix, resource.segments] as const] : [],
  ),
);

export const BACKUP_SCANNED_FLAT_PREFIXES: readonly string[] = durableEntries.flatMap((resource) =>
  resource.backup.kind === 'flat' && resource.backup.scanOnCapture ? [resource.backup.prefix] : [],
);

export function durableResourcesForCategory(
  category: DurableStorageCategoryId,
): readonly Pick<DurableStorageResource, 'root' | 'segments'>[] {
  return durableEntries.filter((resource) => resource.category === category);
}

export function cacheResourcesForCategory(category: CacheStorageCategoryId): readonly string[] {
  return cacheEntries.flatMap((resource) =>
    resource.category === category ? [resource.name] : [],
  );
}
