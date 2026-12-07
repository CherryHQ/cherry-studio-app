import { createMMKV } from 'react-native-mmkv';
import { z } from 'zod';

export type AlipayPendingPurchaseScope = Readonly<{ apiOrigin: string; accountId: string }>;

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

function scopeKey({ apiOrigin, accountId }: AlipayPendingPurchaseScope): string {
  return JSON.stringify([apiOrigin, accountId]);
}

export function readPendingAlipayPurchase(
  scope: AlipayPendingPurchaseScope,
): AlipayPendingPurchaseRecord | undefined {
  const key = scopeKey(scope);
  const storage = getStore();
  const value = storage ? storage.getString(key) : memory.get(key);
  if (!value) return undefined;
  try {
    const result = PendingRecordSchema.safeParse(JSON.parse(value));
    return result.success ? result.data : undefined;
  } catch {
    return undefined;
  }
}

export function writePendingAlipayPurchase(
  scope: AlipayPendingPurchaseScope,
  { purchaseId, planId, flowId, updatedAt }: AlipayPendingPurchaseRecord,
): void {
  const key = scopeKey(scope);
  const value = JSON.stringify({ purchaseId, planId, flowId, updatedAt });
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

export function resetAlipayPendingPurchaseStoreForTests(): void {
  store?.clearAll();
  store = undefined;
  memory.clear();
}
