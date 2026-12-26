import type { ModelService } from '@/backend/data/services/model';
import { installLogWriter, type LogRecord } from '@/shared/core/logger/LoggerService';
import { DataApiError, ErrorCode } from '@/shared/data/api/errors';
import type { ApiImplementation, HttpMethod } from '@/shared/data/api/types';

import { DataApiService } from '../api';
import { createModelHandlers } from '../api/handlers/models';
import { createLazyDataApiRoutes, type DataApiDependencies } from '../api/registry';
import { publishDataApiChanges } from '../dataApiChanges';

function createService(handlers: Record<string, object>) {
  const prefixes = [...new Set(Object.keys(handlers).map((path) => path.split('/')[1]!))];
  return new DataApiService({
    lazyGroups: [{ prefixes, load: () => handlers as Partial<ApiImplementation> }],
  });
}

describe('DataApiService', () => {
  it('cancels reads before dispatch and propagates cancellation into an active handler', async () => {
    const controller = new AbortController();
    const get = jest.fn(async ({ signal }) => {
      expect(signal).toBe(controller.signal);
      controller.abort();
      return { items: [] };
    });
    const service = createService({ '/agent-sessions': { GET: get } });
    await expect(
      service.get('/agent-sessions', { signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    await expect(
      service.get('/agent-sessions', { signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('receives published changes until its subscriber unsubscribes', () => {
    const service = createService({});
    const listener = jest.fn();
    const unsubscribe = service.subscribeChanges(listener);
    try {
      publishDataApiChanges([]);
      expect(listener).not.toHaveBeenCalled();

      publishDataApiChanges(['/ai-usage-records/stats']);
      expect(listener).toHaveBeenCalledWith(['/ai-usage-records/stats']);
      unsubscribe();
      publishDataApiChanges(['/ai-usage-records/stats']);
      expect(listener).toHaveBeenCalledTimes(1);
    } finally {
      unsubscribe();
    }
  });

  it('loads only matching groups and indexes all prefixes from each group once', async () => {
    const models = jest.fn(() => ({
      '/models': { GET: async () => 'models' },
      '/providers/:providerId/models:resolve': { GET: async () => 'provider models' },
    }));
    const providers = jest.fn(() => ({ '/providers': { GET: async () => 'providers' } }));
    const unrelated = jest.fn(() => ({}));
    const service = new DataApiService({
      lazyGroups: [
        { prefixes: ['models', 'providers'], load: models as never },
        { prefixes: ['providers'], load: providers as never },
        { prefixes: ['jobs'], load: unrelated },
      ],
    });

    expect(models).not.toHaveBeenCalled();
    await expect(service.get('/models', { query: {} })).resolves.toBe('models');
    expect(providers).not.toHaveBeenCalled();
    await expect(service.get('/providers')).resolves.toBe('providers');
    await expect(
      service.get('/providers/acme/models:resolve', { query: { ids: ['model'] } }),
    ).resolves.toBe('provider models');
    expect(models).toHaveBeenCalledTimes(1);
    expect(providers).toHaveBeenCalledTimes(1);
    expect(unrelated).not.toHaveBeenCalled();
  });

  it('preserves specificity between a static path and a wildcard under the same prefix', async () => {
    const service = createService({
      '/models/:uniqueModelId*': { GET: jest.fn(async () => 'greedy') },
      '/models/fixed/third': { GET: jest.fn(async () => 'fixed') },
    });
    await expect(service.get('/models/fixed/third')).resolves.toBe('fixed');
    await expect(service.get('/models/other/third')).resolves.toBe('greedy');
  });

  it.each(['/', '/:section/detail'])(
    'rejects a route without a static prefix (%s)',
    async (path) => {
      const service = new DataApiService({
        lazyGroups: [{ prefixes: ['models'], load: () => ({ [path]: { GET: jest.fn() } }) }],
      });
      await expect(service.get('/models', { query: {} })).rejects.toThrow(
        'requires a static first segment',
      );
    },
  );

  it('prefers a static route over a path parameter', async () => {
    const ids = jest.fn(async () => ['painting-1']);
    const detail = jest.fn(async () => ({ id: 'painting-1' }));
    const service = createService({
      '/paintings/:id': { GET: detail },
      '/paintings/ids': { GET: ids },
    });

    await expect(service.get('/paintings/ids')).resolves.toEqual(['painting-1']);
    expect(ids).toHaveBeenCalledWith({ params: {}, query: undefined });
    expect(detail).not.toHaveBeenCalled();
  });

  it('decodes path parameters before dispatch', async () => {
    const get = jest.fn(async ({ params }) => ({ id: params.id }));
    const service = createService({
      '/models/:id': { GET: get },
    });

    await expect(service.get('/models/provider%3A%3Amodel')).resolves.toEqual({
      id: 'provider::model',
    });
  });

  it('captures a greedy tail parameter across slash-delimited model ids', async () => {
    const get = jest.fn(async ({ params }) => params.uniqueModelId);
    const service = createService({
      '/models/:uniqueModelId*': { GET: get },
    });

    await expect(service.get('/models/huggingface::org/model/name')).resolves.toBe(
      'huggingface::org/model/name',
    );
    expect(get).toHaveBeenCalledWith({
      params: { uniqueModelId: 'huggingface::org/model/name' },
      query: undefined,
    });
  });

  it('stops a middle greedy parameter before its static route suffix', async () => {
    const get = jest.fn(async ({ params }) => params);
    const service = createService({
      '/providers/:providerId/models/:modelId*/image-generation-support': { GET: get },
    });

    await expect(
      service.get('/providers/silicon/models/Kwai-Kolors/Kolors/image-generation-support'),
    ).resolves.toEqual({ modelId: 'Kwai-Kolors/Kolors', providerId: 'silicon' });
  });

  it('keeps model updates ending in /order distinct from single and batch reorders', async () => {
    const models = { update: jest.fn(), reorder: jest.fn(), reorderBatch: jest.fn() };
    const handlers = createModelHandlers(models as unknown as ModelService, {
      filter: async (items) => [...items],
      forPainting: async (items) => [...items],
    });
    const service = createService(handlers);

    await service.patch('/models/cherryin::team/order', { body: { name: 'Renamed' } });
    expect(models.update).toHaveBeenCalledWith('cherryin', 'team/order', { name: 'Renamed' });
    await service.patch('/model-orders/cherryin::team/order', { body: { position: 'first' } });
    expect(models.reorder).toHaveBeenCalledWith('cherryin::team/order', { position: 'first' });
    const moves = [{ id: 'cherryin::a', anchor: { position: 'last' as const } }];
    await service.patch('/models/order:batch', { body: { moves } });
    expect(models.reorderBatch).toHaveBeenCalledWith(moves);
  });

  it('distinguishes an unsupported method from an unknown route', async () => {
    const service = createService({
      '/agents': { GET: jest.fn(async () => ({ items: [] })) },
    });

    // @ts-expect-error Exercise the runtime boundary with an unsupported method.
    await expect(service.delete('/agents')).rejects.toMatchObject({
      code: ErrorCode.METHOD_NOT_ALLOWED,
    });
    for (const path of ['/', '/unknown-route']) {
      // @ts-expect-error Exercise the runtime boundary with an unregistered route.
      await expect(service.get(path)).rejects.toMatchObject({
        code: ErrorCode.NOT_FOUND,
      });
    }
  });
});

test('each real lazy route group declares the exact prefixes for its reachable routes', async () => {
  // Factories close over dependencies. Use route-specific results to test dispatch without I/O.
  const routes = createLazyDataApiRoutes({} as DataApiDependencies);
  const requests = new Map<string, { template: string; method: HttpMethod }>();
  for (const group of routes.lazyGroups) {
    const handlers = group.load();
    const prefixes = new Set<string>();
    for (const [template, methods] of Object.entries(handlers)) {
      prefixes.add(template.split('/')[1]!);
      for (const method of Object.keys(methods) as HttpMethod[]) {
        const key = `${method} ${template}`;
        expect(requests.has(key)).toBe(false);
        requests.set(key, { template, method });
        jest
          .spyOn(methods as Record<HttpMethod, () => Promise<unknown>>, method)
          .mockResolvedValue(key);
      }
    }
    expect(new Set(group.prefixes)).toEqual(prefixes);
    expect(group.prefixes).toHaveLength(prefixes.size);
    for (const prefix of group.prefixes) expect(prefix).toMatch(/^[^/:][^/]*$/);
    jest.spyOn(group, 'load').mockReturnValue(handlers);
  }

  const service = new DataApiService(routes) as unknown as Record<
    Lowercase<HttpMethod>,
    (path: string, options: { body: undefined }) => Promise<unknown>
  >;
  for (const [key, { template, method }] of requests) {
    const path = template.replace(/(^|\/):\w+\*?/g, '$1route-test');
    const request = method.toLowerCase() as Lowercase<HttpMethod>;
    await expect(service[request](path, { body: undefined })).resolves.toBe(key);
  }
});

test('logs internal and unexpected handler errors with static route template only', async () => {
  const logs: LogRecord[] = [];
  const dispose = installLogWriter((record: LogRecord) => {
    logs.push(record);
  });
  try {
    const service = createService({
      '/agents/:id': {
        GET: jest.fn(async () => {
          throw new DataApiError(ErrorCode.INTERNAL_SERVER_ERROR, 'Database exploded', undefined, {
            cause: Object.assign(new Error('SQLITE_CORRUPT'), { code: 'SQLITE_CORRUPT' }),
          });
        }),
        DELETE: jest.fn(async () => {
          throw new DataApiError(ErrorCode.NOT_FOUND, 'Not found');
        }),
      },
    });
    await expect(service.get('/agents/private-agent-secret')).rejects.toMatchObject({
      code: ErrorCode.INTERNAL_SERVER_ERROR,
    });
    await expect(service.delete('/agents/private-agent-secret')).rejects.toMatchObject({
      code: ErrorCode.NOT_FOUND,
    });
    expect(logs).toEqual([
      expect.objectContaining({
        level: 'error',
        module: 'DataApi',
        message: 'Data API internal error',
        data: [
          expect.objectContaining({
            operation: 'data_api.internal',
            phase: 'GET',
            capabilityId: 'agents/:id',
            code: 'INTERNAL_SERVER_ERROR',
          }),
        ],
      }),
    ]);
    expect(JSON.stringify(logs)).not.toContain('private-agent-secret');
  } finally {
    dispose();
  }
});
