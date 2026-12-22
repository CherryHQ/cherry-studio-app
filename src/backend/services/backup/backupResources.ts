import { Directory, File, Paths } from 'expo-file-system';

import { withBackupDatabase } from '@/backend/data/db/backupDatabase';
import {
  parseSshProfileBackup,
  SSH_PROFILE_BACKUP_PATH,
  SSH_PROFILE_SNAPSHOT_MAX_BYTES,
  sshProfileService,
} from '@/backend/data/services/SshProfileService';
import {
  BACKUP_FLAT_RESOURCE_DIRECTORIES,
  BACKUP_SCANNED_FLAT_PREFIXES,
  DURABLE_STORAGE_RESOURCES,
} from '@/backend/data/storage/storageResources';
import { BackupError } from '@/shared/contracts/backup';
import { AGENT_MANAGED_AVATAR_CODECS } from '@/shared/data/types/agentAvatar';
import { FileEntryIdSchema, filenameExtension } from '@/shared/data/types/file';
import { SkillManifestEntrySchema, skillContentHashHex } from '@/shared/data/types/skill';

import { archiveFile } from './backupArchive';
import { assertBackupPath, BACKUP_LIMITS, type BackupManifest } from './backupFormat';

const MANAGED_AGENT_AVATAR_CODECS = Object.values(AGENT_MANAGED_AVATAR_CODECS);
const MANAGED_AGENT_AVATAR_SQL_FILTER = MANAGED_AGENT_AVATAR_CODECS.map(
  (codec) => `avatar LIKE '${codec.prefix}%'`,
).join(' OR ');
const SCANNED_FLAT_PREFIX_SET = new Set(BACKUP_SCANNED_FLAT_PREFIXES);

export function restoredFile(root: Directory, path: string): File {
  assertBackupPath(path);
  if (path === 'database/cherry.db' || path === SSH_PROFILE_BACKUP_PATH)
    return new File(root, ...path.split('/'));
  const skillsPrefix = `${DURABLE_STORAGE_RESOURCES.skills.backup.prefix}/`;
  if (path.startsWith(skillsPrefix)) {
    return new File(
      root,
      ...DURABLE_STORAGE_RESOURCES.skills.segments,
      ...path.slice(skillsPrefix.length).split('/'),
    );
  }
  const slash = path.lastIndexOf('/');
  const prefix = path.slice(0, slash);
  const directory = Object.hasOwn(BACKUP_FLAT_RESOURCE_DIRECTORIES, prefix)
    ? BACKUP_FLAT_RESOURCE_DIRECTORIES[prefix]
    : undefined;
  if (!directory) throw new BackupError('invalid');
  return new File(root, ...directory, path.slice(slash + 1));
}

export function requireDiskSpace(bytes: number): void {
  if (!Number.isSafeInteger(bytes) || bytes < 0) throw new BackupError('invalid');
  if (Paths.availableDiskSpace < bytes + 32 * 1024 * 1024) throw new BackupError('disk-space');
}

export async function describeDatabase(database: File): Promise<{
  requiredPaths: string[];
  counts: BackupManifest['counts'];
}> {
  return withBackupDatabase(database, async (db) => {
    const count = async (table: string) =>
      (await db.getFirstAsync<{ count: number }>(`SELECT COUNT(*) AS count FROM ${table}`))!.count;
    const counts = {
      sessions: await count('agent_session'),
      messages: await count('agent_session_message'),
      files: await count('file_entry'),
      pluginConnections: await count('plugin_authorization'),
    };
    if (counts.files > BACKUP_LIMITS.entries) throw new BackupError('too-large');
    const files = await db.getAllAsync<{ id: string; filename: string }>(
      'SELECT id, filename FROM file_entry',
    );
    const requiredPaths = files.map((file) => {
      const id = FileEntryIdSchema.parse(file.id);
      const ext = filenameExtension(file.filename);
      return `files/${id}${ext ? `.${ext}` : ''}`;
    });
    const agents = await db.getAllAsync<{ avatar: string }>(
      `SELECT avatar FROM agent WHERE ${MANAGED_AGENT_AVATAR_SQL_FILTER} LIMIT ?`,
      BACKUP_LIMITS.entries + 1,
    );
    if (agents.length > BACKUP_LIMITS.entries) throw new BackupError('too-large');
    for (const agent of agents) {
      const codec = MANAGED_AGENT_AVATAR_CODECS.find((entry) =>
        agent.avatar.startsWith(entry.prefix),
      );
      if (!codec) continue;
      requiredPaths.push(`avatars/agents/${agent.avatar.slice(codec.prefix.length)}`);
    }
    const userAvatar = await db.getFirstAsync<{ value: string }>(
      "SELECT value FROM preference WHERE scope = 'default' AND key = 'app.user.avatar'",
    );
    const avatar: unknown = userAvatar ? JSON.parse(userAvatar.value) : null;
    if (typeof avatar === 'string' && avatar.startsWith('avatar-file:'))
      requiredPaths.push(`avatars/user/${avatar.slice('avatar-file:'.length)}`);
    // Backups from before the Skill migration remain valid and have no package resources.
    const skillTable = await db.getFirstAsync<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'agent_global_skill'",
    );
    if (skillTable) {
      const skills = await db.getAllAsync<{
        folderName: string;
        contentHash: string;
        manifest: string;
      }>(
        'SELECT folder_name AS folderName, content_hash AS contentHash, manifest FROM agent_global_skill LIMIT ?',
        BACKUP_LIMITS.entries + 1,
      );
      if (skills.length > BACKUP_LIMITS.entries) throw new BackupError('too-large');
      for (const skill of skills) {
        const files = SkillManifestEntrySchema.array().parse(JSON.parse(skill.manifest));
        for (const file of files)
          requiredPaths.push(
            `skills/${skill.folderName}/${skillContentHashHex(skill.contentHash)}/${file.path}`,
          );
        if (requiredPaths.length + 1 > BACKUP_LIMITS.entries) throw new BackupError('too-large');
      }
    }
    for (const path of requiredPaths) assertBackupPath(path);
    return { requiredPaths: [...new Set(requiredPaths)], counts };
  });
}

export async function captureResources(
  source: Directory,
  target: Directory,
  signal: AbortSignal,
): Promise<{
  paths: string[];
  counts: BackupManifest['counts'];
}> {
  const description = await describeDatabase(archiveFile(target, 'database/cherry.db'));
  const paths = new Set(description.requiredPaths);
  for (const [prefix, directory] of Object.entries(BACKUP_FLAT_RESOURCE_DIRECTORIES)) {
    if (!SCANNED_FLAT_PREFIX_SET.has(prefix)) continue;
    const root = new Directory(source, ...directory);
    if (!root.exists) continue;
    for (const entry of root.list()) {
      if (!(entry instanceof File)) throw new BackupError('invalid');
      const path = `${prefix}/${entry.name}`;
      assertBackupPath(path);
      paths.add(path);
    }
  }
  if (paths.size + 1 > BACKUP_LIMITS.entries) throw new BackupError('too-large');
  const copied = ['database/cherry.db'];
  let totalBytes = archiveFile(target, 'database/cherry.db').size;
  for (const path of [...paths].sort()) {
    signal.throwIfAborted();
    const input = restoredFile(source, path);
    // A full backup never silently omits referenced content.
    if (!input.exists) throw new BackupError('missing-files');
    totalBytes += input.size;
    if (totalBytes > BACKUP_LIMITS.expandedBytes) throw new BackupError('too-large');
    requireDiskSpace(input.size);
    const output = archiveFile(target, path);
    output.parentDirectory.create({ intermediates: true, idempotent: true });
    await input.copy(output);
    copied.push(path);
  }
  signal.throwIfAborted();
  // Capture the portable metadata, never the MMKV files or device credential references.
  const snapshot = sshProfileService.exportSnapshot();
  const snapshotBytes = new TextEncoder().encode(snapshot).length;
  if (
    copied.length + 1 > BACKUP_LIMITS.entries ||
    totalBytes + snapshotBytes > BACKUP_LIMITS.expandedBytes
  )
    throw new BackupError('too-large');
  requireDiskSpace(snapshotBytes);
  const output = archiveFile(target, SSH_PROFILE_BACKUP_PATH);
  output.parentDirectory.create({ intermediates: true, idempotent: true });
  output.create();
  output.writeSync(snapshot);
  copied.push(SSH_PROFILE_BACKUP_PATH);
  return { paths: copied, counts: description.counts };
}

export async function validateResourceReferences(
  root: Directory,
  manifest: BackupManifest,
): Promise<void> {
  const { requiredPaths, counts } = await describeDatabase(archiveFile(root, 'database/cherry.db'));
  if (
    Object.keys(counts).some(
      (key) => counts[key as keyof typeof counts] !== manifest.counts[key as keyof typeof counts],
    )
  )
    throw new BackupError('invalid');
  const available = new Set(manifest.entries.map((entry) => entry.path));
  // Older portable backups have no SSH payload and restore an empty connection list.
  if (available.has(SSH_PROFILE_BACKUP_PATH)) {
    const snapshot = archiveFile(root, SSH_PROFILE_BACKUP_PATH);
    if (snapshot.size > SSH_PROFILE_SNAPSHOT_MAX_BYTES) throw new BackupError('too-large');
    try {
      parseSshProfileBackup(await snapshot.text());
    } catch {
      throw new BackupError('invalid');
    }
  }
  const required = new Set(requiredPaths);
  for (const path of required) if (!available.has(path)) throw new BackupError('invalid');
  for (const entry of manifest.entries) {
    if (
      (entry.path.startsWith('files/') || entry.path.startsWith('skills/')) &&
      !required.has(entry.path)
    )
      throw new BackupError('invalid');
  }
}
