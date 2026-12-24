# Data DB Schemas

Mobile Drizzle schemas migrated from the desktop `src/main/data/db/schemas` directory.

## Scope

- Keep table names, column names, indexes, constraints, and schema comments aligned with desktop
  unless mobile has a documented runtime compatibility reason to diverge.
- `_columnHelpers.ts` mirrors desktop `_columnHelpers.ts` but keeps Expo-compatible UUID generation
  for drizzle-kit and React Native runtime loading.
- Agent, Agent tool binding, Agent Session, Skill, MCP, file, job, painting, provider/model, preference,
  AI usage, desktop connections, plugin authorization, and [MiniApp](./miniApp.ts) tables are
  active on mobile. [Migration 0028](../../../../../migrations/sqlite-drizzle/0028_mini_apps.sql)
  created the MiniApp tables. Knowledge, translate, and Agent workspace remain outside this subset.
- Skill tables match desktop except that `agent_global_skill` omits `namespace` and appends the
  mobile `manifest`, `profile`, and `invocation` columns; see
  [Agent Skills](../../../../../docs/references/agent/agent-skills.md#persistence-and-lifecycle).
- Mobile adds `agent_session_message_created_id_idx` to support bounded global history scans for
  short search terms that cannot use the trigram index. It changes no persisted message fields.
- Mobile adds `agent_session_forked_from_created_id_idx` to paginate an expanded conversation's
  direct children in stable creation order. It changes no persisted session fields.
- Migration `0018` moves ordered payloads from `agent_session_message.data.parts` to
  `agent_session_message_part`. Each row has a global ID and a unique slot `(message_id, seq)`.
  The payload preserves the logical part ID. `agent_session_tool_output` stores eligible results
  over 32 KiB by message, tool call, and storage part ID.
- Migration `0019` adds `agent_session.last_pos` for position allocation, stable
  `agent_session_message.pos`, and `agent_session_message.reply_id` for the answered user message.
  Its mobile-aligned partial indexes are `agent_session_message_reply_idx` for linked replies,
  `agent_session_message_pending_reply_idx` for unsettled linked assistants, and
  `agent_session_message_part_approval_requested_idx` for tool parts awaiting approval.
  See [Agent Persistence](../../../../../docs/references/agent/agent-persistence.md#tables).
- Migration `0026` uses Desktop's `agent_session.owner_session_id` relationship for private
  conversations. The Session records the original tool call ID. Deleting its parent Session
  cascades to the private conversation and its messages.
  See [Agent Persistence](../../../../../docs/references/agent/agent-persistence.md#agent_session).
- Native SSH connection configuration uses a dedicated MMKV store, outside the SQLite schema.
  See [SSH connections](../../../../../docs/references/ssh.md).

## Migration Flow

Released databases upgrade from the initial schema baseline through journaled migrations. See
[Database Migrations](../../../../../migrations/README.md) for the upgrade rules.

After changing a schema file, run `pnpm db:generate` and add the generated SQL import to
`src/backend/data/db/migrations.ts` so Expo can bundle the migration.

Custom SQL that Drizzle cannot generate, such as Agent Session message FTS5 and triggers, is
executed idempotently through `src/backend/data/db/customSql.ts`.

Mobile uses a trigram index with `detail=none` to store one posting per message and trigram.
Content search uses `LIKE` against visible text for longer terms. Direct FTS5 `MATCH` expressions
must use individual trigrams because the index omits positions.

When the custom SQL version changes, startup checks the installed table definition. It replaces
a positional index in one transaction using `searchable_text` and the stable `fts_rowid` values.
A failed rebuild rolls back to the old index and leaves the upgrade pending for the next launch.
SQLite can reuse freed pages for future writes. Startup skips a full database rewrite, so the
existing database file may keep its previous size.
