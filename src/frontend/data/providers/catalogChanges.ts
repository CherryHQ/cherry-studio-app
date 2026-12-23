import type { QueryClient } from '@tanstack/react-query';

import { queryKeys } from '../queryKeys';

const pending = new WeakMap<QueryClient, Set<Promise<void>>>();

// The change bus fires synchronously after commit. Only frontend commands wait
// for the corresponding cache work. A database writer never waits on a reader.
export async function afterCatalogWrite<T>(client: QueryClient, write: Promise<T>): Promise<T> {
  const result = await write;
  const active = pending.get(client);
  if (active?.size) await Promise.all(active);
  return result;
}

const REFERENCE = /^\/(?:agents|agent-sessions)\/[^/]+$/;

export function refreshCatalogChanges(client: QueryClient, changes: readonly string[]) {
  const paths = new Set(changes);
  const [catalog, kind] = queryKeys.providers.catalog();
  const references = changes.some((path) => REFERENCE.test(path));
  const work = [
    client.invalidateQueries({
      predicate: ({ queryKey: [path, sub] }) =>
        (paths.has('/providers') && path === catalog && sub === kind) ||
        (typeof path === 'string' && paths.has(path) && !REFERENCE.test(path)),
    }),
  ];
  // An inactive detail can be opened immediately after a removal. Only the
  // records touched by the foreign key change need to be read before returning.
  if (references)
    work.push(
      client.invalidateQueries({
        predicate: ({ queryKey: [path] }) =>
          typeof path === 'string' && paths.has(path) && REFERENCE.test(path),
        refetchType: 'all',
      }),
    );

  const active = pending.get(client) ?? new Set<Promise<void>>();
  pending.set(client, active);
  const task = Promise.all(work).then(() => undefined);
  active.add(task);
  const clear = () => active.delete(task);
  void task.then(clear, clear);
}
