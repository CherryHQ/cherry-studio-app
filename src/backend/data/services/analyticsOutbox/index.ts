import { loggerService } from '@logger';
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import type { Database } from '@/backend/data/db/DbService';
import {
  ANALYTICS_STATE_PREFIX,
  appStateTable,
  createOrderedUuid,
  type InsertAiUsageRecordRow,
} from '@/backend/data/db/schemas';
import { agentSessionMessageService } from '@/backend/data/services/agentSessionMessage';
import { LATEST_PRIVACY_POLICY_VERSION } from '@/shared/utils/privacyConsent';

const logger = loggerService.withContext('AnalyticsOutbox');
const SESSION = `${ANALYTICS_STATE_PREFIX}session`;
const USAGE = `${ANALYTICS_STATE_PREFIX}usage.`;
const usageRows = sql`${appStateTable.key} GLOB ${USAGE + '*'}`;
const MAX_PENDING = 1000;
export const EVENT_MAX_AGE_MS = 35 * 24 * 60 * 60 * 1000;
const EVENT_MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;

// The consent ID is local only. It survives process restarts, but never a new opt-in.
const Session = z.object({
  clientId: z.string(),
  consentId: z.string(),
  policyVersion: z.string(),
  activation: z.union([z.enum(['unverified', 'eligible', 'closed']), z.int().positive()]),
});
type Session = z.infer<typeof Session>;

async function readSession(db: Database) {
  const [row] = await db
    .select({ value: appStateTable.value })
    .from(appStateTable)
    .where(eq(appStateTable.key, SESSION));
  if (row?.value === 'closed') return 'closed' as const;
  return Session.safeParse(row?.value).data;
}

async function saveSession(tx: Database, value: Session | 'closed') {
  await tx
    .insert(appStateTable)
    .values({ key: SESSION, value })
    .onConflictDoUpdate({ target: appStateTable.key, set: { value } });
}

export async function revokeAnalyticsTx(tx: Database): Promise<void> {
  const current = await readSession(tx);
  await tx.delete(appStateTable).where(usageRows);
  if (current === 'closed') return;
  if (current && (current.activation === 'closed' || typeof current.activation === 'number'))
    await saveSession(tx, 'closed');
  else await tx.delete(appStateTable).where(eq(appStateTable.key, SESSION));
}

async function checkHistory(tx: Database): Promise<Session['activation']> {
  try {
    return (await agentSessionMessageService.hasCompletedTextReply(tx)) ? 'closed' : 'eligible';
  } catch (error) {
    // Retry before a candidate reply replaces its streaming row. Usage remains independent.
    logger.warn('Could not check prior successful replies', error as Error);
    return 'unverified';
  }
}

export async function openAnalyticsTx(tx: Database, clientId: string): Promise<string> {
  const current = await readSession(tx);
  if (
    current &&
    current !== 'closed' &&
    current.clientId === clientId &&
    current.policyVersion === LATEST_PRIVACY_POLICY_VERSION
  )
    return current.consentId;
  await tx.delete(appStateTable).where(usageRows);
  const closed =
    current === 'closed' ||
    current?.activation === 'closed' ||
    typeof current?.activation === 'number';
  const consentId = createOrderedUuid();
  await saveSession(tx, {
    consentId,
    clientId,
    policyVersion: LATEST_PRIVACY_POLICY_VERSION,
    activation: closed ? 'closed' : await checkHistory(tx),
  });
  return consentId;
}

async function activeSession(db: Database, consentId?: string) {
  const session = await readSession(db);
  if (
    !session ||
    session === 'closed' ||
    session.policyVersion !== LATEST_PRIVACY_POLICY_VERSION ||
    (consentId !== undefined && session.consentId !== consentId)
  )
    return;
  return session;
}

export async function enqueueActivationTx(tx: Database, occurredAt: number) {
  const session = await activeSession(tx);
  if (!session) return;
  const activation =
    session.activation === 'unverified' ? await checkHistory(tx) : session.activation;
  if (activation === 'eligible') await saveSession(tx, { ...session, activation: occurredAt });
  else if (activation !== session.activation) await saveSession(tx, { ...session, activation });
}

export async function pendingActivation(db: Database, consentId: string) {
  const session = await activeSession(db, consentId);
  return typeof session?.activation === 'number' ? session.activation : undefined;
}

export async function closeActivationTx(tx: Database, consentId: string, occurredAt: number) {
  const session = await activeSession(tx, consentId);
  if (session?.activation === occurredAt)
    await saveSession(tx, { ...session, activation: 'closed' });
}

// Match /api/events' character limits before persisting an unsendable entry.
function eventText(maxLength: number) {
  return z
    .string()
    .refine(
      (value) =>
        value.trim() !== '' && !value.includes('\0') && Array.from(value).length <= maxLength,
    );
}

const UsageSchema = z.object({
  occurredAt: z.int().positive(),
  data: z.object({
    provider: eventText(50),
    model: eventText(100),
    input_tokens: z.int32().nonnegative(),
    output_tokens: z.int32().nonnegative(),
    source: z.enum(['agent', 'chat']).default('chat'),
  }),
});
type PendingUsage = z.output<typeof UsageSchema>;

/** Only newly inserted invocation rows can create events. A replay after commit is a no-op. */
export async function enqueueUsageTx(
  tx: Database,
  rows: readonly InsertAiUsageRecordRow[],
  consentId?: string | null,
): Promise<void> {
  if (!rows.length || consentId === null || !(await activeSession(tx, consentId))) return;
  const [{ count } = { count: 0 }] = await tx
    .select({ count: sql<number>`count(*)` })
    .from(appStateTable)
    .where(usageRows);
  let size = count;
  for (const row of rows) {
    const parsed = UsageSchema.safeParse({
      occurredAt: row.createdAt,
      data: {
        provider: row.providerId,
        model: row.modelId,
        input_tokens: row.inputTokens ?? 0,
        output_tokens: row.outputTokens ?? 0,
        source: row.sourceType === 'agent' ? 'agent' : 'chat',
      },
    });
    if (!parsed.success || !isSendable(parsed.data)) continue;
    if (size >= MAX_PENDING) {
      logger.warn('Analytics usage queue full, dropping newest events');
      break;
    }
    await tx
      .insert(appStateTable)
      .values({ key: USAGE + row.requestId, value: parsed.data })
      .onConflictDoNothing();
    size++;
  }
}

function isSendable({ data, occurredAt }: PendingUsage) {
  const age = Date.now() - occurredAt;
  return (
    age <= EVENT_MAX_AGE_MS &&
    age >= -EVENT_MAX_FUTURE_SKEW_MS &&
    (data.input_tokens > 0 || data.output_tokens > 0) &&
    data.provider.trim().toLowerCase() !== 'local-embedding'
  );
}

export async function nextUsage(db: Database, consentId: string) {
  if (!(await activeSession(db, consentId))) return;
  const [row] = await db
    .select({ key: appStateTable.key, value: appStateTable.value })
    .from(appStateTable)
    .where(usageRows)
    .orderBy(sql`rowid`)
    .limit(1);
  if (!row) return;
  const item = UsageSchema.safeParse(row.value).data;
  return { key: row.key, item: item && isSendable(item) ? item : undefined };
}

export async function retireUsageTx(tx: Database, consentId: string, key: string) {
  if (key.startsWith(USAGE) && (await activeSession(tx, consentId))) {
    await tx.delete(appStateTable).where(eq(appStateTable.key, key));
  }
}
