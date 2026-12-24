import fs from 'node:fs';
import path from 'node:path';

import { QueryClient } from '@tanstack/react-query';

import { queryKeys } from '@/frontend/data';
import type { Provider } from '@/shared/data/types/provider';

import { refreshCatalogChanges, afterCatalogWrite } from '../catalogChanges';

test('refreshes both the bare model path and parameterized model lists once', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  const keys = [['/models'], ['/models', { enabled: true, providerId: 'a' }]];
  for (const key of keys) client.setQueryData(key, []);
  const unrelated = ['/models/other'];
  client.setQueryData(unrelated, {});
  const agent = queryKeys.agents.detail('a');
  client.setQueryData(agent, {});
  refreshCatalogChanges(client, ['/models', '/models/selected']);
  await afterCatalogWrite(client, Promise.resolve());
  for (const key of keys) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  expect(client.getQueryState(unrelated)?.isInvalidated).toBe(false);
  expect(client.getQueryState(agent)?.isInvalidated).toBe(false);
});

describe('catalog removal', () => {
  test('refetches inactive Agent and Session details before returning without refetching messages', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
    const agentKey = queryKeys.agents.detail('agent-a');
    const sessionKey = queryKeys.agentSessions.detail('session-a');
    const messagesKey = queryKeys.agentSessions.messages('session-a');
    let persistedModel: string | null = 'provider::model-b';
    let messageReads = 0;
    await Promise.all(
      [agentKey, sessionKey].map((queryKey) =>
        queryClient.fetchQuery({
          queryFn: async () => ({ model: persistedModel }),
          queryKey,
        }),
      ),
    );
    await queryClient.fetchQuery({
      queryFn: async () => {
        messageReads += 1;
        return { items: [] };
      },
      queryKey: messagesKey,
    });
    persistedModel = null;

    const unrelated = queryKeys.agentSessions.detail('untouched');
    queryClient.setQueryData(unrelated, { model: 'keep' });
    refreshCatalogChanges(queryClient, [
      '/models',
      '/agents',
      '/agent-sessions',
      agentKey[0],
      sessionKey[0],
    ]);
    await afterCatalogWrite(queryClient, Promise.resolve());
    expect(queryClient.getQueryState(unrelated)?.isInvalidated).toBe(false);

    expect(queryClient.getQueryData(agentKey)).toEqual({ model: null });
    expect(queryClient.getQueryData(sessionKey)).toEqual({ model: null });
    expect(messageReads).toBe(1);
  });
});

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
  const result = afterCatalogWrite(client, enable());

  for (const key of affected) expect(client.getQueryState(key)?.isInvalidated).toBe(false);
  refreshCatalogChanges(client, ['/providers', '/providers/page', '/providers/local', '/models']);
  committed.resolve(saved);
  await expect(result).resolves.toBe(saved);
  for (const key of affected) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  for (const key of unaffected) expect(client.getQueryState(key)?.isInvalidated).toBe(false);
});

test('desktop imports refresh only committed rows and discard inactive key snapshots', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  const changed = [
    '/desktop-connections',
    '/desktop-connections/one',
    '/providers',
    '/providers/page',
    '/providers/a',
    '/providers/a/auth',
    '/models',
    '/models/a::one',
  ];
  const untouched = [
    '/desktop-connections/two',
    '/providers/b',
    '/models/a::other',
    '/providers/b/api-keys',
  ];
  const keys = '/providers/a/api-keys';
  for (const path of [...changed, ...untouched, keys]) client.setQueryData([path], true);
  refreshCatalogChanges(client, [...changed, keys]);
  await afterCatalogWrite(client, Promise.resolve());
  for (const path of changed) expect(client.getQueryState([path])?.isInvalidated).toBe(true);
  for (const path of untouched) expect(client.getQueryState([path])?.isInvalidated).toBe(false);
  expect(client.getQueryData([keys])).toBeUndefined();
  client.clear();
});

test('provider settings use typed actions for catalog writes', () => {
  const root = path.resolve(__dirname, '../../../features/settings/provider');
  const offenders = fs.readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((file) => {
    if (!/\.tsx?$/.test(file) || file.includes('__tests__')) return false;
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    return /useMutation\(\s*['"]\w+['"],\s*['"]\/(?:providers|models)/.test(source);
  });
  expect(offenders).toEqual([]);
});
