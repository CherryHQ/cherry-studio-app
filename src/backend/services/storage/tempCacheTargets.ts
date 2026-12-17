import type { StorageLeaseKind } from '@/shared/contracts/storage';

export type TempCacheDirectorySpec = {
  readonly name: string;
  readonly leases: readonly StorageLeaseKind[];
  /** Preserves the active JS runtime's current diagnostic directory while sweeping older runs. */
  readonly preserveActiveDiagnosticRoot?: true;
};

export type TempCacheRootEntrySpec = {
  readonly pattern: RegExp;
  readonly kind: 'directory' | 'file';
  readonly leases: readonly StorageLeaseKind[];
};

/**
 * Cache directories explicitly excluded from `tempCache` and owned by other categories.
 * Listed here so audits and tests can verify zero overlap with One-Tap Clear Cache.
 */
export const PROTECTED_CACHE_DIRECTORIES = ['FilePreviewImages'] as const;

/**
 * Explicit allowlist of rebuildable directories under `Paths.cache` eligible for One-Tap Clear Cache.
 * Any directory not listed here (or held by one of its active leases) is never touched.
 */
export const TEMP_CACHE_DIRECTORY_SPECS: readonly TempCacheDirectorySpec[] = [
  // Temporary export & conversion artifacts
  { name: 'DocumentExport', leases: ['document-export', 'download'] },
  { name: 'DocumentExportStitch', leases: ['document-export'] },
  { name: 'HtmlConversion', leases: ['document-export'] },
  { name: 'ImageExports', leases: ['document-export'] },
  { name: 'FileExports', leases: ['document-export', 'agent-working-storage'] },
  { name: 'OfficeJobs', leases: ['document-export', 'agent-working-storage', 'storage-gate'] },
  { name: 'WecomFiles', leases: ['document-export', 'agent-working-storage', 'download'] },

  // Download & remote transfer scratch
  { name: 'app-updates', leases: ['download'] },
  { name: 'RemoteAttachments', leases: ['download'] },
  { name: 'SshTransfers', leases: ['download', 'storage-gate'] },
  { name: 'SshPreviews', leases: [] },

  // Image decode, picker scratch, OCR text, and catalog caches
  { name: 'ModelImages', leases: ['agent-working-storage', 'storage-gate'] },
  { name: 'ImageEdits', leases: ['storage-gate'] },
  { name: 'ImagePicker', leases: [] },
  { name: 'DocumentPicker', leases: ['backup'] },
  { name: 'ImageManipulator', leases: [] },
  { name: 'PdfText', leases: [] },
  { name: 'DeepseekFiles', leases: ['agent-working-storage'] },
  { name: 'RemoteAgentAvatars', leases: [] },
  { name: 'mcp-tool-catalog', leases: [] },

  // Staging & scratch guarded by dedicated leases
  { name: 'backups', leases: ['backup', 'storage-gate'] },
  { name: 'SkillStaging', leases: ['skill-staging', 'storage-gate'] },
  { name: 'Diagnostics', leases: [], preserveActiveDiagnosticRoot: true },
];

/**
 * Explicit allowlist of top-level generated temp entries directly inside `Paths.cache`.
 */
export const TEMP_CACHE_ROOT_ENTRY_SPECS: readonly TempCacheRootEntrySpec[] = [
  {
    pattern: /^deepseek-import-[\da-f-]+$/i,
    kind: 'directory',
    leases: ['deepseek-import', 'download'],
  },
  {
    pattern: /^deepseek-asr-[\da-f-]+\.wav$/i,
    kind: 'file',
    leases: ['voice'],
  },
  {
    pattern: /^mcp-[\da-f-]{36}$/i,
    kind: 'directory',
    leases: ['download', 'storage-gate'],
  },
  {
    pattern: /^backup-schema-[\da-f-]{36}$/i,
    kind: 'directory',
    leases: ['backup', 'storage-gate'],
  },
];
