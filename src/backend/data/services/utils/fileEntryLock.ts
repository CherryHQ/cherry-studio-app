const mutationTails = new Map<string, Promise<void>>();

export async function withFileEntryMutationLock<T>(
  id: string,
  operation: () => Promise<T>,
): Promise<T> {
  const previous = mutationTails.get(id);
  const { promise, resolve } = Promise.withResolvers<void>();
  mutationTails.set(id, promise);
  try {
    if (previous) await previous;
    return await operation();
  } finally {
    if (mutationTails.get(id) === promise) mutationTails.delete(id);
    resolve();
  }
}
