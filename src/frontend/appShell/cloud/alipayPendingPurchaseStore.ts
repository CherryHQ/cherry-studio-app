import { createMMKV } from 'react-native-mmkv';
import { z } from 'zod';

export type AlipayPendingPurchaseScope = Readonly<{
  apiOrigin: string;
  accountId: string;
  planId?: string;
}>;

const PendingRecordSchema = z.object({
  purchaseId: z.string().min(1),
  planId: z.string().optional(),
  flowId: z.string().optional(),
  updatedAt: z.number(),
});
export type AlipayPendingPurchaseRecord = Readonly<z.infer<typeof PendingRecordSchema>>;

const memory = new Map<string, string>();
let store: ReturnType<typeof createMMKV> | null | undefined;

function getStore() {
  if (store === undefined) {
    try {
      store = createMMKV({ id: 'cherry-cloud-alipay-pending' });
    } catch {
      store = null;
    }
  }
  return store;
}

function scopeKey({ apiOrigin, accountId, planId }: AlipayPendingPurchaseScope): string {
  return JSON.stringify(
    typeof planId === 'string' && planId.length > 0
      ? [apiOrigin, accountId, planId]
      : [apiOrigin, accountId],
  );
}

function parseRecord(raw: string | undefined): AlipayPendingPurchaseRecord | undefined {
  if (!raw) return undefined;
  try {
    const result = PendingRecordSchema.safeParse(JSON.parse(raw));
    return result.success ? result.data : undefined;
  } catch {
    return undefined;
  }
}

function matchesPlanKey(key: string, scope: AlipayPendingPurchaseScope): boolean {
  try {
    const parts: unknown = JSON.parse(key);
    if (!Array.isArray(parts) || parts.length !== 3) return false;
    const [origin, account, plan] = parts;
    return (
      origin === scope.apiOrigin &&
      account === scope.accountId &&
      typeof plan === 'string' &&
      plan.length > 0
    );
  } catch {
    return false;
  }
}

export function readPendingAlipayPurchase(
  scope: AlipayPendingPurchaseScope,
): AlipayPendingPurchaseRecord | undefined {
  const storage = getStore();
  const read = (key: string) => parseRecord(storage ? storage.getString(key) : memory.get(key));
  const exact = read(scopeKey(scope));
  if ((typeof scope.planId === 'string' && scope.planId.length > 0) || exact) return exact;

  const keys = storage ? (storage.getAllKeys?.() ?? []) : memory.keys();
  let latest: AlipayPendingPurchaseRecord | undefined;
  for (const key of keys) {
    if (!matchesPlanKey(key, scope)) continue;
    const record = read(key);
    if (record && (!latest || record.updatedAt > latest.updatedAt)) latest = record;
  }
  return latest;
}

export function writePendingAlipayPurchase(
  scope: AlipayPendingPurchaseScope,
  { purchaseId, planId, flowId, updatedAt }: AlipayPendingPurchaseRecord,
): void {
  const effectivePlanId = scope.planId || planId || undefined;
  const key = scopeKey({ ...scope, planId: effectivePlanId });
  const value = JSON.stringify({ purchaseId, planId: effectivePlanId, flowId, updatedAt });
  const storage = getStore();
  if (storage) storage.set(key, value);
  else memory.set(key, value);
}

export function clearPendingAlipayPurchase(scope: AlipayPendingPurchaseScope): void {
  const key = scopeKey(scope);
  const storage = getStore();
  if (storage) storage.remove(key);
  else memory.delete(key);
}

export function clearMatchingPendingAlipayPurchase(
  scope: AlipayPendingPurchaseScope,
  purchaseId: string,
): void {
  const key = scopeKey(scope);
  const storage = getStore();
  const record = parseRecord(storage ? storage.getString(key) : memory.get(key));
  if (record?.purchaseId === purchaseId) clearPendingAlipayPurchase(scope);
}

export function resetAlipayPendingPurchaseStoreForTests(): void {
  store?.clearAll();
  store = undefined;
  memory.clear();
}
