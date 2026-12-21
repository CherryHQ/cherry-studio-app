import { QueryClient } from '@tanstack/react-query';

import type { Provider } from '@/shared/data/types/provider';

import { queryKeys } from '../../queryKeys';
import { enableProvider } from '../enableProvider';

test('only a committed enable refreshes provider projections and every model list', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  const saved = { id: 'local', isEnabled: true } as Provider;
  const committed = Promise.withResolvers<Provider>();
  const affected = [
    queryKeys.providers.detail('local'),
    ['/providers', { enabled: true }],
    ['/providers/page', { limit: 20 }],
    queryKeys.providers.catalog(),
    ['/models'],
    ['/models', { providerId: 'local' }],
  ];
  const unaffected = [
    queryKeys.providers.detail('other'),
    queryKeys.providers.account('local'),
    queryKeys.models.detail('local::chat'),
    queryKeys.agents.detail('agent'),
  ];
  for (const key of [...affected, ...unaffected]) client.setQueryData(key, []);
  const enable = jest.fn(() => committed.promise);
  const result = enableProvider({ enable }, client, 'local');
  expect(enable).toHaveBeenCalledWith('local');
  for (const key of affected) expect(client.getQueryState(key)?.isInvalidated).toBe(false);
  committed.resolve(saved);
  await expect(result).resolves.toBe(saved);
  for (const key of affected) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  for (const key of unaffected) expect(client.getQueryState(key)?.isInvalidated).toBe(false);
});
