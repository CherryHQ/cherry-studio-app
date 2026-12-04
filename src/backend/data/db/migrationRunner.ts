import type { SQLiteBindValue, SQLiteDatabase } from 'expo-sqlite';

import { CUSTOM_SQL_JOURNAL_KEY, runSqliteTransaction } from './customSql';

export type DatabaseMigrationProgress = {
  completed: number;
  total: number;
  done?: boolean;
};

export type MigrationSqliteClient = Pick<
  SQLiteDatabase,
  'execAsync' | 'runAsync' | 'getAllAsync' | 'getFirstAsync'
>;

export type MigrationJournalEntry = {
  idx: number;
  when: number;
  tag: string;
};

export type MigrationBundle = {
  journal: {
    entries: readonly MigrationJournalEntry[];
  };
  migrations: Record<string, string>;
};

export type ApplyDatabaseMigrationsOptions = {
  targetCount?: number;
  onProgress?: (progress: DatabaseMigrationProgress) => void;
  checkpointBytes?: number;
  messageBatchRows?: number;
  messageBatchBytes?: number;
  sessionBatchSize?: number;
  sessionBatchMessages?: number;
};

type ProgressRange = {
  start: number;
  span: number;
};

type Migration0018Progress = {
  lastRowid: number;
  processed: number;
  total: number;
};

type Migration0019Progress = {
  lastSessionRowid: number;
  processed: number;
  total: number;
};

const MIGRATION_0018_TAG = '0018_agent_session_message_parts';
const MIGRATION_0019_TAG = '0019_agent_session_timeline_pos';
const HEAVY_MIGRATION_TAGS = new Set([MIGRATION_0018_TAG, MIGRATION_0019_TAG]);
const PROGRESS_KEY_PREFIX = 'migration-progress:';
const PROGRESS_SCALE = 1_000;

const DEFAULT_MESSAGE_BATCH_ROWS = 500;
const DEFAULT_MESSAGE_BATCH_BYTES = 4 * 1024 * 1024;
const DEFAULT_CHECKPOINT_BYTES = 8 * 1024 * 1024;
const DEFAULT_SESSION_BATCH_SIZE = 50;
const DEFAULT_SESSION_BATCH_MESSAGES = 2_000;
// Each session batch repeats the session ID list 4 times, so keep below SQLite's 999 variable limit.
const MAX_SESSION_BATCH_SIZE = 200;

const CREATE_DRIZZLE_MIGRATIONS_SQL = `CREATE TABLE IF NOT EXISTS "__drizzle_migrations" (
  id SERIAL PRIMARY KEY,
  hash text NOT NULL,
  created_at numeric
)`;

const CREATE_0018_TABLES_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS \`agent_session_message_part\` (
    \`id\` text PRIMARY KEY NOT NULL,
    \`message_id\` text NOT NULL,
    \`session_id\` text NOT NULL,
    \`seq\` integer NOT NULL,
    \`type\` text NOT NULL,
    \`payload\` text NOT NULL,
    \`pos\` integer,
    \`created_at\` integer NOT NULL,
    \`updated_at\` integer NOT NULL,
    FOREIGN KEY (\`message_id\`) REFERENCES \`agent_session_message\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`session_id\`) REFERENCES \`agent_session\`(\`id\`) ON UPDATE no action ON DELETE cascade
  )`,
  `CREATE TABLE IF NOT EXISTS \`agent_session_tool_output\` (
    \`message_id\` text NOT NULL,
    \`tool_call_id\` text NOT NULL,
    \`part_id\` text DEFAULT '' NOT NULL,
    \`session_id\` text NOT NULL,
    \`output\` text NOT NULL,
    \`created_at\` integer NOT NULL,
    \`updated_at\` integer NOT NULL,
    PRIMARY KEY(\`message_id\`, \`tool_call_id\`, \`part_id\`),
    FOREIGN KEY (\`message_id\`) REFERENCES \`agent_session_message\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`session_id\`) REFERENCES \`agent_session\`(\`id\`) ON UPDATE no action ON DELETE cascade
  )`,
  'DROP INDEX IF EXISTS `agent_session_message_resource_idx`',
];

const CREATE_0018_INDEX_STATEMENTS = [
  'CREATE UNIQUE INDEX IF NOT EXISTS `agent_session_message_part_message_seq_uniq` ON `agent_session_message_part` (`message_id`,`seq`)',
  'CREATE INDEX IF NOT EXISTS `agent_session_message_part_session_idx` ON `agent_session_message_part` (`session_id`)',
  'CREATE UNIQUE INDEX IF NOT EXISTS `agent_session_message_part_pos_uniq` ON `agent_session_message_part` (`session_id`,`pos`)',
  'CREATE INDEX IF NOT EXISTS `agent_session_message_part_session_type_msg_idx` ON `agent_session_message_part` (`session_id`,`type`,`message_id`)',
  'CREATE INDEX IF NOT EXISTS `agent_session_tool_output_session_idx` ON `agent_session_tool_output` (`session_id`)',
  'CREATE INDEX IF NOT EXISTS `agent_session_message_model_id_idx` ON `agent_session_message` (`model_id`)',
];

const INSERT_0018_PARTS_BATCH_SQL = `
INSERT INTO agent_session_message_part (id, message_id, session_id, seq, type, payload, created_at, updated_at)
SELECT lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' ||
    substr(lower(hex(randomblob(2))), 2) || '-' ||
    substr('89ab', (random() & 3) + 1, 1) || substr(lower(hex(randomblob(2))), 2) || '-' ||
    lower(hex(randomblob(6))),
  message.id, message.session_id, part.key,
  CASE WHEN part.type = 'object' THEN coalesce(part.value ->> '$.type', '') ELSE '' END,
  CASE part.type
    WHEN 'object' THEN part.value
    WHEN 'array' THEN part.value
    WHEN 'true' THEN 'true'
    WHEN 'false' THEN 'false'
    ELSE json_quote(part.value)
  END,
  message.created_at, message.updated_at
FROM agent_session_message AS message
CROSS JOIN json_each(
  CASE WHEN json_valid(message.data) THEN
    CASE json_type(message.data, '$.parts')
      WHEN 'array' THEN json_extract(message.data, '$.parts')
      ELSE CASE WHEN json_type(message.data) = 'object' AND json_type(message.data, '$.parts') IS NULL
        THEN '[]' ELSE '[null]' END
    END
  ELSE '[null]' END
) AS part
WHERE message.rowid > ? AND message.rowid <= ?
  AND EXISTS (SELECT 1 FROM agent_session AS session WHERE session.id = message.session_id)`;

const INSERT_0018_TOOL_OUTPUT_BATCH_SQL = `
INSERT INTO agent_session_tool_output (message_id, tool_call_id, part_id, session_id, output, created_at, updated_at)
SELECT message_id, coalesce(payload ->> '$.toolCallId', ''), id, session_id,
  payload -> '$.output', created_at, updated_at
FROM agent_session_message_part
WHERE rowid > ?
  AND type = 'dynamic-tool'
  AND payload ->> '$.state' IN ('output-available', 'error')
  AND coalesce(payload ->> '$.toolRef.capabilityId', payload ->> '$.toolName', '') NOT IN (
    'load_skill', 'adapt_skill', 'load_workflow', 'desktop_dispatch_task', 'agent_create', 'agent_update',
    'ask_user_question', 'write_file', 'edit_file', 'transcribe_audio', 'web_search', 'web_fetch',
    'builtin_web_search', 'builtin_web_search_preview'
  )
  AND json_type(payload, '$.output.$deferredToolResult') IS NULL
  AND length(CAST((payload -> '$.output') AS BLOB)) > 32768`;

const UPDATE_0018_DEFERRED_PARTS_BATCH_SQL = `
UPDATE agent_session_message_part AS part
SET payload = json_set(part.payload, '$.output', (
  SELECT json_patch(
    json_object(
      '$deferredToolResult', json_patch(
        json_object('sessionId', result.session_id, 'messageId', result.message_id,
          'toolCallId', result.tool_call_id, 'partId', result.part_id,
          'byteLength', length(CAST(result.output AS BLOB))),
        json_object('excerpt', substr(coalesce(
          CASE WHEN json_type(result.output, '$.value') = 'text' THEN result.output ->> '$.value' END,
          CASE WHEN json_type(result.output, '$.value.output') = 'text' THEN result.output ->> '$.value.output' END,
          CASE WHEN json_type(result.output, '$.value.stdout') = 'text' THEN result.output ->> '$.value.stdout' END,
          CASE WHEN json_type(result.output, '$.value.text') = 'text' THEN result.output ->> '$.value.text' END,
          CASE WHEN json_type(result.output, '$.value.error.message') = 'text' THEN result.output ->> '$.value.error.message' END
        ), 1, 256))
      ),
      'artifacts', json(CASE
        WHEN json_type(result.output, '$.artifacts') = 'array' THEN result.output -> '$.artifacts'
        ELSE '[]'
      END)
    ),
    json_object(
      'mcpSource', json(result.output -> '$.mcpSource'),
      'mcpApp', json(result.output -> '$.mcpApp'),
      'summary', json((
        SELECT json_group_object(key, json(CASE
          WHEN type = 'text' THEN json_quote(substr(value, 1, 256))
          WHEN type = 'true' THEN 'true'
          WHEN type = 'false' THEN 'false'
          ELSE json_quote(value)
        END))
        FROM (
          SELECT 'isError' AS key,
            CASE WHEN json_type(result.output, '$.value') = 'object' AND json_type(result.output, '$.value.isError') IS NOT NULL
              THEN json_type(result.output, '$.value.isError')
              ELSE json_type(result.output, '$.isError') END AS type,
            CASE WHEN json_type(result.output, '$.value') = 'object' AND json_type(result.output, '$.value.isError') IS NOT NULL
              THEN result.output ->> '$.value.isError'
              ELSE result.output ->> '$.isError' END AS value
          UNION ALL SELECT 'status', json_type(result.output, '$.value.status'), result.output ->> '$.value.status'
            WHERE json_type(result.output, '$.value') = 'object'
          UNION ALL SELECT 'state', json_type(result.output, '$.value.state'), result.output ->> '$.value.state'
            WHERE json_type(result.output, '$.value') = 'object'
          UNION ALL SELECT 'error',
            CASE
              WHEN json_type(result.output, '$.value.error.message') = 'text' THEN 'text'
              WHEN json_type(result.output, '$.value.error') = 'text' THEN 'text'
            END,
            CASE
              WHEN json_type(result.output, '$.value.error.message') = 'text' THEN result.output ->> '$.value.error.message'
              WHEN json_type(result.output, '$.value.error') = 'text' THEN result.output ->> '$.value.error'
            END
            WHERE json_type(result.output, '$.value') = 'object'
          UNION ALL SELECT 'filename', json_type(result.output, '$.value.filename'), result.output ->> '$.value.filename'
            WHERE json_type(result.output, '$.value') = 'object'
          UNION ALL SELECT 'code', json_type(result.output, '$.value.code'), result.output ->> '$.value.code'
            WHERE json_type(result.output, '$.value') = 'object'
          UNION ALL SELECT 'name', json_type(result.output, '$.value.name'), result.output ->> '$.value.name'
            WHERE json_type(result.output, '$.value') = 'object'
          UNION ALL SELECT 'exitCode', json_type(result.output, '$.value.exitCode'), result.output ->> '$.value.exitCode'
            WHERE json_type(result.output, '$.value') = 'object'
          UNION ALL SELECT 'lineCount', json_type(result.output, '$.value.lineCount'), result.output ->> '$.value.lineCount'
            WHERE json_type(result.output, '$.value') = 'object'
          UNION ALL SELECT 'startLine', json_type(result.output, '$.value.startLine'), result.output ->> '$.value.startLine'
            WHERE json_type(result.output, '$.value') = 'object'
          UNION ALL SELECT 'totalLines', json_type(result.output, '$.value.totalLines'), result.output ->> '$.value.totalLines'
            WHERE json_type(result.output, '$.value') = 'object'
          UNION ALL SELECT 'characterCount', json_type(result.output, '$.value.characterCount'), result.output ->> '$.value.characterCount'
            WHERE json_type(result.output, '$.value') = 'object'
          UNION ALL SELECT 'offset', json_type(result.output, '$.value.offset'), result.output ->> '$.value.offset'
            WHERE json_type(result.output, '$.value') = 'object'
          UNION ALL SELECT 'totalCharacters', json_type(result.output, '$.value.totalCharacters'), result.output ->> '$.value.totalCharacters'
            WHERE json_type(result.output, '$.value') = 'object'
          UNION ALL SELECT 'replacements', json_type(result.output, '$.value.replacements'), result.output ->> '$.value.replacements'
            WHERE json_type(result.output, '$.value') = 'object'
          UNION ALL SELECT 'size', json_type(result.output, '$.value.size'), result.output ->> '$.value.size'
            WHERE json_type(result.output, '$.value') = 'object'
        )
        WHERE (key = 'isError' AND type IN ('true', 'false'))
          OR (key IN ('status', 'state', 'error', 'filename', 'code', 'name') AND type = 'text')
          OR (key IN ('exitCode', 'lineCount', 'startLine', 'totalLines', 'characterCount', 'offset',
            'totalCharacters', 'replacements', 'size') AND type IN ('integer', 'real'))
      ))
    )
  )
  FROM agent_session_tool_output AS result
  WHERE result.message_id = part.message_id
    AND result.tool_call_id = coalesce(part.payload ->> '$.toolCallId', '')
    AND result.part_id = part.id
))
WHERE part.rowid > ? AND type = 'dynamic-tool' AND EXISTS (
  SELECT 1 FROM agent_session_tool_output AS result
  WHERE result.message_id = part.message_id
    AND result.tool_call_id = coalesce(part.payload ->> '$.toolCallId', '')
    AND result.part_id = part.id
)`;

const STRIP_0018_MESSAGES_BATCH_SQL = `
UPDATE agent_session_message
SET data = CASE WHEN json_valid(data) THEN
  CASE WHEN json_type(data) = 'object' THEN json_remove(data, '$.parts') ELSE '{}' END
  ELSE '{}' END
WHERE rowid > ? AND rowid <= ?
  AND (CASE WHEN json_valid(data)
    THEN json_type(data) <> 'object' OR json_type(data, '$.parts') IS NOT NULL
    ELSE 1 END)
  AND EXISTS (SELECT 1 FROM agent_session AS session WHERE session.id = agent_session_message.session_id)`;

const CREATE_0019_INDEX_STATEMENTS = [
  'CREATE INDEX IF NOT EXISTS `agent_session_message_session_pos_idx` ON `agent_session_message` (`session_id`,`pos`)',
  `CREATE INDEX IF NOT EXISTS agent_session_message_reply_idx
    ON agent_session_message (session_id, reply_id) WHERE reply_id IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS agent_session_message_pending_reply_idx
    ON agent_session_message (session_id, reply_id, created_at DESC)
    WHERE role = 'assistant' AND status IN ('pending', 'streaming') AND reply_id IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS agent_session_message_part_approval_requested_idx
    ON agent_session_message_part (session_id, message_id)
    WHERE type = 'dynamic-tool' AND json_valid(payload) = 1
      AND json_extract(payload, '$.state') = 'awaiting-approval'`,
];

const UPDATE_0019_LAST_POS_SQL = `
UPDATE agent_session SET last_pos = coalesce((
  SELECT max(pos) FROM agent_session_message WHERE session_id = agent_session.id
), 0)`;

function build0019TimelineCteSql(placeholders: string): string {
  return `
WITH RECURSIVE rooted(id, session_id, depth, user_id) AS (
  SELECT root.id, root.session_id, 0, CASE WHEN root.role = 'user' THEN root.id END
  FROM agent_session_message AS root
  LEFT JOIN agent_session_message AS parent
    ON parent.id = root.parent_id AND parent.session_id = root.session_id
  WHERE root.session_id IN (${placeholders}) AND parent.id IS NULL
  UNION ALL
  SELECT child.id, child.session_id, rooted.depth + 1,
    CASE WHEN child.role = 'user' THEN child.id ELSE rooted.user_id END
  FROM rooted
  JOIN agent_session_message AS child
    ON child.parent_id = rooted.id AND child.session_id = rooted.session_id
),
unrooted_ancestors(id, session_id, parent_id, path, user_id) AS (
  SELECT message.id, message.session_id, message.parent_id, '/' || hex(message.id) || '/', NULL
  FROM agent_session_message AS message LEFT JOIN rooted ON rooted.id = message.id
  WHERE message.session_id IN (${placeholders}) AND message.role = 'assistant' AND rooted.id IS NULL
  UNION ALL
  SELECT ancestor.id, ancestor.session_id, parent.parent_id, ancestor.path || hex(parent.id) || '/',
    CASE WHEN parent.role = 'user' THEN parent.id END
  FROM unrooted_ancestors AS ancestor
  JOIN agent_session_message AS parent
    ON parent.id = ancestor.parent_id AND parent.session_id = ancestor.session_id
  WHERE ancestor.user_id IS NULL AND instr(ancestor.path, '/' || hex(parent.id) || '/') = 0
),
timeline AS (
  SELECT message.id,
    ROW_NUMBER() OVER (
      PARTITION BY message.session_id ORDER BY coalesce(rooted.depth, 0), message.created_at, message.id
    ) AS pos,
    CASE WHEN message.role = 'assistant' THEN coalesce(rooted.user_id, ancestor.user_id) END AS reply_id
  FROM agent_session_message AS message
  LEFT JOIN rooted ON rooted.id = message.id
  LEFT JOIN unrooted_ancestors AS ancestor ON ancestor.id = message.id AND ancestor.user_id IS NOT NULL
  WHERE message.session_id IN (${placeholders})
)`;
}

function build0019TimelineUpdateSql(placeholders: string): string {
  return `${build0019TimelineCteSql(placeholders)}
UPDATE agent_session_message SET pos = timeline.pos, reply_id = timeline.reply_id
FROM timeline
WHERE agent_session_message.session_id IN (${placeholders})
  AND agent_session_message.id = timeline.id`;
}

function build0019TimelineSelectSql(): string {
  return `${build0019TimelineCteSql('?')}
SELECT id, pos, reply_id FROM timeline ORDER BY pos`;
}

/**
 * Returns true when pending migrations include a heavy data backfill (`0018` or `0019`)
 * that temporarily requires extra free disk space during upgrade or restore.
 */
export function hasHeavyPendingMigrations(bundle: MigrationBundle, appliedCount: number): boolean {
  return bundle.journal.entries
    .slice(Math.max(0, appliedCount))
    .some((entry) => HEAVY_MIGRATION_TAGS.has(entry.tag));
}

/**
 * Applies pending bundled SQLite migrations asynchronously with per-migration
 * commits, resumable chunked backfills for large data migrations (`0018` and
 * `0019`), bounded WAL checkpoints, and cleanup of legacy v0.1.x FTS triggers.
 */
export async function applyDatabaseMigrations(
  db: MigrationSqliteClient,
  bundle: MigrationBundle,
  options: ApplyDatabaseMigrationsOptions = {},
): Promise<void> {
  await db.execAsync(CREATE_DRIZZLE_MIGRATIONS_SQL);
  const applied = await db.getAllAsync<{ created_at: number | string }>(
    'SELECT created_at FROM __drizzle_migrations ORDER BY created_at',
  );
  const lastRaw = applied.at(-1)?.created_at;
  const lastCreatedAt =
    lastRaw !== undefined && Number.isFinite(Number(lastRaw)) ? Number(lastRaw) : undefined;
  const targetEntries =
    options.targetCount === undefined
      ? bundle.journal.entries
      : bundle.journal.entries.slice(0, options.targetCount);
  const pending = targetEntries.filter(
    (entry) => lastCreatedAt === undefined || entry.when > lastCreatedAt,
  );
  if (pending.length === 0) return;

  const has0018 = pending.some((entry) => entry.tag === MIGRATION_0018_TAG);
  const has0019 = pending.some((entry) => entry.tag === MIGRATION_0019_TAG);
  const ranges: Record<string, ProgressRange> = {
    [MIGRATION_0018_TAG]: has0019 ? { start: 0, span: 800 } : { start: 0, span: 980 },
    [MIGRATION_0019_TAG]: has0018 ? { start: 800, span: 180 } : { start: 0, span: 980 },
  };
  let emittedDeterminate = false;
  let lastReportedCompleted = 0;

  options.onProgress?.({ completed: 0, total: 0 });
  const reportFraction = (tag: string, fraction: number) => {
    const range = ranges[tag];
    if (!range || !options.onProgress) return;
    const clamped = Math.min(1, Math.max(0, fraction));
    const next = Math.max(lastReportedCompleted, Math.round(range.start + clamped * range.span));
    lastReportedCompleted = next;
    emittedDeterminate = true;
    options.onProgress({ completed: next, total: PROGRESS_SCALE });
  };

  for (const entry of pending) {
    const sql = resolveMigrationSql(bundle, entry.idx);
    if (entry.tag === MIGRATION_0018_TAG) {
      // react-doctor-disable-next-line async-await-in-loop -- migrations must execute sequentially in journal order
      await applyMigration0018Resumable(db, entry.when, options, (fraction) =>
        reportFraction(MIGRATION_0018_TAG, fraction),
      );
      continue;
    }
    if (entry.tag === MIGRATION_0019_TAG) {
      // react-doctor-disable-next-line async-await-in-loop -- migrations must execute sequentially in journal order
      await applyMigration0019Resumable(db, entry.when, options, (fraction) =>
        reportFraction(MIGRATION_0019_TAG, fraction),
      );
      continue;
    }

    // react-doctor-disable-next-line async-await-in-loop -- migrations must execute sequentially in journal order
    await runSqliteTransaction(db, async () => {
      for (const statement of splitMigrationStatements(sql)) {
        // react-doctor-disable-next-line async-await-in-loop -- statements within one migration file run sequentially
        await db.execAsync(statement);
      }
      await recordAppliedMigration(db, entry.when);
    });
    // react-doctor-disable-next-line async-await-in-loop -- truncate WAL after each committed migration
    await checkpointWal(db);
  }

  if (emittedDeterminate) {
    options.onProgress?.({ completed: PROGRESS_SCALE, total: PROGRESS_SCALE });
  }
}

async function applyMigration0018Resumable(
  db: MigrationSqliteClient,
  when: number,
  options: ApplyDatabaseMigrationsOptions,
  onFraction: (fraction: number) => void,
): Promise<void> {
  // v0.1.0-v0.1.2 databases still carry an AFTER UPDATE OF data trigger that recomputes
  // searchable_text from $.parts. Drop it before stripping $.parts so history is not wiped.
  await clearLegacyFtsTriggerIfPresent(db);

  const saved = await readProgressState<Migration0018Progress>(db, MIGRATION_0018_TAG);
  let lastRowid =
    saved && Number.isInteger(saved.lastRowid) && saved.lastRowid >= 0 ? saved.lastRowid : 0;
  let processed =
    saved && Number.isInteger(saved.processed) && saved.processed >= 0 ? saved.processed : 0;

  const remaining =
    (
      await db.getFirstAsync<{ count: number }>(
        'SELECT count(*) AS count FROM agent_session_message WHERE rowid > ?',
        lastRowid,
      )
    )?.count ?? 0;

  if (lastRowid === 0 && remaining === 0) {
    await runSqliteTransaction(db, async () => {
      for (const statement of CREATE_0018_TABLES_STATEMENTS) {
        // react-doctor-disable-next-line async-await-in-loop -- sequential DDL inside one transaction
        await db.execAsync(statement);
      }
      for (const statement of CREATE_0018_INDEX_STATEMENTS) {
        // react-doctor-disable-next-line async-await-in-loop -- sequential DDL inside one transaction
        await db.execAsync(statement);
      }
      await recordAppliedMigration(db, when);
    });
    await checkpointWal(db);
    return;
  }

  const total = Math.max(
    saved && Number.isInteger(saved.total) && saved.total > 0 ? saved.total : remaining,
    processed + remaining,
  );
  const messageBatchRows = Math.max(1, options.messageBatchRows ?? DEFAULT_MESSAGE_BATCH_ROWS);
  const messageBatchBytes = Math.max(1, options.messageBatchBytes ?? DEFAULT_MESSAGE_BATCH_BYTES);
  const checkpointBytes = Math.max(1, options.checkpointBytes ?? DEFAULT_CHECKPOINT_BYTES);

  await runSqliteTransaction(db, async () => {
    for (const statement of CREATE_0018_TABLES_STATEMENTS) {
      // react-doctor-disable-next-line async-await-in-loop -- sequential DDL inside one transaction
      await db.execAsync(statement);
    }
  });

  onFraction(total > 0 ? processed / total : 0);

  let bytesSinceCheckpoint = 0;
  for (;;) {
    // react-doctor-disable-next-line async-await-in-loop -- chunked rowid pagination must commit sequentially
    const rows = await db.getAllAsync<{ rowid: number; bytes: number }>(
      'SELECT rowid, length(CAST(data AS BLOB)) AS bytes FROM agent_session_message WHERE rowid > ? ORDER BY rowid LIMIT ?',
      lastRowid,
      messageBatchRows,
    );
    if (rows.length === 0) break;

    let batchBytes = 0;
    let batchCount = 0;
    let nextRowid = rows[0]!.rowid;
    for (const row of rows) {
      const rowBytes = Number.isFinite(row.bytes) && row.bytes > 0 ? row.bytes : 0;
      if (batchCount > 0 && batchBytes + rowBytes > messageBatchBytes) break;
      batchBytes += rowBytes;
      batchCount += 1;
      nextRowid = row.rowid;
    }

    const nextProcessed = Math.min(total, processed + batchCount);
    // react-doctor-disable-next-line async-await-in-loop -- each batch commits atomically for crash-resume
    await runSqliteTransaction(db, async () => {
      const partStart =
        (
          await db.getFirstAsync<{ m: number }>(
            'SELECT coalesce(max(rowid), 0) AS m FROM agent_session_message_part',
          )
        )?.m ?? 0;
      await db.runAsync(INSERT_0018_PARTS_BATCH_SQL, lastRowid, nextRowid);
      await db.runAsync(INSERT_0018_TOOL_OUTPUT_BATCH_SQL, partStart);
      await db.runAsync(UPDATE_0018_DEFERRED_PARTS_BATCH_SQL, partStart);
      await db.runAsync(STRIP_0018_MESSAGES_BATCH_SQL, lastRowid, nextRowid);
      await writeProgressState(db, MIGRATION_0018_TAG, {
        lastRowid: nextRowid,
        processed: nextProcessed,
        total,
      });
    });

    lastRowid = nextRowid;
    processed = nextProcessed;
    bytesSinceCheckpoint += batchBytes;
    onFraction(total > 0 ? processed / total : 1);

    if (bytesSinceCheckpoint >= checkpointBytes) {
      // react-doctor-disable-next-line async-await-in-loop -- keep WAL size bounded between heavy write batches
      await checkpointWal(db);
      bytesSinceCheckpoint = 0;
    }
  }

  await checkpointWal(db);

  for (const statement of CREATE_0018_INDEX_STATEMENTS) {
    // react-doctor-disable-next-line async-await-in-loop -- create and checkpoint each index separately to bound WAL size
    await runSqliteTransaction(db, async () => {
      await db.execAsync(statement);
    });
    // react-doctor-disable-next-line async-await-in-loop -- truncate WAL after each index creation
    await checkpointWal(db);
  }

  await runSqliteTransaction(db, async () => {
    await clearProgressState(db, MIGRATION_0018_TAG);
    await recordAppliedMigration(db, when);
  });
  await checkpointWal(db);
}

async function applyMigration0019Resumable(
  db: MigrationSqliteClient,
  when: number,
  options: ApplyDatabaseMigrationsOptions,
  onFraction: (fraction: number) => void,
): Promise<void> {
  await ensure0019Columns(db);

  const saved = await readProgressState<Migration0019Progress>(db, MIGRATION_0019_TAG);
  let lastSessionRowid =
    saved && Number.isInteger(saved.lastSessionRowid) && saved.lastSessionRowid >= 0
      ? saved.lastSessionRowid
      : 0;
  let processed =
    saved && Number.isInteger(saved.processed) && saved.processed >= 0 ? saved.processed : 0;

  const remainingSessions =
    (
      await db.getFirstAsync<{ count: number }>(
        'SELECT count(*) AS count FROM agent_session WHERE rowid > ?',
        lastSessionRowid,
      )
    )?.count ?? 0;

  const total = Math.max(
    saved && Number.isInteger(saved.total) && saved.total > 0 ? saved.total : remainingSessions,
    processed + remainingSessions,
  );
  const sessionBatchSize = Math.min(
    MAX_SESSION_BATCH_SIZE,
    Math.max(1, options.sessionBatchSize ?? DEFAULT_SESSION_BATCH_SIZE),
  );
  const sessionBatchMessages = Math.max(
    1,
    options.sessionBatchMessages ?? DEFAULT_SESSION_BATCH_MESSAGES,
  );
  const messageBatchRows = Math.max(1, options.messageBatchRows ?? DEFAULT_MESSAGE_BATCH_ROWS);

  if (total > 0) {
    onFraction(processed / total);
  }

  let batchesSinceCheckpoint = 0;
  for (;;) {
    // react-doctor-disable-next-line async-await-in-loop -- session batches run sequentially for resumable progress
    const rows = await db.getAllAsync<{ rowid: number; id: string; msgCount: number }>(
      `SELECT s.rowid AS rowid, s.id AS id, count(m.session_id) AS msgCount
       FROM agent_session AS s
       LEFT JOIN agent_session_message AS m ON m.session_id = s.id
       WHERE s.rowid > ?
       GROUP BY s.rowid
       ORDER BY s.rowid
       LIMIT ?`,
      lastSessionRowid,
      sessionBatchSize,
    );
    if (rows.length === 0) break;

    const sessionIds: string[] = [];
    let batchMsgs = 0;
    let nextSessionRowid = rows[0]!.rowid;
    for (const row of rows) {
      const msgCount = Number.isFinite(row.msgCount) && row.msgCount > 0 ? row.msgCount : 0;
      if (sessionIds.length > 0 && batchMsgs + msgCount > sessionBatchMessages) break;
      sessionIds.push(row.id);
      batchMsgs += msgCount;
      nextSessionRowid = row.rowid;
    }

    const nextProcessed = Math.min(total, processed + sessionIds.length);
    const writeProgress = () =>
      writeProgressState(db, MIGRATION_0019_TAG, {
        lastSessionRowid: nextSessionRowid,
        processed: nextProcessed,
        total,
      });

    if (sessionIds.length === 1 && batchMsgs > sessionBatchMessages) {
      // react-doctor-disable-next-line async-await-in-loop -- giant single-session timeline updates commit chunk-by-chunk
      await update0019LargeSessionChunked(db, sessionIds[0]!, messageBatchRows, writeProgress);
      // react-doctor-disable-next-line async-await-in-loop -- ensure WAL is truncated after a giant session
      await checkpointWal(db);
      batchesSinceCheckpoint = 0;
    } else {
      // react-doctor-disable-next-line async-await-in-loop -- each session batch commits atomically for crash-resume
      await runSqliteTransaction(db, async () => {
        if (batchMsgs > 0) {
          await update0019TimelineBatch(db, sessionIds);
        }
        await writeProgress();
      });
      batchesSinceCheckpoint += 1;
    }

    lastSessionRowid = nextSessionRowid;
    processed = nextProcessed;
    onFraction(total > 0 ? processed / total : 1);

    if (
      batchesSinceCheckpoint >= 4 ||
      (sessionIds.length > 1 && batchMsgs >= sessionBatchMessages)
    ) {
      // react-doctor-disable-next-line async-await-in-loop -- bound WAL size across large session batches
      await checkpointWal(db);
      batchesSinceCheckpoint = 0;
    }
  }

  // Fallback for legacy databases created with foreign_keys = OFF that may have messages
  // referencing a missing session row.
  const orphanSessions = await db.getAllAsync<{ id: string; msgCount: number }>(
    `SELECT session_id AS id, count(*) AS msgCount
     FROM agent_session_message
     WHERE session_id NOT IN (SELECT id FROM agent_session)
     GROUP BY session_id`,
  );
  const smallOrphanIds: string[] = [];
  let smallOrphanMsgs = 0;
  const flushSmallOrphans = async () => {
    if (smallOrphanIds.length === 0) return;
    const ids = smallOrphanIds.splice(0);
    smallOrphanMsgs = 0;
    await runSqliteTransaction(db, async () => {
      await update0019TimelineBatch(db, ids);
    });
    await checkpointWal(db);
  };
  for (const orphan of orphanSessions) {
    const count = Number.isFinite(orphan.msgCount) && orphan.msgCount > 0 ? orphan.msgCount : 0;
    if (count > sessionBatchMessages) {
      // react-doctor-disable-next-line async-await-in-loop -- orphan batches run sequentially to bound WAL
      await flushSmallOrphans();
      // react-doctor-disable-next-line async-await-in-loop -- giant orphan sessions commit chunk-by-chunk
      await update0019LargeSessionChunked(db, orphan.id, messageBatchRows);
      // react-doctor-disable-next-line async-await-in-loop -- truncate WAL after giant orphan session
      await checkpointWal(db);
      continue;
    }
    if (
      smallOrphanIds.length >= sessionBatchSize ||
      (smallOrphanIds.length > 0 && smallOrphanMsgs + count > sessionBatchMessages)
    ) {
      // react-doctor-disable-next-line async-await-in-loop -- orphan batches run sequentially to bound WAL
      await flushSmallOrphans();
    }
    smallOrphanIds.push(orphan.id);
    smallOrphanMsgs += count;
  }
  await flushSmallOrphans();

  for (const statement of CREATE_0019_INDEX_STATEMENTS) {
    // react-doctor-disable-next-line async-await-in-loop -- create and checkpoint each index separately to bound WAL size
    await runSqliteTransaction(db, async () => {
      await db.execAsync(statement);
    });
    // react-doctor-disable-next-line async-await-in-loop -- truncate WAL after each index creation
    await checkpointWal(db);
  }

  await runSqliteTransaction(db, async () => {
    await db.execAsync(UPDATE_0019_LAST_POS_SQL);
    await clearProgressState(db, MIGRATION_0019_TAG);
    await recordAppliedMigration(db, when);
  });
  await checkpointWal(db);
}

async function ensure0019Columns(db: MigrationSqliteClient): Promise<void> {
  const messageColumns = new Set(
    (await db.getAllAsync<{ name: string }>('PRAGMA table_info(agent_session_message)')).map(
      (column) => column.name,
    ),
  );
  const sessionColumns = new Set(
    (await db.getAllAsync<{ name: string }>('PRAGMA table_info(agent_session)')).map(
      (column) => column.name,
    ),
  );
  const missingDdl: string[] = [];
  if (!messageColumns.has('pos')) {
    missingDdl.push('ALTER TABLE `agent_session_message` ADD `pos` integer DEFAULT 0 NOT NULL');
  }
  if (!messageColumns.has('reply_id')) {
    missingDdl.push('ALTER TABLE `agent_session_message` ADD `reply_id` text');
  }
  if (!sessionColumns.has('last_pos')) {
    missingDdl.push('ALTER TABLE `agent_session` ADD `last_pos` integer DEFAULT 0 NOT NULL');
  }
  if (missingDdl.length === 0) return;

  await runSqliteTransaction(db, async () => {
    for (const statement of missingDdl) {
      // react-doctor-disable-next-line async-await-in-loop -- sequential ALTER TABLE statements inside one transaction
      await db.execAsync(statement);
    }
  });
}

async function update0019TimelineBatch(
  db: MigrationSqliteClient,
  sessionIds: readonly string[],
): Promise<void> {
  if (sessionIds.length === 0) return;
  const placeholders = sessionIds.map(() => '?').join(', ');
  const sql = build0019TimelineUpdateSql(placeholders);
  const params: SQLiteBindValue[] = [...sessionIds, ...sessionIds, ...sessionIds, ...sessionIds];
  await db.runAsync(sql, ...params);
}

async function update0019LargeSessionChunked(
  db: MigrationSqliteClient,
  sessionId: string,
  chunkSize: number,
  onFinalChunk?: () => Promise<void>,
): Promise<void> {
  const rows = await db.getAllAsync<{ id: string; pos: number; reply_id: string | null }>(
    build0019TimelineSelectSql(),
    sessionId,
    sessionId,
    sessionId,
  );
  if (rows.length === 0) {
    if (onFinalChunk) {
      await runSqliteTransaction(db, onFinalChunk);
    }
    return;
  }

  const size = Math.max(1, chunkSize);
  let chunksSinceCheckpoint = 0;
  for (let offset = 0; offset < rows.length; offset += size) {
    const chunk = rows.slice(offset, offset + size);
    const isFinal = offset + size >= rows.length;
    // react-doctor-disable-next-line async-await-in-loop -- commit each chunk atomically so oversized sessions fit in bounded WAL
    await runSqliteTransaction(db, async () => {
      for (const row of chunk) {
        // react-doctor-disable-next-line async-await-in-loop -- apply deterministic (pos, reply_id) updates sequentially inside transaction
        await db.runAsync(
          'UPDATE agent_session_message SET pos = ?, reply_id = ? WHERE id = ? AND (pos != ? OR reply_id IS NOT ?)',
          row.pos,
          row.reply_id,
          row.id,
          row.pos,
          row.reply_id,
        );
      }
      if (isFinal && onFinalChunk) {
        await onFinalChunk();
      }
    });
    chunksSinceCheckpoint += 1;
    if (chunksSinceCheckpoint >= 4 && !isFinal) {
      // react-doctor-disable-next-line async-await-in-loop -- truncate WAL every few chunks
      await checkpointWal(db);
      chunksSinceCheckpoint = 0;
    }
  }
}

async function clearLegacyFtsTriggerIfPresent(db: MigrationSqliteClient): Promise<void> {
  const trigger = await db.getFirstAsync<{ sql: string | null }>(
    "SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = 'agent_session_message_au'",
  );
  if (!trigger?.sql || !/AFTER\s+UPDATE\s+OF\s+data\b/i.test(trigger.sql)) {
    return;
  }
  await runSqliteTransaction(db, async () => {
    await db.execAsync('DROP TRIGGER IF EXISTS agent_session_message_au');
    await db.runAsync('DELETE FROM app_state WHERE key = ?', CUSTOM_SQL_JOURNAL_KEY);
  });
}

function resolveMigrationSql(bundle: MigrationBundle, index: number): string {
  const key = `m${String(index).padStart(4, '0')}`;
  const sql = bundle.migrations[key];
  if (!sql) {
    throw new Error(`Missing migration SQL for ${key}`);
  }
  return sql;
}

function splitMigrationStatements(sql: string): string[] {
  return sql
    .split('--> statement-breakpoint')
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0);
}

async function recordAppliedMigration(db: MigrationSqliteClient, when: number): Promise<void> {
  await db.runAsync('INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)', '', when);
}

async function checkpointWal(db: MigrationSqliteClient): Promise<void> {
  try {
    await db.execAsync('PRAGMA wal_checkpoint(TRUNCATE)');
  } catch {
    // Non-WAL or mock databases do not require WAL checkpoints.
  }
}

async function readProgressState<T>(db: MigrationSqliteClient, tag: string): Promise<T | null> {
  try {
    const row = await db.getFirstAsync<{ value: string }>(
      'SELECT value FROM app_state WHERE key = ?',
      `${PROGRESS_KEY_PREFIX}${tag}`,
    );
    if (!row) return null;
    return JSON.parse(row.value) as T;
  } catch {
    return null;
  }
}

async function writeProgressState(
  db: MigrationSqliteClient,
  tag: string,
  value: Record<string, number>,
): Promise<void> {
  const now = Date.now();
  await db.runAsync(
    `INSERT INTO app_state (key, value, description, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    `${PROGRESS_KEY_PREFIX}${tag}`,
    JSON.stringify(value),
    `Resumable migration cursor for ${tag}`,
    now,
    now,
  );
}

async function clearProgressState(db: MigrationSqliteClient, tag: string): Promise<void> {
  await db.runAsync('DELETE FROM app_state WHERE key = ?', `${PROGRESS_KEY_PREFIX}${tag}`);
}
