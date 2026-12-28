export function trackStorageWrite<T>(
  writes: Set<Promise<unknown>>,
  pending: Promise<T>,
): Promise<T> {
  writes.add(pending);
  return pending.finally(() => writes.delete(pending));
}
