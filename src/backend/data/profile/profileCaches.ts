import { Directory, Paths } from 'expo-file-system';

import { DIAGNOSTIC_SCREENSHOT_DIRECTORY } from '@/shared/contracts/diagnostics';

// Server and file IDs can recur after restore. WeCom also accepts previous export and download
// paths as upload sources. Backup workspaces stay under the storage controller's ownership.
const STORAGE_GENERATION_DIRECTORIES = [
  'mcp-tool-catalog',
  'DeepseekFiles',
  'FileExports',
  'DocumentExport',
  'WecomFiles',
];

/** Disposable content shared by older runtimes; canonical profile data is never removed. */
const CONTENT_DIRECTORIES = [
  ...STORAGE_GENERATION_DIRECTORIES,
  'FilePreviewImages',
  'FilePreviews',
  'PdfText',
  'RemoteAgentAvatars',
  'RemoteAttachments',
  'SshTransfers',
  'SshPreviews',
  'ImageEdits',
  'ImageExports',
  'ModelImages',
  'TextExports',
  'DocumentExportStitch',
  'HtmlConversion',
  'OfficeJobs',
  'SkillStaging',
  'backups',
  'Diagnostics',
  DIAGNOSTIC_SCREENSHOT_DIRECTORY,
  // Expo's temporary picker/manipulation copies can also contain user attachments.
  'ImagePicker',
  'DocumentPicker',
  'ImageManipulator',
];

const UUID = '[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}';
const TEMPORARY_DIRECTORY = new RegExp(`^(?:backup-schema|deepseek-import)-${UUID}$`);
const TEMPORARY_FILE = new RegExp(`^(?:mcp-${UUID}|deepseek-(?:asr|speech)-${UUID}\\.wav)$`);

function deleteCacheDirectories(names: readonly string[]): void {
  for (const name of names) {
    const directory = new Directory(Paths.cache, name);
    if (directory.exists) directory.delete();
  }
}

/** Run before readers open a restored or rolled-back storage generation. */
export function resetStorageGenerationCaches(): void {
  deleteCacheDirectories(STORAGE_GENERATION_DIRECTORIES);
}

/** Run before profile stores/readers open, after the previous JS runtime has stopped. */
export function resetProfileCaches(): void {
  deleteCacheDirectories(CONTENT_DIRECTORIES);
  for (const entry of Paths.cache.list()) {
    const pattern = entry instanceof Directory ? TEMPORARY_DIRECTORY : TEMPORARY_FILE;
    if (pattern.test(entry.name)) entry.delete();
  }
}
