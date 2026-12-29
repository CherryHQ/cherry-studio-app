import { sql } from 'drizzle-orm';

import type { DbService } from '@/backend/data/db/DbService';
import { readSqliteRows } from '@/backend/data/db/readSqliteRows';
import { DEFAULT_PREFERENCE_SCOPE } from '@/backend/data/db/schemas';

import { hasNonBlankPartText, validMessagePartPayload } from '../utils/agentSessionMessageParts';

type Reader = Pick<DbService, 'withRead'>;

const completedAt = sql`json_extract(CASE WHEN json_valid(message.stats) THEN message.stats END,
                                     '$.runtimeTiming.completedAt')`;

/** Only read committed local facts. Never return message content, keys or conversation IDs. */
export const analyticsHistory = {
  async baseline(db: Reader) {
    const [row] = await db.withRead((sqlite) =>
      readSqliteRows<{ revision: string; consentAt: number; lastUsageId: string | null }>(
        sqlite,
        sql`
        SELECT (SELECT id FROM ai_usage_record ORDER BY rowid DESC LIMIT 1) AS lastUsageId,
          COALESCE(max(CASE WHEN key != 'app.user.id' THEN updated_at END), 0) AS consentAt,
          COALESCE(group_concat(key || '=' || updated_at), '') AS revision
          FROM (
            SELECT key, updated_at FROM preference WHERE scope = ${DEFAULT_PREFERENCE_SCOPE}
              AND key IN ('app.user.id','app.privacy.data_collection.enabled','app.privacy.policy_version')
            ORDER BY key
          )
      `,
      ),
    );
    if (!row) throw new Error('Missing analytics baseline');
    return row;
  },

  // On upgrade, one existing reply is enough to suppress activation. Only an eligible
  // installation needs to look for the earliest completion after a missed notification.
  async replyTime(db: Reader, since: number, historical = false): Promise<number | undefined> {
    const [row] = await db.withRead((sqlite) =>
      readSqliteRows<{ at: number }>(
        sqlite,
        sql`
        SELECT ${completedAt} AS at FROM agent_session_message AS message
        JOIN agent_session AS session ON session.id = message.session_id
        WHERE session.owner_session_id IS NULL
          AND message.role = 'assistant' AND message.status = 'success'
          AND typeof(${completedAt}) = 'integer'
          AND ${historical ? sql`${completedAt} < ${since}` : sql`${completedAt} >= ${since}`}
          AND EXISTS (
            SELECT 1 FROM agent_session_message_part AS part
            WHERE part.message_id = message.id AND part.session_id = message.session_id
              AND part.type = 'text' AND json_type(${validMessagePartPayload}, '$.text') = 'text'
              AND ${hasNonBlankPartText}
          )
        ${historical ? sql`` : sql`ORDER BY at`}
        LIMIT 1
      `,
      ),
    );
    return row?.at;
  },

  // Completion timestamps can arrive out of order when the runtime retries a receipt.
  // Persist the immutable record ID and resolve its insertion position in this database.
  usageAfter(db: Reader, cursor: string | null, since: number, limit: number) {
    return db.withRead((sqlite) =>
      readSqliteRows<{
        id: string;
        occurredAt: number;
        provider: string | null;
        model: string | null;
        input_tokens: number;
        output_tokens: number;
        source: 'agent' | 'chat';
      }>(
        sqlite,
        sql`
        SELECT id, created_at AS occurredAt, provider_id AS provider, model_id AS model,
               COALESCE(input_tokens, 0) AS input_tokens, COALESCE(output_tokens, 0) AS output_tokens,
               CASE WHEN source_type = 'agent' THEN 'agent' ELSE 'chat' END AS source
        FROM ai_usage_record
        WHERE rowid > ${cursor === null ? sql`0` : sql`(SELECT rowid FROM ai_usage_record WHERE id = ${cursor})`}
          AND record_kind = 'invocation' AND created_at > ${since}
        ORDER BY rowid LIMIT ${limit}
      `,
      ),
    );
  },
};
