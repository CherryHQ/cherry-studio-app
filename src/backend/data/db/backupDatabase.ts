import { CryptoDigestAlgorithm, digestStringAsync, randomUUID } from 'expo-crypto';
import { Directory, File } from 'expo-file-system';
import { backupDatabaseAsync, openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';

import { BackupError } from '@/shared/contracts/backup';
import { getActiveProfile, isSameEnterpriseIdentity } from '@/shared/data/activeProfile';
import {
  DEVICE_LOCAL_PREFERENCE_KEYS,
  ENTERPRISE_DEFAULT_MODEL_KEYS,
} from '@/shared/data/preference/preferenceSchema';

import { EnterpriseIdentitySchema } from '../profile';
import { installMessageSearch } from './customSql';
import { validateFileLibraryDatabase } from './fileLibraryValidation';
import { applyDatabaseMigrations, type DatabaseMigrationProgress } from './migrationRunner';
import { migrations } from './migrations';
import {
  ANALYTICS_STATE_PREFIX,
  BACKUP_PROFILE_KEY,
  ENTERPRISE_SYNC_STATE_KEY,
} from './schemas/appState';

export type BackupMigration = { when: number; sha256: string };
export type BackupDatabaseVersion = { migrations: BackupMigration[] };

const migrationSql = (index: number): string => {
  const key = `m${String(index).padStart(4, '0')}` as keyof typeof migrations.migrations;
  const sql = migrations.migrations[key];
  if (!sql) throw new BackupError('incompatible');
  return sql;
};
const sha256 = (value: string) => digestStringAsync(CryptoDigestAlgorithm.SHA256, value);

export async function bundledBackupVersion(): Promise<BackupDatabaseVersion> {
  return {
    migrations: await Promise.all(
      migrations.journal.entries.map(async (entry) => ({
        when: entry.when,
        sha256: await sha256(migrationSql(entry.idx)),
      })),
    ),
  };
}

export async function withBackupDatabase<T>(
  file: File,
  run: (db: SQLiteDatabase) => Promise<T>,
): Promise<T> {
  file.parentDirectory.create({ intermediates: true, idempotent: true });
  const db = await openDatabaseAsync(
    file.name,
    {
      useNewConnection: true,
      finalizeUnusedStatementsBeforeClosing: false,
    },
    file.parentDirectory.uri,
  );
  try {
    return await run(db);
  } finally {
    await db.closeAsync();
  }
}

/** A sealed snapshot of any SQLite database; its source stays open. */
export async function captureDatabase(source: SQLiteDatabase, target: File): Promise<void> {
  await withBackupDatabase(target, async (destination) => {
    await backupDatabaseAsync({ sourceDatabase: source, destDatabase: destination });
    await sealDatabase(destination);
  });
  assertNoSidecars(target);
}

const analyticsKeys = ANALYTICS_STATE_PREFIX + '*';

function removeAnalytics(db: SQLiteDatabase) {
  return db.runAsync('DELETE FROM app_state WHERE key GLOB ?', analyticsKeys);
}

/** Copy only the receiving device's live state, after the staged backup passed validation.
 * A request may have finished between staging the restore and restarting the app. */
export async function carryDeviceAnalytics(previous: SQLiteDatabase, restored: SQLiteDatabase) {
  const rows = await previous.getAllAsync<{
    key: string;
    value: string;
    created_at: number;
    updated_at: number;
  }>(
    'SELECT key, value, created_at, updated_at FROM app_state WHERE key GLOB ? ORDER BY rowid',
    analyticsKeys,
  );
  await restored.execAsync('BEGIN IMMEDIATE');
  try {
    await removeAnalytics(restored);
    for (const row of rows) {
      await restored.runAsync(
        'INSERT INTO app_state (key, value, created_at, updated_at) VALUES (?, ?, ?, ?)',
        row.key,
        row.value,
        row.created_at,
        row.updated_at,
      );
    }
    await restored.execAsync('COMMIT');
  } catch (error) {
    await restored.execAsync('ROLLBACK');
    throw error;
  }
}

/**
 * An enterprise copy records whose data it is, so only the same identity can restore it. It keeps
 * conversations and Agents, delivered ones included, but none of the organization's own content:
 * providers stay only as the model references Agents and messages hold, without keys; delivered
 * Agents lose their instructions; delivered MCP servers, Skills and default models are left out.
 * Without a sync state, a restore opens only after the first sync has delivered them again.
 */
export async function prepareEnterpriseBackup(db: SQLiteDatabase): Promise<void> {
  // Restore always removes the stamp, so a live database never carries one.
  const { identity } = getActiveProfile();
  const removed = await removeAnalytics(db);
  if (!identity) {
    if (removed.changes > 0) await db.execAsync('VACUUM');
    return;
  }
  const now = Date.now();
  await db.execAsync('PRAGMA foreign_keys = ON; BEGIN IMMEDIATE');
  try {
    await db.runAsync("UPDATE user_provider SET api_keys = '[]'");
    await db.runAsync("UPDATE agent SET instructions = '' WHERE managed_remote_id IS NOT NULL");
    await db.runAsync(
      'DELETE FROM agent_tool_binding WHERE mcp_server_id IN (SELECT id FROM mcp_server WHERE managed_remote_id IS NOT NULL)',
    );
    await db.runAsync('DELETE FROM mcp_server WHERE managed_remote_id IS NOT NULL');
    await db.runAsync('DELETE FROM agent_global_skill WHERE managed_remote_id IS NOT NULL');
    await db.runAsync(
      `DELETE FROM preference WHERE scope = 'default' AND key IN (${ENTERPRISE_DEFAULT_MODEL_KEYS.map(() => '?').join(',')})`,
      ...ENTERPRISE_DEFAULT_MODEL_KEYS,
    );
    await db.runAsync('DELETE FROM app_state WHERE key = ?', ENTERPRISE_SYNC_STATE_KEY);
    await db.runAsync(
      'INSERT INTO app_state (key, value, created_at, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
      BACKUP_PROFILE_KEY,
      JSON.stringify(identity),
      now,
      now,
    );
    await db.execAsync('COMMIT');
  } catch (error) {
    await db.execAsync('ROLLBACK');
    throw error;
  }
  // Free pages keep removed rows, including keys the live database replaced earlier.
  await db.execAsync('VACUUM');
}

async function readBackupProfile(db: SQLiteDatabase) {
  const row = await db.getFirstAsync<{ value: string }>(
    'SELECT value FROM app_state WHERE key = ?',
    BACKUP_PROFILE_KEY,
  );
  if (!row) return null;
  try {
    return EnterpriseIdentitySchema.parse(JSON.parse(row.value));
  } catch {
    throw new BackupError('invalid');
  }
}

/** A backup restores only into the data it came from: local data or the same enterprise identity. */
export async function assertBackupBelongsToActiveProfile(db: SQLiteDatabase): Promise<void> {
  const source = await readBackupProfile(db);
  const { identity } = getActiveProfile();
  if (source ? !(identity && isSameEnterpriseIdentity(source, identity)) : identity)
    throw new BackupError('other-account');
}

async function sealDatabase(db: SQLiteDatabase): Promise<void> {
  const result = await db.getFirstAsync<{ busy: number }>('PRAGMA wal_checkpoint(TRUNCATE)');
  if (result && result.busy !== 0) throw new BackupError('busy');
  await db.execAsync('PRAGMA journal_mode = DELETE');
}

export function assertNoSidecars(file: File): void {
  for (const suffix of ['-wal', '-shm']) {
    if (new File(`${file.uri}${suffix}`).exists)
      throw new BackupError('storage', 'Unsealed backup database.');
  }
}

async function applyMigrations(
  db: SQLiteDatabase,
  count: number,
  onProgress?: (progress: DatabaseMigrationProgress) => void,
): Promise<void> {
  for (const entry of migrations.journal.entries.slice(0, count)) {
    migrationSql(entry.idx);
  }
  await applyDatabaseMigrations(db, migrations, { onProgress, targetCount: count });
}

async function validateBackupVersion(version: BackupDatabaseVersion): Promise<void> {
  const bundled = await bundledBackupVersion();
  if (
    !version.migrations.length ||
    version.migrations.length > bundled.migrations.length ||
    version.migrations.some(
      (entry, index) =>
        entry.when !== bundled.migrations[index].when ||
        entry.sha256 !== bundled.migrations[index].sha256,
    )
  ) {
    throw new BackupError('incompatible');
  }
}

async function validateMigrationJournal(
  db: SQLiteDatabase,
  version: BackupDatabaseVersion,
): Promise<void> {
  const applied = await db.getAllAsync<{ created_at: number; hash: string }>(
    'SELECT created_at, hash FROM __drizzle_migrations ORDER BY created_at',
  );
  if (
    applied.length !== version.migrations.length ||
    applied.some(
      (entry, index) => entry.created_at !== version.migrations[index].when || entry.hash !== '',
    )
  )
    throw new BackupError('incompatible');
}

async function validateDatabaseContents(db: SQLiteDatabase): Promise<void> {
  const integrity = await db.getFirstAsync<{ integrity_check: string }>('PRAGMA integrity_check');
  if (integrity?.integrity_check !== 'ok') throw new BackupError('invalid');
  const sessionKeys = await db.getAllAsync<{ id: number; from: string }>(
    'PRAGMA foreign_key_list(agent_session)',
  );
  const workspaceKey = sessionKeys.find((key) => key.from === 'workspace_folder_id')?.id;
  const agentKeys = await db.getAllAsync<{ id: number; from: string }>(
    'PRAGMA foreign_key_list(agent)',
  );
  const defaultWorkspaceKey = agentKeys.find(
    (key) => key.from === 'default_workspace_folder_id',
  )?.id;
  const violations = await db.getAllAsync<{ table: string; fkid: number }>(
    'PRAGMA foreign_key_check',
  );
  if (
    violations.some(
      ({ table, fkid }) =>
        !(table === 'agent_session' && fkid === workspaceKey) &&
        !(table === 'agent' && fkid === defaultWorkspaceKey),
    )
  )
    throw new BackupError('invalid');
  await validateFileLibraryDatabase(db);
  await validateAgentTrashDatabase(db);
}

async function validateAgentTrashDatabase(db: SQLiteDatabase): Promise<void> {
  const columns = await db.getAllAsync<{ name: string }>('PRAGMA table_info(agent_session)');
  if (!columns.some((column) => column.name === 'trashed_with')) return;
  const invalidAgent = await db.getFirstAsync(`
    SELECT 1
    FROM agent
    WHERE (purged_at IS NOT NULL AND deleted_at IS NULL)
       OR (managed_remote_id IS NOT NULL AND deleted_at IS NOT NULL AND purged_at IS NULL)
    LIMIT 1
  `);
  if (invalidAgent) throw new BackupError('invalid', 'Invalid Agent trash state.');
  const activeSessionOfTrashedAgent = await db.getFirstAsync(`
    SELECT 1
    FROM agent_session AS s
    JOIN agent AS a ON a.id = s.agent_id
    WHERE s.deleted_at IS NULL
      AND a.deleted_at IS NOT NULL
      AND a.purged_at IS NULL
    LIMIT 1
  `);
  if (activeSessionOfTrashedAgent) {
    throw new BackupError('invalid', 'Active Session belongs to a trashed Agent.');
  }
  const invalidSession = await db.getFirstAsync(`
    SELECT 1
    FROM agent_session AS s
    LEFT JOIN agent AS a ON a.id = s.trashed_with
    WHERE s.trashed_with IS NOT NULL
      AND (
        s.deleted_at IS NULL
        OR s.trashed_with != s.agent_id
        OR a.id IS NULL
        OR a.deleted_at IS NULL
        OR a.purged_at IS NOT NULL
        OR a.deleted_at != s.deleted_at
      )
    LIMIT 1
  `);
  if (invalidSession) throw new BackupError('invalid', 'Invalid Session trash references.');
  const invalidOwnedSession = await db.getFirstAsync(`
    SELECT 1
    FROM agent_session AS s
    JOIN agent_session AS owner ON owner.id = s.owner_session_id
    WHERE s.deleted_at IS NOT owner.deleted_at
       OR s.trashed_with IS NOT owner.trashed_with
    LIMIT 1
  `);
  if (invalidOwnedSession) {
    throw new BackupError('invalid', 'Owned Session trash state does not match its owner.');
  }
}

/** Check an already normalized database without rewriting the staged file or its hash. */
export async function validateBackupDatabase(
  file: File,
  version: BackupDatabaseVersion,
): Promise<void> {
  await validateBackupVersion(version);
  await withBackupDatabase(file, async (db) => {
    await db.execAsync('PRAGMA query_only = ON');
    await validateMigrationJournal(db, version);
    await validateDatabaseContents(db);
  });
}

const quoteIdentifier = (name: string) => `"${name.replaceAll('"', '""')}"`;
const identifierKey = (name: string) => name.replace(/[A-Z]/g, (letter) => letter.toLowerCase());

/** Import data only. The destination's migrations own every table, index and constraint. */
async function copyBackupRows(db: SQLiteDatabase, source: File): Promise<void> {
  await db.runAsync(
    'ATTACH DATABASE ? AS backup_source',
    decodeURIComponent(new URL(source.uri).pathname),
  );
  try {
    const tables = await db.getAllAsync<{ name: string }>(
      `SELECT name FROM main.sqlite_master WHERE type = 'table'
       AND name NOT GLOB 'sqlite_*' AND name != '__drizzle_migrations' ORDER BY name`,
    );
    const sourceTables = await db.getAllAsync<{ name: string; type: string }>(
      'PRAGMA backup_source.table_list',
    );
    await db.execAsync('PRAGMA foreign_keys = OFF; BEGIN IMMEDIATE');
    try {
      for (const { name } of tables) {
        if (
          !sourceTables.some(
            (table) => table.type === 'table' && identifierKey(table.name) === name,
          )
        )
          throw new BackupError('invalid', `Missing backup table: ${name}.`);
        const columns = await db.getAllAsync<{
          name: string;
          notnull: number;
          dflt_value: string | null;
        }>(`PRAGMA main.table_info(${quoteIdentifier(name)})`);
        const sourceColumns = new Set(
          (
            await db.getAllAsync<{ name: string }>(
              `PRAGMA backup_source.table_info(${quoteIdentifier(name)})`,
            )
          ).map((column) => identifierKey(column.name)),
        );
        if (
          columns.some((column) => {
            if (sourceColumns.has(column.name)) return false;
            // These values are backfilled only when restoring a database from before their
            // migrations. A backup claiming the newer schema must carry the persisted values.
            const isTranscriptColumn =
              (name === 'agent_session' &&
                (column.name === 'active_node_id' || column.name === 'last_pos')) ||
              (name === 'agent_session_message' &&
                (column.name === 'parent_id' ||
                  column.name === 'siblings_group_id' ||
                  column.name === 'pos' ||
                  column.name === 'reply_id'));
            const isTrashColumn =
              (name === 'agent' && (column.name === 'deleted_at' || column.name === 'purged_at')) ||
              (name === 'agent_session' &&
                (column.name === 'deleted_at' ||
                  column.name === 'trashed_with' ||
                  column.name === 'owner_session_id'));
            return (
              (column.notnull && column.dflt_value === null) || isTranscriptColumn || isTrashColumn
            );
          })
        )
          throw new BackupError('invalid', `Missing required backup column in ${name}.`);
        const copiedColumns = columns
          .filter(
            (column) =>
              sourceColumns.has(column.name) &&
              !(
                name === 'agent_session' &&
                (column.name === 'root_session_id' || column.name === 'family_last_activity_at')
              ) &&
              !(name === 'agent_session_message' && column.name === 'fts_rowid'),
          )
          .map((column) => quoteIdentifier(column.name))
          .join(', ');
        await db.execAsync(
          `INSERT INTO main.${quoteIdentifier(name)} (${copiedColumns}) SELECT ${copiedColumns} FROM backup_source.${quoteIdentifier(name)}`,
        );
      }
      await db.execAsync('COMMIT');
    } catch (error) {
      await db.execAsync('ROLLBACK');
      if (/constraint failed|datatype mismatch/i.test(String(error)))
        throw new BackupError(
          'invalid',
          'Backup records violate the standard database constraints.',
        );
      throw error;
    }
  } finally {
    await db.execAsync('DETACH DATABASE backup_source');
  }
}

/** Rebuild only the private copy; exports regenerate its journal, restores require matching history. */
export async function normalizeBackupDatabase(
  file: File,
  version: BackupDatabaseVersion,
  purpose: 'export' | 'restore' = 'restore',
): Promise<void> {
  await validateBackupVersion(version);
  // Keep interrupted normalization inside the operation's existing cleanup boundary.
  const directory = new Directory(file.parentDirectory, `backup-normalize-${randomUUID()}`);
  directory.create();
  try {
    await withBackupDatabase(file, async (source) => {
      if (purpose === 'restore') await validateMigrationJournal(source, version);
      await withBackupDatabase(new File(directory, 'cherry.db'), async (db) => {
        // Match the source schema here, including part/output tables in 0018+.
        // Older backups still hold inline parts. Their restore applies the remaining migrations
        // after these records have been copied into the matching historical schema.
        await applyMigrations(db, version.migrations.length);
        await copyBackupRows(db, file);
        // Search row IDs and FTS tables are derived state, not portable records.
        await db.execAsync('UPDATE agent_session_message SET fts_rowid = rowid');
        await installMessageSearch(db);
        await validateDatabaseContents(db);
        await backupDatabaseAsync({ sourceDatabase: db, destDatabase: source });
      });
      await sealDatabase(source);
    });
    assertNoSidecars(file);
  } finally {
    if (directory.exists) directory.delete();
  }
}

export type DevicePreferenceRow = { key: string; value: string | null };
export function readDevicePreferences(db: SQLiteDatabase): Promise<DevicePreferenceRow[]> {
  return db.getAllAsync<DevicePreferenceRow>(
    `SELECT key, value FROM preference WHERE scope = 'default' AND key IN (${DEVICE_LOCAL_PREFERENCE_KEYS.map(() => '?').join(',')})`,
    [...DEVICE_LOCAL_PREFERENCE_KEYS],
  );
}

export async function prepareRestoredDatabase(
  file: File,
  preferences: DevicePreferenceRow[],
  onProgress?: (progress: DatabaseMigrationProgress) => void,
): Promise<void> {
  await withBackupDatabase(file, async (db) => {
    await applyMigrations(db, migrations.journal.entries.length, onProgress);
    await installMessageSearch(db);
    await restoreDeviceState(db, preferences);
    await sealDatabase(db);
  });
  assertNoSidecars(file);
}

/** Reset execution and device-bound credentials before the imported store can open. */
export async function restoreDeviceState(
  db: SQLiteDatabase,
  preferences: DevicePreferenceRow[],
): Promise<void> {
  await db.execAsync('PRAGMA foreign_keys = ON; BEGIN IMMEDIATE');
  try {
    const now = Date.now();
    await db.runAsync(
      'UPDATE agent_session SET workspace_folder_id = NULL WHERE workspace_folder_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM file_folder WHERE id = agent_session.workspace_folder_id)',
    );
    await db.runAsync(
      'UPDATE agent SET default_workspace_folder_id = NULL WHERE default_workspace_folder_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM file_folder WHERE id = agent.default_workspace_folder_id)',
    );
    // Device, network and paid capabilities need fresh consent on the destination.
    await db.runAsync(`DELETE FROM mini_app_grant WHERE permission NOT IN (
      'storage.get','storage.set','storage.delete','storage.keys','db.read','db.write',
      'file.save','file.load','file.list','file.delete'
    )`);
    await db.runAsync('DELETE FROM desktop_connection');
    await db.runAsync('DELETE FROM app_state WHERE key = ?', BACKUP_PROFILE_KEY);
    await removeAnalytics(db);
    await db.runAsync(
      "UPDATE agent_session_message SET status = 'interrupted', updated_at = ? WHERE status IN ('pending','streaming')",
      now,
    );
    await db.runAsync(
      "UPDATE job SET status = 'cancelled', cancel_requested = 1, finished_at = ?, updated_at = ? WHERE status IN ('pending','delayed','running')",
      now,
      now,
    );
    const grants = await db.getAllAsync<{ id: string }>('SELECT id FROM plugin_authorization');
    for (const grant of grants) {
      await db.runAsync(
        'UPDATE plugin_authorization SET credential = ? WHERE id = ?',
        JSON.stringify({ storage: 'secure-store-v1', id: randomUUID() }),
        grant.id,
      );
    }
    const mcpGrants = await db.getAllAsync<{ id: string }>(
      "SELECT id FROM mcp_server WHERE origin = 'remote' AND oauth IS NOT NULL",
    );
    for (const grant of mcpGrants) {
      // Preserve the OAuth/client configuration, but never reuse a source profile's grant.
      await db.runAsync(
        "UPDATE mcp_server SET oauth = json_set(oauth, '$.authorizationId', ?), is_active = 0, updated_at = ? WHERE id = ?",
        randomUUID(),
        now,
        grant.id,
      );
    }
    for (const key of DEVICE_LOCAL_PREFERENCE_KEYS) {
      await db.runAsync("DELETE FROM preference WHERE scope = 'default' AND key = ?", key);
    }
    for (const entry of preferences) {
      await db.runAsync(
        "INSERT INTO preference (scope, key, value, created_at, updated_at) VALUES ('default', ?, ?, ?, ?)",
        entry.key,
        entry.value,
        now,
        now,
      );
    }
    if ((await db.getAllAsync('PRAGMA foreign_key_check')).length) throw new BackupError('invalid');
    await validateFileLibraryDatabase(db);
    await validateAgentTrashDatabase(db);
    await db.execAsync('COMMIT');
  } catch (error) {
    await db.execAsync('ROLLBACK');
    throw error;
  }
}
