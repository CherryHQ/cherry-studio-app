import { ReadableStream, type ReadableStreamDefaultController } from 'node:stream/web';
import { TextDecoder, TextEncoder } from 'node:util';

import { installLogWriter, type LogRecord } from '@logger';
import { AppState, type AppStateStatus } from 'react-native';

import { storageMutationGate } from '@/backend/core/storage/StorageMutationGate';
import type { DbService } from '@/backend/data/db/DbService';
import type { PreferenceService } from '@/backend/data/preference';
import { projectDiagnosticLog } from '@/backend/services/diagnostics/diagnosticMetadata';
import { HttpError, type HttpRequest } from '@/backend/services/http';
import type {
  CloudBillingMethods,
  CloudDistributionChannel,
  CloudModel,
  CloudState,
} from '@/shared/contracts/cloud';

import { classifyAutoFallbackError } from '../../../utils/autoModelError';
import { CloudGatewayRequestError, decodeCloudControlPlaneError } from '../cloudGatewayError';
import { CloudRuntime } from '../CloudRuntime';
import type { CloudIdentity } from '../CloudSession';
import { cloudSnapshot } from './_cloudFixtures';

const mockPublicRequest = jest.fn();
const mockGet = jest.fn();
const mockPostEmpty = jest.fn();
const mockPostJson = jest.fn();
const mockReenter = jest.fn();
const mockGetRelayGrant = jest.fn();
const mockRevoke = jest.fn();
const mockInference = jest.fn();
const mockHeaders = jest.fn();
const mockIdempotencyKey = jest.fn();
const mockClientSignatureHeaders = jest.fn();
const appStateListeners = new Set<(status: AppStateStatus) => void>();
const mockAdoptDefaultModel = jest.fn(
  async (
    _dependencies: unknown,
    _modelId: string,
    assertCurrent: () => void,
    _freeIds?: ReadonlySet<string>,
  ) => {
    assertCurrent();
    return true;
  },
);
const mockProject = jest.fn(
  async (
    _tx: unknown,
    _origin: string | null,
    _models: readonly CloudModel[],
    assertCurrent: () => void,
  ) => {
    assertCurrent();
    return [];
  },
);
const mockClearAutoModelChoices = jest.fn(
  async (_tx: unknown, _identityKey: string, assertCurrent?: () => void) => {
    assertCurrent?.();
    return 0;
  },
);
jest.mock('@/backend/services/http', () => ({
  ...jest.requireActual('@/backend/services/http'),
  createHttpClient: () => ({ request: mockPublicRequest }),
}));
jest.mock('../adoptCloudDefaultModel', () => ({
  adoptCloudDefaultModel: (...args: Parameters<typeof mockAdoptDefaultModel>) =>
    mockAdoptDefaultModel(...args),
}));
jest.mock('../clearAutoModelChoices', () => ({
  clearAutoModelChoicesForIdentity: (...args: Parameters<typeof mockClearAutoModelChoices>) =>
    mockClearAutoModelChoices(...args),
}));
jest.mock('../cloudDevice', () => ({
  createCloudIdempotencyKey: () => mockIdempotencyKey(),
  loadCloudDevice: async () => ({}),
}));
jest.mock('../cloudClientSignature', () => ({
  cloudClientSignatureHeaders: (...args: unknown[]) => mockClientSignatureHeaders(...args),
}));
jest.mock('../projectCloudModels', () => ({
  projectCloudModels: (...args: Parameters<typeof mockProject>) => mockProject(...args),
}));
jest.mock('../CloudSession', () => ({
  CloudSession: class {
    readonly origin: string;
    private readonly identity: CloudIdentity;
    constructor(origin: string, identity: CloudIdentity) {
      this.origin = origin;
      this.identity = identity;
    }
    get(path: string, options?: unknown) {
      return mockGet(this.identity.profileId, path, this.origin, ...(options ? [options] : []));
    }
    postEmpty(path: string, options?: unknown) {
      return mockPostEmpty(
        this.identity.profileId,
        path,
        this.origin,
        ...(options ? [options] : []),
      );
    }
    postJson(path: string, body: unknown, options: unknown) {
      return mockPostJson(path, body, options);
    }
    reenter() {
      return mockReenter();
    }
    getRelayGrant(audience: string, rejectedGrant?: string) {
      return mockGetRelayGrant(this.origin, audience, rejectedGrant);
    }
    recoverRequest(status: number, code: string) {
      return status === 409 && code === 'REQUEST_REPLAYED';
    }
    async headers(...args: unknown[]) {
      return mockHeaders(...args);
    }
    revoke() {
      mockRevoke(this.origin);
      return Promise.resolve();
    }
  },
}));
jest.mock('expo/fetch', () => ({ fetch: (...args: unknown[]) => mockInference(...args) }));
jest.mock('@/backend/utils/defaultAppHeaders', () => ({ defaultAppHeaders: () => ({}) }));
jest.mock('@/backend/data/dataApiChanges', () => ({ publishDataApiChanges: jest.fn() }));

const billingPath = '/api/v1/account/billing/methods';
const checkoutPath = '/api/v1/account/billing/web-checkout';
const billingMethods: CloudBillingMethods = {
  region: 'cn',
  client_platform: 'android',
  distribution_channel: 'production-apk',
  channel_status: 'recognized',
  new_purchase_available: true,
  payment_methods: [{ provider: 'alipay', method: 'alipay_web', available_for_session: true }],
};

function reply(account: string, path: string) {
  const state = cloudSnapshot(account);
  if (path === '/api/v1/account') return state.account;
  if (path === '/api/v1/account/plans') return state.plans;
  if (path === billingPath) return billingMethods;
  if (path === '/v1/models?limit=1000&catalog=full') return { data: state.models };
  if (path === '/v1/auto-model/policy') {
    return {
      schema_version: 1,
      enabled: false,
      refresh_interval_seconds: 300,
      router_mode: 'policy',
    };
  }
  throw new Error(`Unexpected Cloud endpoint: ${path}`);
}

function changeAppState(status: AppStateStatus): void {
  AppState.currentState = status;
  for (const listener of appStateListeners) listener(status);
}

const service = {
  apiOrigin: 'https://cloud.example',
};
const replacementService = {
  apiOrigin: 'https://replacement.example',
};

function inferenceResponse() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const cancel = jest.fn();
  const source = new ReadableStream<Uint8Array>(
    {
      start(value) {
        controller = value;
      },
      cancel,
    },
    { highWaterMark: 0 },
  );
  // Expo supplies a native body even though RN's global Response cannot construct one.
  const response = new Response(null, { headers: { 'content-type': 'text/event-stream' } });
  Object.defineProperty(response, 'body', { configurable: true, value: source });
  return {
    response,
    source,
    cancel,
    push: (text: string) => controller.enqueue(new TextEncoder().encode(text)),
    close: () => controller.close(),
  };
}

const originalStreamingGlobals = {
  ReadableStream: globalThis.ReadableStream,
  TextDecoder: globalThis.TextDecoder,
  TextEncoder: globalThis.TextEncoder,
};
beforeAll(() => {
  Object.assign(globalThis, { ReadableStream, TextDecoder, TextEncoder });
});
afterAll(() => {
  Object.assign(globalThis, originalStreamingGlobals);
});

async function setup(
  configuration: Pick<CloudIdentity, 'apiOrigin' | 'justSignedIn' | 'region'> | null = service,
  start = true,
  distributionChannel: CloudDistributionChannel | null = null,
) {
  let identity: CloudIdentity | null =
    configuration === null ? null : { key: 'a', profileId: 'account-a', ...configuration };
  let changed: () => void = () => {};
  const source = {
    getIdentity: () => identity,
    isRestoring: jest.fn(() => false),
    getGuestCatalogOrigin: async () => service.apiOrigin,
    getTokens: async () => ({ accessToken: '', idToken: '' }),
    subscribe: (listener: () => void) => {
      changed = listener;
      return () => {};
    },
  };
  const db = {
    withWriteTx: (write: (tx: unknown) => Promise<unknown>) => write({}),
  } as unknown as DbService;
  const preference = { readCached: () => null } as unknown as PreferenceService;
  const runtime = new CloudRuntime(db, preference);
  runtime.configure(source, '0.5.1', { distributionChannel });
  await runtime._doInit();
  if (start) await runtime._doAllReady();
  return {
    runtime,
    source,
    change(next: CloudIdentity | null) {
      identity = next;
      changed();
    },
  };
}

beforeEach(() => {
  jest.useFakeTimers();
  AppState.currentState = 'active';
  appStateListeners.clear();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    appStateListeners.add(listener);
    return {
      remove: () => {
        appStateListeners.delete(listener);
      },
    };
  });
  mockGet
    .mockReset()
    .mockImplementation(async (account: string, path: string) => reply(account, path));
  mockPublicRequest.mockReset();
  mockAdoptDefaultModel.mockClear();
  mockProject.mockClear();
  mockPostEmpty.mockReset();
  mockPostJson.mockReset();
  mockReenter.mockReset().mockResolvedValue(undefined);
  mockGetRelayGrant.mockReset();
  mockRevoke.mockClear();
  mockInference.mockReset();
  mockHeaders
    .mockReset()
    .mockImplementation(async (_method, _path, _body, key) => ({ 'Idempotency-Key': key }));
  mockIdempotencyKey.mockReset().mockReturnValue('AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8');
  mockClientSignatureHeaders.mockReset().mockResolvedValue({});
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test('binds notification requests to the signed account and excludes the cursor from the log path', async () => {
  const { runtime, change } = await setup({ ...service, region: 'CN' });
  try {
    mockGet.mockImplementation(async (account: string, path: string) =>
      path.startsWith('/api/v1/notifications') ? {} : reply(account, path),
    );
    const account = runtime.getNotificationAccount()!;
    await account.list('abc+/=');
    expect(mockGet).toHaveBeenCalledWith(
      'account-a',
      '/api/v1/notifications?after=abc%2B%2F%3D',
      service.apiOrigin,
      { logPath: '/api/v1/notifications' },
    );
    change(null);
    expect(runtime.getNotificationAccount()).toBeNull();
    expect(account.signal.aborted).toBe(true);
    await expect(account.list()).rejects.toThrow();
  } finally {
    await runtime._doStop();
  }
});

test.each([false, 'true', undefined, null])(
  'expires an enabled account closure gate when the anonymous config returns %j',
  async (flag) => {
    const { runtime } = await setup({ ...service, region: 'CN' });
    try {
      const target = runtime.getState().accountClosure!.target;
      mockPublicRequest.mockResolvedValueOnce({ data: { account_closure: true } });
      await expect(runtime.refreshAccountClosure(target)).resolves.toBe(true);
      expect(runtime.getState().accountClosure).toEqual({ target, enabled: true });
      expect(mockPublicRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          method: 'GET',
          path: '/api/v1/web-account/config',
          credentials: 'omit',
          redirect: 'error',
          headers: { 'cache-control': 'no-cache, no-store' },
        }),
      );
      mockPublicRequest.mockResolvedValueOnce({ data: { account_closure: flag } });
      await expect(runtime.refreshAccountClosure(target)).resolves.toBe(false);
      expect(runtime.getState().accountClosure).toEqual({ target, enabled: false });
    } finally {
      await runtime._doStop();
    }
  },
);

test('fails closed on a config request failure, including a malformed JSON response', async () => {
  const { runtime } = await setup({ ...service, region: 'CN' });
  try {
    const target = runtime.getState().accountClosure!.target;
    for (const failure of [new Error('Network failure'), new SyntaxError('Malformed JSON')]) {
      mockPublicRequest.mockResolvedValueOnce({ data: { account_closure: true } });
      await expect(runtime.refreshAccountClosure(target)).resolves.toBe(true);
      mockPublicRequest.mockRejectedValueOnce(failure);
      await expect(runtime.refreshAccountClosure(target)).resolves.toBe(false);
      expect(runtime.getState().accountClosure?.enabled).toBe(false);
    }
  } finally {
    await runtime._doStop();
  }
});

test.each([
  ['global', { ...service, region: 'GLOBAL' }],
  ['unresolved', service],
  ['signed-out', null],
  ['insecure', { region: 'CN', apiOrigin: 'http://cloud.example' }],
  ['path-bearing', { region: 'CN', apiOrigin: 'https://cloud.example/v1' }],
] as const)('does not request config for a %s account', async (_name, configuration) => {
  const { runtime } = await setup(configuration);
  try {
    expect(runtime.getState().accountClosure).toBeUndefined();
    await expect(runtime.refreshAccountClosure(service)).resolves.toBe(false);
    expect(mockPublicRequest).not.toHaveBeenCalledWith(
      expect.objectContaining({ path: '/api/v1/web-account/config' }),
    );
  } finally {
    await runtime._doStop();
  }
});

test('discards a stale config response when the Cloud account changes at the same origin', async () => {
  const { runtime, change } = await setup({ ...service, region: 'CN' });
  try {
    const original = runtime.getState().accountClosure!.target;
    const oldConfig = Promise.withResolvers<{ data: { account_closure: boolean } }>();
    mockPublicRequest.mockReturnValueOnce(oldConfig.promise);
    const pending = runtime.refreshAccountClosure(original);

    change({ key: 'b', profileId: 'account-b', ...service, region: 'CN' });
    const replacement = runtime.getState().accountClosure!.target;
    expect(replacement).not.toBe(original);
    oldConfig.resolve({ data: { account_closure: true } });
    await expect(pending).resolves.toBe(false);
    await expect(runtime.refreshAccountClosure(original)).resolves.toBe(false);
    expect(runtime.getState().accountClosure).toEqual({ target: replacement, enabled: false });

    change({ key: 'c', profileId: 'account-c', ...replacementService, region: 'GLOBAL' });
    expect(runtime.getState().apiOrigin).toBe(replacementService.apiOrigin);
    expect(runtime.getState().accountClosure).toBeUndefined();
  } finally {
    await runtime._doStop();
  }
});

test('issues an official Relay grant while the signed-in model directory is unavailable', async () => {
  const apiOrigin = 'https://cloud.cherryai.com';
  const audience = 'https://cherry-studio-relay.cherryai.com';
  mockGet.mockImplementation(async (account: string, path: string) => {
    if (path.startsWith('/v1/models')) throw new Error('Catalog unavailable');
    return reply(account, path);
  });
  mockGetRelayGrant.mockResolvedValue({
    value: 'relay.signature',
    signal: new AbortController().signal,
  });

  const { runtime } = await setup({ apiOrigin });
  try {
    await expect(runtime.refresh()).rejects.toThrow('Catalog unavailable');
    await expect(runtime.getRelayGrant(audience)).resolves.toMatchObject({
      value: 'relay.signature',
    });
    expect(mockGetRelayGrant).toHaveBeenCalledWith(apiOrigin, audience, undefined);
    await expect(
      runtime.getRelayGrant('https://cherry-studio-relay.cherryai.com.cn'),
    ).rejects.toMatchObject({ reason: 'relay-region-mismatch' });
  } finally {
    await runtime._doStop();
  }
});

test('bounds a pending header wait even when the native fetch ignores abort', async () => {
  let reject!: (error: Error) => void;
  mockInference.mockImplementation(
    () =>
      new Promise<Response>((_resolve, fail) => {
        reject = fail;
      }),
  );
  const { runtime } = await setup();
  try {
    await runtime.refresh();
    const pending = runtime.createModelFetch('cloud-model', 'agent')(
      'https://cloud.example/v1/messages',
      { method: 'POST', body: JSON.stringify({ model: 'cloud-model' }) },
    );
    let settled = false;
    const failure = pending.catch((error: unknown) => {
      settled = true;
      return error;
    });
    await jest.advanceTimersByTimeAsync(59_999);
    expect(settled).toBe(false);
    expect(mockInference.mock.lastCall![1].signal.aborted).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    expect(settled).toBe(true);
    expect(await failure).toMatchObject({
      name: 'TimeoutError',
      code: 'cloud_response_headers_timeout',
      retryable: true,
      timeoutMs: 60_000,
    });
    expect(mockInference.mock.lastCall![1].signal.aborted).toBe(true);
    expect(jest.getTimerCount()).toBe(0);
    reject(new Error('Late transport rejection'));
    await jest.advanceTimersByTimeAsync(0);
  } finally {
    await runtime._doStop();
  }
});

test.each(['before send', 'while waiting'])(
  'honors caller cancellation %s without waiting for the header deadline',
  async (when) => {
    mockInference.mockImplementation(() => new Promise<Response>(() => {}));
    const { runtime } = await setup();
    try {
      await runtime.refresh();
      const controller = new AbortController();
      const reason = new Error('Caller cancelled');
      if (when === 'before send') controller.abort(reason);
      const pending = runtime.createModelFetch('cloud-model', 'agent')(
        'https://cloud.example/v1/messages',
        {
          method: 'POST',
          body: JSON.stringify({ model: 'cloud-model' }),
          signal: controller.signal,
        },
      );
      const failure = expect(pending).rejects.toBe(reason);
      await jest.advanceTimersByTimeAsync(0);
      if (when === 'while waiting') {
        expect(mockInference).toHaveBeenCalledTimes(1);
        controller.abort(reason);
      } else expect(mockInference).not.toHaveBeenCalled();
      await failure;
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      await runtime._doStop();
    }
  },
);

test('clears the header deadline after a transport failure', async () => {
  const failure = new Error('Connection failed');
  mockInference.mockRejectedValue(failure);
  const { runtime } = await setup();
  try {
    await runtime.refresh();
    await expect(
      runtime.createModelFetch('cloud-model', 'agent')('https://cloud.example/v1/messages', {
        method: 'POST',
        body: JSON.stringify({ model: 'cloud-model' }),
      }),
    ).rejects.toBe(failure);
    expect(jest.getTimerCount()).toBe(0);
  } finally {
    await runtime._doStop();
  }
});

test('does not apply the header deadline to a long reasoning or streaming response', async () => {
  const upstream = inferenceResponse();
  mockInference.mockResolvedValue(upstream.response);
  const { runtime } = await setup();
  try {
    await runtime.refresh();
    const response = await runtime.createModelFetch('cloud-model', 'agent')(
      'https://cloud.example/v1/messages',
      { method: 'POST', body: JSON.stringify({ model: 'cloud-model', stream: true }) },
    );
    expect(jest.getTimerCount()).toBe(0);
    const reader = response.body!.getReader();
    for (const chunk of ['reasoning', 'answer']) {
      await jest.advanceTimersByTimeAsync(120_000);
      expect(mockInference.mock.lastCall![1].signal.aborted).toBe(false);
      upstream.push(chunk);
      expect(new TextDecoder().decode((await reader.read()).value)).toBe(chunk);
    }
    upstream.close();
    expect((await reader.read()).done).toBe(true);
    reader.releaseLock();
  } finally {
    await runtime._doStop();
  }
});

test('keeps Cloud cancellation linked after streaming headers arrive', async () => {
  const upstream = inferenceResponse();
  mockInference.mockResolvedValue(upstream.response);
  const { runtime, change } = await setup();
  try {
    await runtime.refresh();
    const response = await runtime.createModelFetch('cloud-model', 'agent')(
      'https://cloud.example/v1/messages',
      {
        method: 'POST',
        body: JSON.stringify({ model: 'cloud-model', stream: true }),
      },
    );
    expect(response).toBe(upstream.response);
    expect(upstream.source.locked).toBe(false);
    change(null);
    expect(mockInference.mock.lastCall![1].signal.aborted).toBe(true);
    await expect(response.body!.getReader().read()).rejects.toBeDefined();
  } finally {
    await runtime._doStop();
  }
});

test('cancels an unread stream and releases the old account lifetime', async () => {
  const upstream = inferenceResponse();
  mockInference.mockResolvedValue(upstream.response);
  const { runtime, change } = await setup();
  try {
    await runtime.refresh();
    const response = await runtime.createModelFetch('cloud-model', 'agent')(
      'https://cloud.example/v1/messages',
      {
        method: 'POST',
        body: JSON.stringify({ model: 'cloud-model', stream: true }),
      },
    );
    await response.body!.cancel('stop');
    expect(upstream.cancel).toHaveBeenCalledWith('stop');
    expect(upstream.source.locked).toBe(false);
    change(null);
    expect(mockInference.mock.lastCall![1].signal.aborted).toBe(false);
  } finally {
    await runtime._doStop();
  }
});

test('consumes non-streaming responses before releasing their account lifetime', async () => {
  const upstream = inferenceResponse();
  const payload = { choices: [{ message: { role: 'assistant', content: '你好' } }] };
  upstream.response.headers.set('content-type', 'application/json');
  upstream.push(JSON.stringify(payload));
  upstream.close();
  mockInference.mockResolvedValue(upstream.response);
  const { runtime, change } = await setup();
  try {
    await runtime.refresh();
    const response = await runtime.createModelFetch('cloud-model', 'general')(
      'https://cloud.example/v1/messages',
      {
        method: 'POST',
        body: JSON.stringify({ model: 'cloud-model', stream: false }),
      },
    );
    expect(response).toBe(upstream.response);
    const reader = response.body!.getReader();
    const chunk = await reader.read();
    expect(JSON.parse(new TextDecoder().decode(chunk.value))).toEqual(payload);
    expect((await reader.read()).done).toBe(true);
    reader.releaseLock();
    expect(upstream.source.locked).toBe(false);
    change(null);
    expect(mockInference.mock.lastCall![1].signal.aborted).toBe(false);
  } finally {
    await runtime._doStop();
  }
});

test.each([
  ['anthropic-messages', '/v1/messages', '', 'agent'],
  ['anthropic-messages', '/v1/messages', '', 'general'],
  ['anthropic-messages', '/v1/messages', '?beta=true', 'agent'],
  ['openai-chat-completions', '/v1/chat/completions', '', 'agent'],
  ['openai-chat-completions', '/v1/chat/completions', '', 'general'],
] as const)(
  'sends device-signed member requests for %s at %s%s with %s use',
  async (endpoint, path, query, use) => {
    mockHeaders.mockImplementation(async (_method, _path, _body, key) => ({
      authorization: 'Bearer product-session',
      'Cherry-Signature': 'device-signature',
      'Idempotency-Key': key,
    }));
    mockGet.mockImplementation(async (account: string, resource: string) => {
      if (resource !== '/v1/models?limit=1000&catalog=full') return reply(account, resource);
      return {
        data: cloudSnapshot(account).models.map((model) => ({ ...model, endpoint_type: endpoint })),
      };
    });
    mockInference.mockImplementation(async () => new Response(null, { status: 200 }));
    const keys = [
      'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8',
      '__________________________________________8',
    ];
    mockIdempotencyKey.mockReturnValueOnce(keys[0]).mockReturnValueOnce(keys[1]);
    const { runtime } = await setup();
    try {
      await runtime.refresh();
      expect(mockClientSignatureHeaders).not.toHaveBeenCalled();
      const send = runtime.createModelFetch('cloud-model', use);
      const body = JSON.stringify({
        model: 'cloud-model',
        max_tokens: 64,
        messages: [{ role: 'user', content: '你好' }],
      });
      for (const key of keys) {
        await expect(
          send(`https://cloud.example${path}${query}`, {
            method: 'POST',
            body,
            headers: {
              'Idempotency-Key': 'caller-supplied-key',
              'X-Signature': 'caller-supplied-signature',
              ...(endpoint === 'anthropic-messages' ? { 'anthropic-version': '2023-06-01' } : {}),
            },
          }),
        ).resolves.toMatchObject({ status: 200 });
        const [url, init] = mockInference.mock.lastCall!;
        expect(url).toBe(`https://cloud.example${path}`);
        expect(init.body).toBe(body);
        expect(init.headers.get('Idempotency-Key')).toBe(key);
        expect(init.headers.get('Idempotency-Key')).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(mockHeaders).toHaveBeenLastCalledWith('POST', path, body, key);
        expect(mockClientSignatureHeaders).not.toHaveBeenCalled();
        expect(init.headers.get('X-Signature')).toBeNull();
        expect(init.headers.get('Authorization')).toBe('Bearer product-session');
        expect(init.headers.get('Cherry-Signature')).toBe('device-signature');
      }
    } finally {
      await runtime._doStop();
    }
  },
);

test.each([
  ['anthropic-messages', 'https://other.example/v1/messages'],
  ['anthropic-messages', 'https://cloud.example/v1/messages?beta=false'],
  ['anthropic-messages', 'https://cloud.example/v1/messages?beta=true&extra=1'],
  ['anthropic-messages', 'https://cloud.example/v1/messages?beta=true&beta=true'],
  ['openai-chat-completions', 'https://cloud.example/v1/chat/completions?beta=true'],
] as const)('does not sign or send an unsupported %s request at %s', async (endpoint, url) => {
  mockGet.mockImplementation(async (account: string, resource: string) =>
    resource === '/v1/models?limit=1000&catalog=full'
      ? {
          data: cloudSnapshot(account).models.map((model) => ({
            ...model,
            endpoint_type: endpoint,
          })),
        }
      : reply(account, resource),
  );
  const { runtime } = await setup();
  try {
    await runtime.refresh();
    await expect(
      runtime.createModelFetch('cloud-model', 'agent')(url, {
        method: 'POST',
        body: JSON.stringify({ model: 'cloud-model' }),
      }),
    ).rejects.toMatchObject({ code: 'cloud_unavailable' });
    expect(mockClientSignatureHeaders).not.toHaveBeenCalled();
    expect(mockInference).not.toHaveBeenCalled();
  } finally {
    await runtime._doStop();
  }
});

test.each(['{', 'null', '[]', '"cloud-model"', '{"model":"other-model"}'])(
  'rejects an inference body without the entitled model before signing or sending (%s)',
  async (body) => {
    const { runtime } = await setup();
    try {
      await runtime.refresh();
      mockHeaders.mockClear();
      mockClientSignatureHeaders.mockClear();
      await expect(
        runtime.createModelFetch('cloud-model', 'agent')('https://cloud.example/v1/messages', {
          method: 'POST',
          body,
        }),
      ).rejects.toMatchObject({ code: 'cloud_not_entitled' });
      expect(mockHeaders).not.toHaveBeenCalled();
      expect(mockClientSignatureHeaders).not.toHaveBeenCalled();
      expect(mockInference).not.toHaveBeenCalled();
    } finally {
      await runtime._doStop();
    }
  },
);

test('does not send an inference request when configured application signing fails', async () => {
  const guest = {
    ...cloudSnapshot().models[0],
    is_free: true,
    requires_plan: false,
    requires_login: false,
    standalone: true,
  };
  mockClientSignatureHeaders.mockResolvedValue({ 'X-Signature': 'signed' });
  mockPublicRequest.mockResolvedValue({ data: { data: [guest] } });
  const { runtime } = await setup(null);
  try {
    await runtime.refresh();
    mockClientSignatureHeaders.mockRejectedValue(new Error('Native signing failed'));
    await expect(
      runtime.createModelFetch('cloud-model', 'agent')('https://cloud.example/v1/messages', {
        method: 'POST',
        body: JSON.stringify({ model: 'cloud-model' }),
      }),
    ).rejects.toThrow('Native signing failed');
    expect(mockInference).not.toHaveBeenCalled();
  } finally {
    await runtime._doStop();
  }
});

test('account replacement immediately clears state and drops late responses even when cancellation is ignored', async () => {
  let finish!: (value: unknown) => void;
  mockGet.mockImplementation((account: string, path: string) =>
    account === 'account-a' && path === '/api/v1/account'
      ? new Promise((resolve) => {
          finish = resolve;
        })
      : Promise.resolve(reply(account, path)),
  );
  const { runtime, change } = await setup();
  const previous = runtime.refresh().catch(() => {});
  change({ key: 'b', profileId: 'account-b', ...service });
  expect(runtime.getState()).toMatchObject({ account: null, models: [] });
  await runtime.refresh();
  expect(runtime.getState().account?.account.id).toBe('account-b');
  finish(cloudSnapshot('account-a').account);
  await previous;
  expect(runtime.getState().account?.account.id).toBe('account-b');
  await runtime._doStop();
});

test('sign-out removes grants and invalidates previously resolved transports after sign-out', async () => {
  const { runtime, change } = await setup();
  await runtime.refresh();
  const fetch = runtime.createModelFetch('cloud-model', 'agent');
  change(null);
  expect(runtime.getState()).toMatchObject({
    phase: 'signed_out',
    account: null,
    models: [],
  });
  await expect(
    fetch('https://cloud.example/v1/messages', { method: 'POST', body: '{}' }),
  ).rejects.toBeDefined();
  await runtime._doStop();
});

test('service address replacement switches API, cancels old inference and drops late reads', async () => {
  const { runtime, change } = await setup();
  await runtime.refresh();
  const previousFetch = runtime.createModelFetch('cloud-model', 'agent');
  let finish!: (value: unknown) => void;
  let started!: () => void;
  const reading = new Promise<void>((resolve) => {
    started = resolve;
  });
  mockGet.mockImplementation((account: string, path: string, origin: string) =>
    origin === service.apiOrigin && path === '/api/v1/account'
      ? new Promise((resolve) => {
          finish = resolve;
          started();
        })
      : Promise.resolve(reply(account, path)),
  );
  const previous = runtime.refresh().catch(() => {});
  await reading;
  change({ key: 'a', profileId: 'account-a', ...replacementService });
  expect(runtime.getState()).toMatchObject({
    account: null,
    models: [],
  });
  expect(mockRevoke).toHaveBeenCalledWith(service.apiOrigin);
  await expect(previousFetch('https://cloud.example/v1/messages')).rejects.toBeDefined();
  await runtime.refresh();
  expect(mockGet).toHaveBeenCalledWith(
    'account-a',
    '/api/v1/account',
    replacementService.apiOrigin,
  );
  expect(mockProject).toHaveBeenLastCalledWith(
    expect.anything(),
    replacementService.apiOrigin,
    expect.any(Array),
    expect.any(Function),
  );
  await runtime.refreshBillingMethods();
  const current = runtime.getState();
  finish(cloudSnapshot().account);
  await previous;
  expect(runtime.getState()).toBe(current);
  await runtime._doStop();
});

test.each([
  { apiOrigin: undefined },
  { apiOrigin: 'http://replacement.example' },
  { apiOrigin: 'https://replacement.example/api' },
])(
  'missing or invalid service addresses cannot reuse the previous API: %j',
  async (configuration) => {
    const { runtime, change } = await setup();
    await runtime.refresh();
    mockGet.mockClear();
    change({ key: 'a', profileId: 'account-a', ...configuration });
    await expect(runtime.refresh()).rejects.toMatchObject({ code: 'cloud_unavailable' });
    expect(mockGet).not.toHaveBeenCalled();
    expect(runtime.getState()).toMatchObject({
      phase: 'error',
      account: null,
      models: [],
    });
    await runtime._doStop();
  },
);

test.each(['unavailable', 'invalid'])(
  'plan display metadata being %s does not reject model admission',
  async (failure) => {
    mockGet.mockImplementation(async (account: string, path: string) => {
      if (path !== '/api/v1/account/plans') return reply(account, path);
      if (failure === 'unavailable') throw new Error('Plan endpoint unavailable');
      return { invalid: true };
    });
    mockInference.mockImplementation(async () => new Response(null, { status: 200 }));
    const { runtime } = await setup();
    await runtime.refresh();
    await jest.advanceTimersByTimeAsync(0);
    expect(runtime.getState()).toMatchObject({ phase: 'ready', plans: null });
    expect(runtime.getState().models).toHaveLength(1);
    const send = runtime.createModelFetch('cloud-model', 'agent');
    await expect(
      send('https://cloud.example/v1/messages', {
        method: 'POST',
        body: JSON.stringify({ model: 'cloud-model' }),
      }),
    ).resolves.toMatchObject({ status: 200 });
    await runtime._doStop();
  },
);

test('pending plan metadata does not delay readiness or inference and is published when it arrives', async () => {
  let finishPlans!: (value: unknown) => void;
  const pendingPlans = new Promise((resolve) => {
    finishPlans = resolve;
  });
  mockGet.mockImplementation(async (account: string, path: string) =>
    path === '/api/v1/account/plans' ? pendingPlans : reply(account, path),
  );
  mockInference.mockImplementation(async () => new Response(null, { status: 200 }));
  const { runtime } = await setup();
  let ready = false;
  const refresh = runtime.refresh().then(() => {
    ready = true;
  });
  try {
    await jest.advanceTimersByTimeAsync(0);
    expect(ready).toBe(true);
    expect(runtime.getState()).toMatchObject({ phase: 'ready', plans: null });
    const send = runtime.createModelFetch('cloud-model', 'agent');
    await expect(
      send('https://cloud.example/v1/messages', {
        method: 'POST',
        body: JSON.stringify({ model: 'cloud-model' }),
      }),
    ).resolves.toMatchObject({ status: 200 });
    finishPlans(cloudSnapshot().plans);
    await jest.advanceTimersByTimeAsync(0);
    expect(runtime.getState().plans).toEqual(cloudSnapshot().plans);
  } finally {
    finishPlans(cloudSnapshot().plans);
    await refresh;
    await runtime._doStop();
  }
});

test('late plan metadata from a replaced account cannot overwrite the current display', async () => {
  let finishPlans!: (value: unknown) => void;
  const pendingPlans = new Promise((resolve) => {
    finishPlans = resolve;
  });
  mockGet.mockImplementation(async (account: string, path: string) =>
    account === 'account-a' && path === '/api/v1/account/plans'
      ? pendingPlans
      : reply(account, path),
  );
  const { runtime, change } = await setup();
  try {
    await runtime.refresh();
    change({ key: 'b', profileId: 'account-b', ...service });
    await runtime.refresh();
    await jest.advanceTimersByTimeAsync(0);
    const current = runtime.getState().plans;
    expect(current).toEqual(cloudSnapshot('account-b').plans);
    finishPlans({ ...cloudSnapshot().plans, measured_at: '2026-01-01T00:00:00Z' });
    await jest.advanceTimersByTimeAsync(0);
    expect(runtime.getState().account?.account.id).toBe('account-b');
    expect(runtime.getState().plans).toEqual(current);
  } finally {
    finishPlans(cloudSnapshot().plans);
    await runtime._doStop();
  }
});

test.each(['paid', 'unsubscribed', 'failed'])(
  'cold start checks once when %s, without foreground checks, polling or automatic retries',
  async (result) => {
    mockGet.mockImplementation(async (account: string, path: string) => {
      if (result === 'failed') throw new Error('offline');
      if (path !== '/api/v1/account') return reply(account, path);
      const data = cloudSnapshot(account).account!;
      return result === 'unsubscribed' ? { ...data, entitlements: [] } : data;
    });
    const { runtime } = await setup();
    await jest.advanceTimersByTimeAsync(0);
    expect(mockGet).toHaveBeenCalledTimes(result === 'failed' ? 3 : 4);
    expect(runtime.getState()).toMatchObject({
      phase: result === 'failed' ? 'error' : 'ready',
      isRefreshing: false,
    });
    if (result === 'failed') {
      expect(runtime.getState().models).toEqual([]);
      expect(mockProject.mock.calls.map((call) => call[2])).toEqual([[]]);
    }
    changeAppState('inactive');
    changeAppState('active');
    changeAppState('background');
    changeAppState('active');
    await jest.advanceTimersByTimeAsync(120_000);
    expect(mockGet).toHaveBeenCalledTimes(result === 'failed' ? 3 : 4);
    await runtime._doStop();
  },
);

test('cold start waits for account restoration and ignores repeated identity notifications', async () => {
  const { runtime, change } = await setup(null);
  await jest.advanceTimersByTimeAsync(0);
  expect(mockGet).not.toHaveBeenCalled();
  const identity = { key: 'a', profileId: 'account-a', ...service };
  change(identity);
  change({ ...identity });
  await jest.advanceTimersByTimeAsync(0);
  expect(runtime.getState().phase).toBe('ready');
  change({ ...identity });
  await jest.advanceTimersByTimeAsync(120_000);
  expect(mockGet).toHaveBeenCalledTimes(4);
  await runtime._doStop();
});

test('a new cold-start runtime checks the same saved account again', async () => {
  const first = await setup();
  await jest.advanceTimersByTimeAsync(0);
  expect(mockGet).toHaveBeenCalledTimes(4);
  await first.runtime._doStop();
  const second = await setup();
  await jest.advanceTimersByTimeAsync(0);
  expect(mockGet).toHaveBeenCalledTimes(8);
  await second.runtime._doStop();
});

test('withdraws persisted models before projecting signed-in entitlements and on identity changes', async () => {
  const { runtime, change } = await setup();
  try {
    await jest.advanceTimersByTimeAsync(0);
    expect(mockProject.mock.calls.map((call) => call[2])).toEqual([[], cloudSnapshot().models]);

    mockProject.mockClear();
    change({ key: 'b', profileId: 'account-b', ...replacementService });
    await jest.advanceTimersByTimeAsync(0);
    expect(mockProject.mock.calls.map((call) => call[2])).toEqual([
      [],
      cloudSnapshot('account-b').models,
    ]);

    mockProject.mockClear();
    change(null);
    await jest.advanceTimersByTimeAsync(0);
    expect(mockProject.mock.calls[0]?.[2]).toEqual([]);
  } finally {
    await runtime._doStop();
  }
});

test('withdraws persisted model availability on signed-out cold start', async () => {
  const { runtime } = await setup(null);
  try {
    await jest.advanceTimersByTimeAsync(0);
    expect(mockProject.mock.calls[0]?.[2]).toEqual([]);
  } finally {
    await runtime._doStop();
  }
});

test('if-stale refresh can recover a signed-out catalog after a failed cold start', async () => {
  mockClientSignatureHeaders.mockResolvedValue({ 'X-Signature': 'signed' });
  mockPublicRequest.mockImplementation(async ({ path }: { path: string }) => {
    if (path === '/v1/auto-model/policy') {
      return {
        data: {
          schema_version: 1,
          enabled: false,
          refresh_interval_seconds: 300,
          router_mode: 'policy',
        },
      };
    }
    throw new Error('Temporarily unavailable');
  });
  const { runtime } = await setup(null);
  try {
    await jest.advanceTimersByTimeAsync(0);
    expect(runtime.getState().guestCatalog).toBe('error');

    mockPublicRequest.mockImplementation(async ({ path }: { path: string }) => ({
      data:
        path === '/v1/auto-model/policy'
          ? {
              schema_version: 1,
              enabled: false,
              refresh_interval_seconds: 300,
              router_mode: 'policy',
            }
          : { data: [] },
    }));
    await runtime.refresh('if-stale');
    expect(runtime.getState().guestCatalog).toBe('ready');
    await runtime.refresh('if-stale');
    expect(
      mockPublicRequest.mock.calls.filter(([req]) => req.path !== '/v1/auto-model/policy'),
    ).toHaveLength(4);
  } finally {
    await runtime._doStop();
  }
});

test('background refresh publishes new quota silently and coalesces concurrent reads', async () => {
  const { runtime } = await setup();
  await jest.advanceTimersByTimeAsync(0);
  mockGet.mockClear();
  const account = cloudSnapshot().account!;
  account.quota_pools[0]!.windows[0]!.remaining_units = 500;
  mockGet.mockImplementation(async (id: string, path: string) =>
    path === '/api/v1/account' ? account : reply(id, path),
  );

  const first = runtime.refresh('background');
  const second = runtime.refresh('background');
  expect(runtime.getState().isRefreshing).toBe(false);
  await Promise.all([first, second]);
  expect(runtime.getState().account).toEqual(account);
  expect(mockGet.mock.calls.filter(([, path]) => path === '/api/v1/account')).toHaveLength(1);

  await runtime.refresh('if-stale');
  expect(mockGet.mock.calls.filter(([, path]) => path === '/api/v1/account')).toHaveLength(1);
  await jest.advanceTimersByTimeAsync(31_000);
  await runtime.refresh('if-stale');
  expect(mockGet.mock.calls.filter(([, path]) => path === '/api/v1/account')).toHaveLength(2);
  await runtime._doStop();
});

test('reuses recently verified model access across requests and revalidates it when stale', async () => {
  mockInference.mockImplementation(async () => new Response(null, { status: 200 }));
  const { runtime } = await setup();
  await jest.advanceTimersByTimeAsync(0);
  const send = runtime.createModelFetch('cloud-model', 'agent');
  const request = () =>
    send('https://cloud.example/v1/messages', {
      method: 'POST',
      body: JSON.stringify({ model: 'cloud-model' }),
    });
  await request();
  await request();
  expect(mockGet).toHaveBeenCalledTimes(4);
  await jest.advanceTimersByTimeAsync(120_000);
  expect(mockGet).toHaveBeenCalledTimes(4);
  await request();
  expect(mockGet).toHaveBeenCalledTimes(6);
  await runtime._doStop();
});

test('an older background read cannot block sending or mark displayed quota fresh', async () => {
  const upstream = inferenceResponse();
  mockInference
    .mockResolvedValueOnce(upstream.response)
    .mockImplementation(async () => new Response(null, { status: 200 }));
  const { runtime } = await setup();
  await jest.advanceTimersByTimeAsync(0);
  const send = runtime.createModelFetch('cloud-model', 'agent');
  const request = () =>
    send('https://cloud.example/v1/messages', {
      method: 'POST',
      body: JSON.stringify({ model: 'cloud-model' }),
    });
  const response = await request();
  let finishAccount!: (value: unknown) => void;
  mockGet.mockReturnValueOnce(
    new Promise((resolve) => {
      finishAccount = resolve;
    }),
  );
  const background = runtime.refresh('background');
  try {
    await jest.advanceTimersByTimeAsync(0);
    upstream.close();
    await expect(response.body!.getReader().read()).resolves.toMatchObject({ done: true });
    const next = request();
    void next.catch(() => {});
    await jest.advanceTimersByTimeAsync(0);
    const sendsWhileReading = mockInference.mock.calls.length;
    const oldAccount = cloudSnapshot().account!;
    oldAccount.quota_pools[0]!.windows[0]!.remaining_units = 0;
    finishAccount(oldAccount);
    await background;
    await expect(next).resolves.toMatchObject({ status: 200 });
    expect(sendsWhileReading).toBe(2);

    mockGet.mockClear();
    await runtime.refresh('if-stale');
    expect(mockGet).toHaveBeenCalledWith('account-a', '/api/v1/account', service.apiOrigin);
  } finally {
    finishAccount(cloudSnapshot().account);
    await runtime._doStop();
  }
});

test('a failed read recovers through the configured service', async () => {
  const { runtime } = await setup();
  await runtime.refresh();
  mockGet.mockRejectedValueOnce(new Error('temporary read failure'));
  await expect(runtime.refresh()).rejects.toThrow('temporary read failure');
  await runtime.refresh();
  expect(runtime.getState().phase).toBe('ready');
  await runtime._doStop();
});

test('an outage keeps display data but fails closed, and unchanged refreshes do not rewrite the catalog', async () => {
  const { runtime } = await setup();
  await runtime.refresh();
  const previous: CloudState = runtime.getState();
  const projected = mockProject.mock.calls.filter(
    (call) => (call[2] as CloudModel[]).length > 0,
  ).length;
  await runtime.refresh();
  expect(
    mockProject.mock.calls.filter((call) => (call[2] as CloudModel[]).length > 0),
  ).toHaveLength(projected);
  mockGet.mockRejectedValue(new Error('offline'));
  await expect(runtime.refresh()).rejects.toThrow('offline');
  expect(runtime.getState()).toMatchObject({
    phase: 'error',
    account: previous.account,
  });
  await runtime._doStop();
});

test('a failed background catalog read leaves a send using recently verified access intact', async () => {
  const { runtime } = await setup();
  await jest.advanceTimersByTimeAsync(0);
  let finishSigning!: (headers: Record<string, string>) => void;
  mockHeaders.mockReturnValueOnce(
    new Promise((resolve) => {
      finishSigning = resolve;
    }),
  );
  const response = new Response(null, { status: 200 });
  mockInference.mockResolvedValue(response);
  const send = runtime.createModelFetch('cloud-model', 'agent')(
    'https://cloud.example/v1/messages',
    {
      method: 'POST',
      body: JSON.stringify({ model: 'cloud-model' }),
    },
  );
  try {
    await jest.advanceTimersByTimeAsync(0);
    mockGet.mockImplementation(async (id: string, path: string) => {
      if (path === '/v1/models?limit=1000&catalog=full') throw new Error('Catalog unavailable');
      return reply(id, path);
    });
    await expect(runtime.refresh('background')).rejects.toThrow('Catalog unavailable');
    finishSigning({});
    await expect(send).resolves.toBe(response);
    expect(runtime.getState().phase).toBe('ready');
  } finally {
    finishSigning({});
    await runtime._doStop();
  }
});

test('an in-flight network read allows a backup freeze and applies catalog changes after thaw', async () => {
  const { runtime } = await setup();
  await jest.advanceTimersByTimeAsync(0);
  mockProject.mockClear();
  let finishModels!: (value: unknown) => void;
  const pendingModels = new Promise((resolve) => {
    finishModels = resolve;
  });
  mockGet.mockImplementation(async (id: string, path: string) =>
    path === '/v1/models?limit=1000&catalog=full' ? pendingModels : reply(id, path),
  );
  const background = runtime.refresh('background');
  const models = cloudSnapshot().models.map((model) => ({ ...model, display_name: 'New name' }));
  const release = storageMutationGate.freeze();
  try {
    await jest.advanceTimersByTimeAsync(0);
    expect(runtime.hasPendingStorageWork()).toBe(false);
    finishModels({ data: models });
    await jest.advanceTimersByTimeAsync(0);
    expect(mockProject).not.toHaveBeenCalled();
  } finally {
    finishModels({ data: models });
    release();
    await background;
    await runtime._doStop();
  }
  expect(mockProject.mock.lastCall?.[2]).toEqual(models);
});

test('catalog withdrawal waits for a backup freeze to end without restoring signed-out access', async () => {
  const { runtime, change } = await setup();
  await runtime.refresh();
  mockProject.mockClear();
  mockClientSignatureHeaders.mockResolvedValue({ 'X-Signature': 'guest-signature' });
  mockPublicRequest.mockResolvedValue({ data: { data: [] } });
  const release = storageMutationGate.freeze();
  change(null);
  const withdrawal = runtime.refresh();
  try {
    await jest.advanceTimersByTimeAsync(0);
    expect(runtime.getState().phase).toBe('signed_out');
    expect(mockProject).not.toHaveBeenCalled();
  } finally {
    release();
  }
  await withdrawal;
  expect(mockProject.mock.lastCall?.[2]).toEqual([]);
  expect(runtime.getState().phase).toBe('signed_out');
  await runtime._doStop();
});

test('a free plan projects models only while its entitlement is active', async () => {
  let status: 'active' | 'inactive' = 'inactive';
  mockGet.mockImplementation(async (account: string, path: string) => {
    if (path !== '/api/v1/account') return reply(account, path);
    const snapshot = cloudSnapshot(account).account!;
    snapshot.entitlements[0].is_free = true;
    snapshot.entitlements[0].status = status;
    return snapshot;
  });
  const { runtime } = await setup();
  await runtime.refresh();
  expect(mockProject.mock.lastCall?.[2]).toEqual([]);
  const fetch = runtime.createModelFetch('cloud-model', 'agent');
  await expect(
    fetch('https://cloud.example/v1/messages', { method: 'POST', body: '{}' }),
  ).rejects.toMatchObject({ code: 'cloud_subscription_required' });

  status = 'active';
  await runtime.refresh();
  expect(mockProject.mock.lastCall?.[2]).toEqual(cloudSnapshot().models);

  status = 'inactive';
  await runtime.refresh();
  expect(mockProject.mock.lastCall?.[2]).toEqual([]);
  await runtime._doStop();
});

test.each([
  { body: null, retryAfter: undefined, cooldownMs: 30_000 },
  { body: 'not JSON', retryAfter: 'invalid', cooldownMs: 30_000 },
  {
    body: JSON.stringify({ error: { code: 'UNKNOWN_CODE' } }),
    retryAfter: '60',
    cooldownMs: 60_000,
  },
  {
    body: JSON.stringify({ error: { code: 'RATE_LIMITED' } }),
    retryAfter: 'Thu, 01 Jan 2026 00:01:00 GMT',
    cooldownMs: 60_000,
  },
])(
  'terminalizes signed-in 429 and honors its cooldown: $retryAfter',
  async ({ body, retryAfter, cooldownMs }) => {
    jest.setSystemTime(Date.parse('2026-01-01T00:00:00Z'));
    mockInference
      .mockResolvedValueOnce(
        new Response(body, {
          status: 429,
          headers: retryAfter === undefined ? {} : { 'retry-after': retryAfter },
        }),
      )
      .mockResolvedValue(new Response(null, { status: 200 }));
    const { runtime } = await setup();
    try {
      await runtime.refresh();
      const send = () =>
        runtime.createModelFetch('cloud-model', 'agent')('https://cloud.example/v1/messages', {
          method: 'POST',
          body: JSON.stringify({ model: 'cloud-model' }),
        });
      await expect(send()).rejects.toMatchObject({
        statusCode: 429,
        code: 'RATE_LIMITED',
        retryable: false,
      });
      await jest.advanceTimersByTimeAsync(cooldownMs - 1);
      await expect(send()).rejects.toMatchObject({ statusCode: 429, retryable: false });
      expect(mockInference).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1);
      await expect(send()).resolves.toMatchObject({ status: 200 });
      expect(mockInference).toHaveBeenCalledTimes(2);
      expect(runtime.getState().phase).toBe('ready');
      expect(runtime.getState().accountIssue).toBeUndefined();
    } finally {
      await runtime._doStop();
    }
  },
);

test.each([401, 500, 503])(
  'preserves an uncoded signed-in HTTP %s response for Pi',
  async (status) => {
    const response = new Response(null, { status });
    mockInference.mockResolvedValue(response);
    const { runtime } = await setup();
    try {
      await runtime.refresh();
      await expect(
        runtime.createModelFetch('cloud-model', 'agent')('https://cloud.example/v1/messages', {
          method: 'POST',
          body: JSON.stringify({ model: 'cloud-model' }),
        }),
      ).resolves.toBe(response);
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      await runtime._doStop();
    }
  },
);

test('surfaces the server quota refusal even when the local snapshot already shows zero quota', async () => {
  const refusal = new Response(JSON.stringify({ error: { message: 'Quota exhausted' } }), {
    status: 429,
  });
  mockInference.mockResolvedValue(refusal);
  const { runtime } = await setup();
  await runtime.refresh();
  const fetch = runtime.createModelFetch('cloud-model', 'agent');
  mockGet.mockImplementation(async (account: string, path: string) => {
    if (path !== '/api/v1/account') return reply(account, path);
    const snapshot = cloudSnapshot(account).account!;
    snapshot.quota_pools[0].windows[0].remaining_units = 0;
    return snapshot;
  });
  await runtime.refresh();
  await expect(
    fetch('https://cloud.example/v1/messages', {
      method: 'POST',
      body: JSON.stringify({ model: 'cloud-model' }),
    }),
  ).rejects.toMatchObject({ statusCode: 429, code: 'RATE_LIMITED', retryable: false });
  expect(runtime.getState().phase).toBe('ready');
  await runtime._doStop();
});

test('lets the server decide QUOTA_EXHAUSTED retries and refreshes quota in the background', async () => {
  jest.setSystemTime(Date.parse('2026-01-01T00:00:00Z'));
  mockInference
    .mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { code: 'QUOTA_EXHAUSTED' } }), {
        status: 429,
        headers: { 'retry-after': '60' },
      }),
    )
    .mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { code: 'QUOTA_EXHAUSTED' } }), {
        status: 429,
        headers: { 'retry-after': '60' },
      }),
    )
    .mockResolvedValue(new Response(null, { status: 200 }));
  const { runtime } = await setup();
  try {
    await runtime.refresh();
    const callsBefore = mockGet.mock.calls.length;
    const send = () =>
      runtime.createModelFetch('cloud-model', 'agent')('https://cloud.example/v1/messages', {
        method: 'POST',
        body: JSON.stringify({ model: 'cloud-model' }),
      });

    await expect(Promise.allSettled([send(), send()])).resolves.toEqual([
      {
        status: 'rejected',
        reason: expect.objectContaining({
          statusCode: 429,
          code: 'QUOTA_EXHAUSTED',
          retryable: false,
        }),
      },
      {
        status: 'rejected',
        reason: expect.objectContaining({
          statusCode: 429,
          code: 'QUOTA_EXHAUSTED',
          retryable: false,
        }),
      },
    ]);
    expect(mockInference).toHaveBeenCalledTimes(2);
    await expect(send()).resolves.toMatchObject({ status: 200 });
    expect(mockInference).toHaveBeenCalledTimes(3);
    // Coalesced background refresh reads /api/v1/account and /v1/models once.
    const accountReadsAfter = mockGet.mock.calls
      .slice(callsBefore)
      .filter(([, path]) => path === '/api/v1/account');
    expect(accountReadsAfter).toHaveLength(1);
  } finally {
    await runtime._doStop();
  }
});

test('retains allowlisted upstream details on 429 while honoring cooldown and omitting private text', async () => {
  jest.setSystemTime(Date.parse('2026-01-01T00:00:00Z'));
  mockInference
    .mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: {
            code: 'insufficient_quota',
            type: 'rate_limit_error',
            message: 'private customer quota text',
          },
        }),
        { status: 429, headers: { 'retry-after': '60' } },
      ),
    )
    .mockResolvedValue(new Response(null, { status: 200 }));
  const { runtime } = await setup();
  try {
    await runtime.refresh();
    const send = () =>
      runtime.createModelFetch('cloud-model', 'agent')('https://cloud.example/v1/messages', {
        method: 'POST',
        body: JSON.stringify({ model: 'cloud-model' }),
      });
    const rejected = await send().catch((error: unknown) => error);
    expect(rejected).toMatchObject({
      statusCode: 429,
      code: 'RATE_LIMITED',
      retryable: false,
      body: JSON.stringify({ error: { code: 'insufficient_quota', type: 'rate_limit_error' } }),
    });
    expect(JSON.stringify(rejected)).not.toContain('private');
    await jest.advanceTimersByTimeAsync(59_999);
    await expect(send()).rejects.toMatchObject({
      statusCode: 429,
      code: 'RATE_LIMITED',
      isUpstreamRateLimit: true,
      retryable: false,
      body: JSON.stringify({ error: { code: 'insufficient_quota', type: 'rate_limit_error' } }),
    });
    expect(mockInference).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    await expect(send()).resolves.toMatchObject({ status: 200 });
    expect(mockInference).toHaveBeenCalledTimes(2);
  } finally {
    await runtime._doStop();
  }
});

test('uses the AMD catalog activation flag instead of a paid entitlement and preserves the key on replay', async () => {
  const model: CloudModel = {
    ...cloudSnapshot().models[0],
    activation_endpoint: '/api/v1/amd/desktop/entry',
    id: 'amd/free-model',
    provider: 'amd',
    requires_plan: false,
    is_free: true,
    endpoint_type: 'openai-chat-completions',
  };
  let activationRequired = true;
  mockGet.mockImplementation(async (account: string, path: string) => {
    if (path === '/v1/models?limit=1000&catalog=full')
      return { data: [{ ...model, activation_required: activationRequired }] };
    if (path === '/api/v1/account')
      return { ...cloudSnapshot(account).account, entitlements: [], quota_pools: [] };
    return reply(account, path);
  });
  const { runtime } = await setup();
  try {
    await runtime.refresh();
    const fetch = runtime.createModelFetch(model.id, 'agent');
    const request = () =>
      fetch('https://cloud.example/v1/chat/completions', {
        method: 'POST',
        body: JSON.stringify({ model: model.id }),
      });
    await expect(request()).rejects.toMatchObject({ code: 'cloud_activation_required' });
    expect(mockInference).not.toHaveBeenCalled();

    activationRequired = false;
    await runtime.refresh();
    expect(mockProject.mock.lastCall?.[2]).toEqual([{ ...model, activation_required: false }]);
    mockInference
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { code: 'REQUEST_REPLAYED' } }), { status: 409 }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    await expect(request()).resolves.toMatchObject({ status: 200 });
    expect(mockHeaders).toHaveBeenCalledTimes(2);
    expect(mockIdempotencyKey).toHaveBeenCalledTimes(1);
    expect(mockHeaders.mock.calls[1][3]).toBe(mockHeaders.mock.calls[0][3]);
  } finally {
    await runtime._doStop();
  }
});

test('links existing AMD accounts and opens the usage page while registration is closed', async () => {
  let status = { status: 'unregistered', action: 'login', activated: false, environment: 'test' };
  let endpoint: string | null = '/api/v1/amd/mobile/activation';
  const modelId = 'amd/catalog-id';
  mockGet.mockImplementation(async (account: string, path: string) => {
    if (path === '/v1/models?limit=1000&catalog=full')
      return {
        data: [
          {
            ...cloudSnapshot(account).models[0],
            id: modelId,
            endpoint_type: 'openai-chat-completions',
            provider: 'amd',
            requires_plan: false,
            is_free: true,
            activation_required: !status.activated,
            activation_endpoint: endpoint,
          },
        ],
      };
    return path === '/api/v1/amd/desktop/status' ? status : reply(account, path);
  });
  const entry = 'https://public-cloud.example/amd/enter#one-use-entry';
  mockPostEmpty.mockResolvedValue({ entry_url: entry, expires_in: 60 });
  const { runtime, change } = await setup();
  try {
    await runtime.refreshAmd();
    expect(runtime.getState().amd).toEqual({
      phase: 'ready',
      status: { ...status, registration_enabled: false },
    });
    expect(mockPostEmpty).not.toHaveBeenCalled();
    await expect(runtime.createActivationEntry(modelId)).resolves.toBe(entry);
    expect(mockPostEmpty).toHaveBeenCalledWith('account-a', endpoint, service.apiOrigin);
    status = { ...status, status: 'registered', action: 'none', activated: true };
    await runtime.refreshAmd();
    await expect(runtime.createActivationEntry(modelId)).resolves.toBe(entry);
    for (endpoint of [
      'https://another.example/entry',
      '//another.example/entry',
      '/entry?ticket=invalid',
      null,
    ]) {
      await runtime.refresh();
      await expect(runtime.createActivationEntry(modelId)).rejects.toMatchObject({
        code: 'cloud_unavailable',
      });
    }
    expect(mockPostEmpty).toHaveBeenCalledTimes(2);
    change(null);
    expect(runtime.getState().amd).toBeUndefined();
    await expect(runtime.createActivationEntry(modelId)).rejects.toMatchObject({
      code: 'cloud_unavailable',
    });
  } finally {
    await runtime._doStop();
  }
});

test('refreshes AMD status and models on return even while pre-activation reads are pending', async () => {
  const model: CloudModel = {
    ...cloudSnapshot().models[0],
    activation_endpoint: '/api/v1/amd/desktop/entry',
    id: 'amd/free-model',
    provider: 'amd',
    requires_plan: false,
    is_free: true,
    endpoint_type: 'openai-chat-completions',
  };
  let activated = false;
  let delayOldReads = false;
  let releaseOldReads!: () => void;
  const oldReads = new Promise<void>((resolve) => {
    releaseOldReads = resolve;
  });
  mockGet.mockImplementation(async (account: string, path: string) => {
    if (path !== '/v1/models?limit=1000&catalog=full' && path !== '/api/v1/amd/desktop/status')
      return reply(account, path);
    const wasActivated = activated;
    if (delayOldReads && !wasActivated) await oldReads;
    return path === '/v1/models?limit=1000&catalog=full'
      ? { data: [{ ...model, activation_required: !wasActivated }] }
      : {
          status: wasActivated ? 'registered' : 'unregistered',
          action: wasActivated ? 'none' : 'login',
          activated: wasActivated,
          environment: 'test',
        };
  });

  const { runtime } = await setup();
  try {
    await runtime.refreshProvider();
    expect(runtime.getState().amd).toMatchObject({ status: { activated: false } });

    delayOldReads = true;
    const oldRefresh = Promise.all([runtime.refresh(), runtime.refreshAmd()]);
    await jest.advanceTimersByTimeAsync(0);
    activated = true;
    const browserReturn = runtime.refreshProvider();
    releaseOldReads();
    await Promise.all([oldRefresh, browserReturn]);

    expect(runtime.getState().amd).toMatchObject({ status: { activated: true } });
    expect(mockProject.mock.lastCall?.[2]).toEqual([{ ...model, activation_required: false }]);
  } finally {
    releaseOldReads();
    await runtime._doStop();
  }
});

test('guest discovery and inference sign the exact request without sending account or device credentials', async () => {
  const open = {
    ...cloudSnapshot().models[0],
    id: 'public',
    requires_login: false,
    requires_plan: false,
    standalone: true,
    is_free: true,
  };
  const locked = { ...open, id: 'member', requires_login: true };
  const paid = { ...cloudSnapshot().models[0], id: 'paid' };
  const headers = { 'X-Client-ID': 'cherry-studio', 'X-Timestamp': '123', 'X-Signature': 'signed' };
  mockClientSignatureHeaders.mockResolvedValue(headers);
  mockPublicRequest.mockImplementation(async (options: { path: string }) => {
    if (options.path === '/api/v1/public/plans') {
      return {
        data: {
          measured_at: '2026-10-31T00:00:00Z',
          plans: [
            {
              id: 'plus',
              display_name: 'Cherry Plus',
              is_free: false,
              app_store_product_ids: ['plus.month'],
              models: [
                {
                  id: 'paid',
                  display_name: 'Paid Model',
                  monthly_allowance: {
                    allocation_id: 'pool-1',
                    measurement_kind: 'money',
                    currency: 'CNY',
                    limit_units: 60_000_000,
                  },
                },
              ],
            },
          ],
        },
      };
    }
    return { data: { data: [open, locked, paid] } };
  });
  const { runtime, change } = await setup(null);
  try {
    await runtime.refresh();
    expect(mockClientSignatureHeaders).toHaveBeenCalledWith(
      'GET',
      '/v1/models?limit=1000&catalog=full',
      '',
    );
    expect(mockPublicRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'GET',
        path: '/v1/models?limit=1000&catalog=full',
        headers,
        credentials: 'omit',
        redirect: 'error',
      }),
    );
    expect(mockPublicRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'GET',
        path: '/api/v1/public/plans',
        headers: { Accept: 'application/json' },
        credentials: 'omit',
        redirect: 'error',
      }),
    );
    expect(runtime.getState().plans?.available_plans[0]).toMatchObject({
      id: 'plus',
      display_name: 'Cherry Plus',
      app_store_product_ids: ['plus.month'],
      models: [
        {
          id: 'paid',
          display_name: 'Paid Model',
          monthly_allowance: { display_limit_units: 60_000_000 },
        },
      ],
    });
    expect(runtime.getState().models.map((m) => m.id)).toEqual(['public', 'member', 'paid']);
    expect(mockProject.mock.lastCall?.[2].map((m) => m.id)).toEqual(['public']);
    const body = JSON.stringify({ model: 'public', stream: true });
    const url = service.apiOrigin + '/v1/messages';
    const init = {
      method: 'POST',
      body,
      headers: { authorization: 'Bearer sdk', 'Cherry-Device-ID': 'stale', Cookie: 'stale' },
    };
    const send = runtime.createModelFetch('public', 'agent');
    mockInference.mockResolvedValue(new Response(null, { status: 200 }));
    for (const model of [locked, paid]) {
      await expect(runtime.createModelFetch(model.id, 'agent')(url, init)).rejects.toMatchObject({
        reason: 'signed_out',
      });
    }
    expect(mockInference).not.toHaveBeenCalled();
    await expect(send(url, init)).resolves.toMatchObject({ status: 200 });
    expect(mockClientSignatureHeaders).toHaveBeenCalledWith('POST', '/v1/messages', body);
    const sent = mockInference.mock.lastCall![1];
    expect(sent.body).toBe(body);
    expect(sent.headers.get('X-Signature')).toBe('signed');
    for (const key of ['Authorization', 'Cherry-Device-ID', 'Cherry-Signature', 'Cookie'])
      expect(sent.headers.get(key)).toBeNull();
    expect(mockGet).not.toHaveBeenCalled();
    expect(mockHeaders).not.toHaveBeenCalled();
    change({ key: 'a', profileId: 'account-a', ...service });
    await expect(send(url, init)).rejects.toBeDefined();
    await runtime.refresh();
    expect(mockGet).toHaveBeenCalledWith(
      'account-a',
      '/v1/models?limit=1000&catalog=full',
      service.apiOrigin,
    );
  } finally {
    await runtime._doStop();
  }
});

test('a missing guest HMAC stops the catalog request but still loads public plans', async () => {
  mockPublicRequest.mockResolvedValue({
    data: {
      measured_at: '2026-10-31T00:00:00Z',
      plans: [
        {
          id: 'plus',
          display_name: 'Cherry Plus',
          is_free: false,
          models: [
            {
              id: 'paid',
              display_name: 'Paid Model',
              monthly_allowance: {
                allocation_id: 'pool-1',
                measurement_kind: 'money',
                currency: 'CNY',
                limit_units: 60_000_000,
              },
            },
          ],
        },
      ],
    },
  });
  const { runtime } = await setup(null);
  await expect(runtime.refresh()).rejects.toBeDefined();
  expect(mockPublicRequest).not.toHaveBeenCalledWith(
    expect.objectContaining({ path: '/v1/models?limit=1000&catalog=full' }),
  );
  expect(mockPublicRequest).toHaveBeenCalledWith(
    expect.objectContaining({ path: '/api/v1/public/plans' }),
  );
  expect(runtime.getState().guestCatalog).toBe('error');
  expect(runtime.getState().plans?.available_plans[0]).toMatchObject({
    id: 'plus',
    display_name: 'Cherry Plus',
    models: [
      {
        id: 'paid',
        display_name: 'Paid Model',
        monthly_allowance: { display_limit_units: 60_000_000 },
      },
    ],
  });
  await runtime._doStop();
});

test.each([
  { code: 'CONCURRENCY_LIMITED', retryAfter: '60', cooldownMs: 60_000 },
  { code: 'RATE_LIMITED', retryAfter: '60', cooldownMs: 60_000 },
  { code: undefined, retryAfter: undefined, cooldownMs: 30_000 },
  { code: undefined, retryAfter: 'invalid', cooldownMs: 30_000 },
])(
  'guest inference preserves the gateway IP cooldown across models and discovery: $code, $retryAfter',
  async ({ code, retryAfter, cooldownMs }) => {
    const model = {
      ...cloudSnapshot().models[0],
      requires_login: false,
      requires_plan: false,
      standalone: true,
      is_free: true,
    };
    mockClientSignatureHeaders.mockResolvedValue({ 'X-Signature': 'signed' });
    mockPublicRequest.mockResolvedValue({ data: { data: [model, { ...model, id: 'another' }] } });
    const { runtime } = await setup(null);
    try {
      await runtime.refresh();
      const send = (id: string) =>
        runtime.createModelFetch(id, 'agent')(service.apiOrigin + '/v1/messages', {
          method: 'POST',
          body: JSON.stringify({ model: id }),
        });
      mockInference.mockResolvedValueOnce(
        new Response(code ? JSON.stringify({ error: { code } }) : null, {
          status: 429,
          headers: retryAfter === undefined ? {} : { 'retry-after': retryAfter },
        }),
      );
      const limit = { statusCode: 429, code: code ?? 'RATE_LIMITED', isUpstreamRateLimit: false };
      await expect(send(model.id)).rejects.toMatchObject(limit);
      await expect(send('another')).rejects.toMatchObject(limit);
      expect(mockInference).toHaveBeenCalledTimes(1);
      const catalogCalls = mockPublicRequest.mock.calls.length;
      const projectCalls = mockProject.mock.calls.length;
      await expect(runtime.refresh()).rejects.toMatchObject(limit);
      expect(mockPublicRequest).toHaveBeenCalledTimes(catalogCalls);
      expect(mockProject).toHaveBeenCalledTimes(projectCalls);
      expect(runtime.getState()).toMatchObject({
        guestCatalog: 'ready',
        isRefreshing: false,
        models: [model, { ...model, id: 'another' }],
      });
      mockInference.mockResolvedValue(new Response(null, { status: 200 }));
      await jest.advanceTimersByTimeAsync(cooldownMs - 1);
      await expect(send('another')).rejects.toMatchObject(limit);
      expect(mockInference).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1);
      await expect(send('another')).resolves.toMatchObject({ status: 200 });
      expect(mockInference).toHaveBeenCalledTimes(2);
    } finally {
      await runtime._doStop();
    }
  },
);

test('a recognized plan refusal refreshes account entitlements, without signing out', async () => {
  const { runtime } = await setup();
  try {
    await runtime.refresh();
    mockGet.mockClear();
    mockInference.mockResolvedValue(
      new Response(JSON.stringify({ error: { code: 'ENTITLEMENT_INACTIVE' } }), { status: 403 }),
    );
    await expect(
      runtime.createModelFetch('cloud-model', 'agent')('https://cloud.example/v1/messages', {
        method: 'POST',
        body: JSON.stringify({ model: 'cloud-model' }),
      }),
    ).rejects.toMatchObject({ code: 'ENTITLEMENT_INACTIVE' });
    await jest.advanceTimersByTimeAsync(0);
    expect(mockGet).toHaveBeenCalledWith('account-a', '/api/v1/account', service.apiOrigin);
    expect(runtime.getState().accountIssue).toBeUndefined();
  } finally {
    await runtime._doStop();
  }
});

test('an AMD access refusal refreshes AMD status and model admission without a session issue', async () => {
  const model: CloudModel = {
    ...cloudSnapshot().models[0],
    id: 'amd/free-model',
    provider: 'amd',
    endpoint_type: 'openai-chat-completions',
    requires_plan: false,
    is_free: true,
    activation_required: false,
  };
  const status = { status: 'registered', action: 'none', activated: true, environment: 'test' };
  mockGet.mockImplementation(async (account: string, path: string) => {
    if (path === '/v1/models?limit=1000&catalog=full') return { data: [model] };
    if (path === '/api/v1/amd/desktop/status') return status;
    return reply(account, path);
  });
  const { runtime } = await setup();
  try {
    await runtime.refresh();
    mockGet.mockClear();
    mockInference.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { code: 'AMD_ACCESS_DENIED' } }), { status: 403 }),
    );

    const request = runtime.createModelFetch(model.id, 'agent')(
      'https://cloud.example/v1/chat/completions',
      { method: 'POST', body: JSON.stringify({ model: model.id }) },
    );
    await expect(request).rejects.toBeInstanceOf(CloudGatewayRequestError);
    await expect(request).rejects.toMatchObject({
      statusCode: 403,
      code: 'AMD_ACCESS_DENIED',
      retryable: false,
    });
    await jest.advanceTimersByTimeAsync(0);

    expect(mockGet).toHaveBeenCalledWith(
      'account-a',
      '/api/v1/amd/desktop/status',
      service.apiOrigin,
    );
    expect(mockGet).toHaveBeenCalledWith('account-a', '/api/v1/account', service.apiOrigin);
    expect(mockGet).toHaveBeenCalledWith(
      'account-a',
      '/v1/models?limit=1000&catalog=full',
      service.apiOrigin,
    );
    expect(runtime.getState().accountIssue).toBeUndefined();
  } finally {
    await runtime._doStop();
  }
});

test('projects a covered chat-only plan model for Agent and rejects general generation', async () => {
  const model = {
    id: 'cloud-model',
    available_features: ['chat'],
  };
  mockGet.mockImplementation(async (account: string, path: string) =>
    path === '/v1/models?limit=1000&catalog=full'
      ? { data: [{ display_name: 'No model ID' }, model] }
      : reply(account, path),
  );
  mockInference.mockResolvedValue(new Response(null, { status: 200 }));
  const { runtime } = await setup();
  try {
    await runtime.refresh();
    expect(runtime.getState()).toMatchObject({
      phase: 'ready',
      models: [{ id: model.id, display_name: model.id, capabilities: [], requires_plan: true }],
    });
    expect(mockProject.mock.lastCall?.[2]).toEqual([expect.objectContaining({ id: model.id })]);
    const request = { method: 'POST', body: JSON.stringify({ model: model.id }) };
    await expect(
      runtime.createModelFetch(model.id, 'general')('https://cloud.example/v1/messages', request),
    ).rejects.toMatchObject({ code: 'cloud_not_entitled' });
    expect(mockInference).not.toHaveBeenCalled();
    await expect(
      runtime.createModelFetch(model.id, 'agent')('https://cloud.example/v1/messages', request),
    ).resolves.toMatchObject({ status: 200 });
  } finally {
    await runtime._doStop();
  }
});

test('an account without a plan sees a chat-only plan model without projecting it', async () => {
  const models = [{ ...cloudSnapshot().models[0], available_features: ['chat'] }];
  mockGet.mockImplementation(async (account: string, path: string) => {
    if (path === '/api/v1/account')
      return { ...cloudSnapshot(account).account, entitlements: [], quota_pools: [] };
    if (path === '/v1/models?limit=1000&catalog=full') return { data: models };
    return reply(account, path);
  });
  const { runtime } = await setup();
  try {
    await runtime.refresh();
    expect(runtime.getState()).toMatchObject({
      phase: 'ready',
      account: { entitlements: [] },
      models,
    });
    expect(mockProject.mock.lastCall?.[2]).toEqual([]);
    await expect(
      runtime.createModelFetch('cloud-model', 'agent')('https://cloud.example/v1/messages', {
        method: 'POST',
        body: JSON.stringify({ model: 'cloud-model' }),
      }),
    ).rejects.toMatchObject({ code: 'cloud_subscription_required' });
  } finally {
    await runtime._doStop();
  }
});

describe('default model adoption scheduling', () => {
  const defaultFreeModel: CloudModel = {
    ...cloudSnapshot().models[0],
    id: 'deepseek-free',
    is_free: true,
    is_default: true,
    requires_plan: false,
    standalone: true,
  };

  function mockCatalogWithDefault() {
    mockGet.mockImplementation(async (account: string, path: string) =>
      path === '/v1/models?limit=1000&catalog=full'
        ? { data: [defaultFreeModel] }
        : reply(account, path),
    );
  }

  test('adopts only after an interactive sign-in load and skips subsequent refreshes', async () => {
    mockCatalogWithDefault();
    const { runtime, change } = await setup(null);
    try {
      await jest.advanceTimersByTimeAsync(0);
      expect(mockAdoptDefaultModel).not.toHaveBeenCalled();

      change({ key: 'b', profileId: 'account-a', ...service, justSignedIn: true });
      await jest.advanceTimersByTimeAsync(0);
      expect(mockAdoptDefaultModel).toHaveBeenCalledTimes(1);
      expect(mockAdoptDefaultModel.mock.calls[0]?.[1]).toBe('deepseek-free');
      expect(runtime.getState().phase).toBe('ready');

      await runtime.refresh('manual');
      expect(mockAdoptDefaultModel).toHaveBeenCalledTimes(1);
    } finally {
      await runtime._doStop();
    }
  });

  test.each(['sign-in', 'activation', 'cold-start', 'preserved'] as const)(
    'uses the paid default during %s only when adoption is allowed',
    async (scenario) => {
      const activating = scenario === 'activation' || scenario === 'preserved';
      let paid = !activating;
      const paidModel = { ...cloudSnapshot().models[0]!, is_default: true };
      mockGet.mockImplementation(async (account: string, path: string) => {
        if (path === '/v1/models?limit=1000&catalog=full')
          return { data: [defaultFreeModel, paidModel] };
        if (path === '/api/v1/account') {
          const state = cloudSnapshot(account).account!;
          return { ...state, entitlements: paid ? state.entitlements : [] };
        }
        return reply(account, path);
      });
      const { runtime, change } = await setup(scenario === 'sign-in' ? null : service);
      const switched = jest.fn();
      const unsubscribe = runtime.subscribeDefaultModelSwitch(switched);
      try {
        if (scenario === 'sign-in') {
          change({ key: 'a', profileId: 'account-a', ...service, justSignedIn: true });
        }
        await runtime.refresh();
        if (activating) {
          expect(mockAdoptDefaultModel).not.toHaveBeenCalled();
          if (scenario === 'preserved') mockAdoptDefaultModel.mockResolvedValueOnce(false);
          paid = true;
          await runtime.refresh();
          await jest.advanceTimersByTimeAsync(0);
          expect(mockAdoptDefaultModel.mock.calls[0]?.[3]).toEqual(
            new Set(['cherryai-subscription::deepseek-free']),
          );
        }
        await runtime.refresh();
        if (scenario === 'cold-start') {
          expect(mockAdoptDefaultModel).not.toHaveBeenCalled();
        } else {
          expect(mockAdoptDefaultModel).toHaveBeenCalledTimes(1);
          expect(mockAdoptDefaultModel.mock.calls[0]?.[1]).toBe(paidModel.id);
        }
        if (scenario === 'activation') {
          expect(switched).toHaveBeenCalledTimes(1);
          expect(switched).toHaveBeenCalledWith({
            modelId: paidModel.id,
            modelName: paidModel.display_name,
          });
        } else {
          expect(switched).not.toHaveBeenCalled();
        }
      } finally {
        unsubscribe();
        await runtime._doStop();
      }
    },
  );

  test('completes pending plan-activation adoption when the paid default arrives on a later refresh', async () => {
    let paid = false;
    let catalogHasPaidDefault = false;
    const paidModel = { ...cloudSnapshot().models[0]!, is_default: true };
    mockGet.mockImplementation(async (account: string, path: string) => {
      if (path === '/v1/models?limit=1000&catalog=full') {
        return { data: catalogHasPaidDefault ? [defaultFreeModel, paidModel] : [defaultFreeModel] };
      }
      if (path === '/api/v1/account') {
        const state = cloudSnapshot(account).account!;
        return { ...state, entitlements: paid ? state.entitlements : [] };
      }
      return reply(account, path);
    });
    const { runtime } = await setup(service);
    const switched = jest.fn();
    const unsubscribe = runtime.subscribeDefaultModelSwitch(switched);
    try {
      await runtime.refresh();
      expect(mockAdoptDefaultModel).not.toHaveBeenCalled();

      paid = true;
      await runtime.refresh();
      expect(mockAdoptDefaultModel).not.toHaveBeenCalled();
      expect(switched).not.toHaveBeenCalled();

      catalogHasPaidDefault = true;
      await runtime.refresh();
      await jest.advanceTimersByTimeAsync(0);
      expect(mockAdoptDefaultModel).toHaveBeenCalledTimes(1);
      expect(mockAdoptDefaultModel.mock.calls[0]?.[1]).toBe(paidModel.id);
      expect(switched).toHaveBeenCalledTimes(1);
      expect(switched).toHaveBeenCalledWith({
        modelId: paidModel.id,
        modelName: paidModel.display_name,
      });

      await runtime.refresh();
      expect(mockAdoptDefaultModel).toHaveBeenCalledTimes(1);
    } finally {
      unsubscribe();
      await runtime._doStop();
    }
  });

  test('does not adopt on cold-start session restoration or guest catalog', async () => {
    mockCatalogWithDefault();
    mockClientSignatureHeaders.mockResolvedValue({ 'X-Signature': 'signed' });
    mockPublicRequest.mockResolvedValue({
      data: { data: [{ ...defaultFreeModel, requires_login: false }] },
    });

    const guest = await setup(null);
    try {
      await guest.runtime.refresh();
      expect(mockAdoptDefaultModel).not.toHaveBeenCalled();
    } finally {
      await guest.runtime._doStop();
    }

    const restored = await setup({ ...service, justSignedIn: false });
    try {
      await restored.runtime.refresh();
      expect(mockAdoptDefaultModel).not.toHaveBeenCalled();
    } finally {
      await restored.runtime._doStop();
    }
  });

  test('retries default model adoption if the initial sign-in load failed', async () => {
    let fail = true;
    mockGet.mockImplementation(async (account: string, path: string) => {
      if (fail && path === '/api/v1/account') throw new Error('temporary network error');
      if (path === '/v1/models?limit=1000&catalog=full') return { data: [defaultFreeModel] };
      return reply(account, path);
    });
    const { runtime, change } = await setup(null);
    try {
      await jest.advanceTimersByTimeAsync(0);
      change({ key: 'b', profileId: 'account-a', ...service, justSignedIn: true });
      await jest.advanceTimersByTimeAsync(0);
      expect(runtime.getState().phase).toBe('error');
      expect(mockAdoptDefaultModel).not.toHaveBeenCalled();

      fail = false;
      await runtime.refresh('manual');
      await jest.advanceTimersByTimeAsync(0);
      expect(runtime.getState().phase).toBe('ready');
      expect(mockAdoptDefaultModel).toHaveBeenCalledTimes(1);
      expect(mockAdoptDefaultModel.mock.calls[0]?.[1]).toBe('deepseek-free');
    } finally {
      await runtime._doStop();
    }
  });

  test('logs and swallows adoption failures without breaking sign-in state publication', async () => {
    mockCatalogWithDefault();
    mockAdoptDefaultModel.mockRejectedValueOnce(new Error('SQLite busy'));
    const { runtime, change } = await setup(null);
    try {
      await jest.advanceTimersByTimeAsync(0);
      change({ key: 'b', profileId: 'account-a', ...service, justSignedIn: true });
      await jest.advanceTimersByTimeAsync(0);
      expect(mockAdoptDefaultModel).toHaveBeenCalledTimes(1);
      expect(runtime.getState()).toMatchObject({
        phase: 'ready',
        models: [defaultFreeModel],
      });
    } finally {
      await runtime._doStop();
    }
  });

  test('cancels adoption waiting on backup freeze on identity switch while keeping the incoming adoption', async () => {
    let releaseFreeze: (() => void) | undefined;
    let frozenAccountA = false;
    mockGet.mockImplementation(async (account: string, path: string) =>
      path === '/v1/models?limit=1000&catalog=full'
        ? { data: [defaultFreeModel] }
        : reply(account, path),
    );
    mockProject.mockImplementation(
      async (
        _tx: unknown,
        _origin: string | null,
        models: readonly CloudModel[],
        assertCurrent: () => void,
      ) => {
        assertCurrent();
        if (models.length > 0 && !frozenAccountA) {
          frozenAccountA = true;
          releaseFreeze = storageMutationGate.freeze();
        }
        return [];
      },
    );

    const { runtime, change } = await setup(null);
    try {
      await jest.advanceTimersByTimeAsync(0);
      change({ key: 'a', profileId: 'account-a', ...service, justSignedIn: true });
      await jest.advanceTimersByTimeAsync(0);
      expect(frozenAccountA).toBe(true);
      expect(mockAdoptDefaultModel).not.toHaveBeenCalled();

      change({ key: 'b', profileId: 'account-b', ...service, justSignedIn: true });
      await jest.advanceTimersByTimeAsync(0);
      expect(mockAdoptDefaultModel).not.toHaveBeenCalled();

      releaseFreeze?.();
      releaseFreeze = undefined;
      await jest.advanceTimersByTimeAsync(0);

      expect(mockAdoptDefaultModel).toHaveBeenCalledTimes(1);
      expect(runtime.getState().account?.account.id).toBe('account-b');
    } finally {
      releaseFreeze?.();
      await runtime._doStop();
    }
  });

  test('consumes pendingDefaultAdoption when the sign-in catalog has no eligible default model', async () => {
    let includeDefault = false;
    mockGet.mockImplementation(async (account: string, path: string) =>
      path === '/v1/models?limit=1000&catalog=full'
        ? { data: [includeDefault ? defaultFreeModel : cloudSnapshot().models[0]!] }
        : reply(account, path),
    );
    const { runtime, change } = await setup(null);
    try {
      await jest.advanceTimersByTimeAsync(0);
      change({ key: 'a', profileId: 'account-a', ...service, justSignedIn: true });
      await jest.advanceTimersByTimeAsync(0);
      expect(mockAdoptDefaultModel).not.toHaveBeenCalled();

      includeDefault = true;
      await runtime.refresh('manual');
      expect(mockAdoptDefaultModel).not.toHaveBeenCalled();
    } finally {
      await runtime._doStop();
    }
  });
});

test('retries Relay admission before PostReady and while the account is restoring', async () => {
  const audience = 'https://cherry-studio-relay.cherryai.com';
  const { runtime, source, change } = await setup(null, false);
  const accessChanged = jest.fn();
  const unsubscribe = runtime.subscribeRelayAccess(accessChanged);
  try {
    await expect(runtime.getRelayGrant(audience)).rejects.toMatchObject({
      reason: 'relay-unavailable',
      retryable: true,
    });
    source.isRestoring.mockReturnValue(true);
    await runtime._doAllReady();
    expect(accessChanged).toHaveBeenCalled();
    await expect(runtime.getRelayGrant(audience)).rejects.toMatchObject({
      reason: 'relay-unavailable',
      retryable: true,
    });
    source.isRestoring.mockReturnValue(false);
    await expect(runtime.getRelayGrant(audience)).rejects.toMatchObject({
      reason: 'relay-sign-in-required',
      retryable: false,
    });
    accessChanged.mockClear();
    change({ key: 'restored', profileId: 'account-a', apiOrigin: 'https://cloud.cherryai.com' });
    expect(accessChanged).toHaveBeenCalled();
    mockGetRelayGrant.mockResolvedValueOnce({ value: 'restored.signature' });
    await expect(runtime.getRelayGrant(audience)).resolves.toMatchObject({
      value: 'restored.signature',
    });
  } finally {
    unsubscribe();
    await runtime._doStop();
  }
});

test('keeps Relay admission retryable until the identity supplies a Cloud origin', async () => {
  const audience = 'https://cherry-studio-relay.cherryai.com';
  const { runtime, change } = await setup({});
  try {
    // Let the initial directory refresh settle first.
    await runtime.refresh().catch(() => {});
    await expect(runtime.getRelayGrant(audience)).rejects.toMatchObject({
      reason: 'relay-unavailable',
      retryable: true,
    });
    expect(mockGetRelayGrant).not.toHaveBeenCalled();
    change({ key: 'configured', profileId: 'account-a', apiOrigin: 'https://cloud.cherryai.com' });
    mockGetRelayGrant.mockResolvedValueOnce({ value: 'configured.signature' });
    await expect(runtime.getRelayGrant(audience)).resolves.toMatchObject({
      value: 'configured.signature',
    });
    expect(mockGetRelayGrant).toHaveBeenCalledWith(
      'https://cloud.cherryai.com',
      audience,
      undefined,
    );
  } finally {
    await runtime._doStop();
  }
});

test('notifies Relay consumers on recovery without retriggering healthy directory refreshes', async () => {
  const { runtime } = await setup({ apiOrigin: 'https://cloud.cherryai.com' });
  const accessChanged = jest.fn();
  const unsubscribe = runtime.subscribeRelayAccess(accessChanged);
  try {
    await runtime.refresh();
    accessChanged.mockClear();
    await runtime.refresh();
    expect(accessChanged).not.toHaveBeenCalled();
    mockGet.mockRejectedValueOnce(new Error('Temporary outage'));
    await runtime.refresh().catch(() => {});
    await runtime.refresh();
    expect(accessChanged).toHaveBeenCalledTimes(1);
  } finally {
    unsubscribe();
    await runtime._doStop();
  }
});

test('coalesces billing method reads and upgrades a legacy session once per identity', async () => {
  let releaseRead!: (value: CloudBillingMethods) => void;
  const firstRead = new Promise<CloudBillingMethods>((resolve) => {
    releaseRead = resolve;
  });
  let billingReads = 0;
  mockGet.mockImplementation(async (account: string, path: string) => {
    if (path !== billingPath) return reply(account, path);
    billingReads++;
    if (billingReads === 1) return firstRead;
    if (billingReads === 2) return billingMethods;
    return { ...billingMethods, channel_status: 'legacy' };
  });
  const { runtime, change } = await setup(service, true, 'production-apk');
  try {
    const initial = runtime.refreshBillingMethods();
    const concurrent = runtime.refreshBillingMethods('if-stale');
    expect(runtime.getState()).toMatchObject({
      distributionChannel: 'production-apk',
      billing: { phase: 'loading' },
    });
    releaseRead({ ...billingMethods, channel_status: 'legacy' });
    await Promise.all([initial, concurrent]);
    expect(runtime.getState().billing).toEqual({ phase: 'ready', data: billingMethods });
    expect(mockReenter).toHaveBeenCalledTimes(1);
    expect(billingReads).toBe(2);

    await runtime.refreshBillingMethods('if-stale');
    expect(billingReads).toBe(2);
    await runtime.refreshBillingMethods('manual');
    expect(mockReenter).toHaveBeenCalledTimes(1);
    expect(runtime.getState().billing).toMatchObject({
      phase: 'ready',
      data: { channel_status: 'legacy' },
    });

    change({ key: 'b', profileId: 'account-b', ...service });
    await runtime.refreshBillingMethods();
    expect(mockReenter).toHaveBeenCalledTimes(2);
    change(null);
    expect(runtime.getState().billing).toBeUndefined();
    expect(runtime.getState().distributionChannel).toBe('production-apk');
  } finally {
    releaseRead(billingMethods);
    await runtime._doStop();
  }
});

test('fetches billing methods without publishing another snapshot for unchanged data', async () => {
  const { runtime } = await setup(service, true, 'production-apk');
  const onChange = jest.fn();
  const unsubscribe = runtime.subscribe(onChange);
  try {
    await jest.advanceTimersByTimeAsync(0);
    await runtime.refreshBillingMethods();
    const initial = runtime.getState();
    expect(initial.billing).toEqual({ phase: 'ready', data: billingMethods });
    onChange.mockClear();

    await runtime.refreshBillingMethods('manual');
    expect(mockGet.mock.calls.filter(([, path]) => path === billingPath)).toHaveLength(2);
    expect(runtime.getState()).toBe(initial);
    expect(onChange).not.toHaveBeenCalled();
  } finally {
    unsubscribe();
    await runtime._doStop();
  }
});

test('preserves distributionChannel while signed out and auto-refreshes Play billing on cold start', async () => {
  mockClientSignatureHeaders.mockResolvedValue({ 'X-Signature': 'signed' });
  mockPublicRequest.mockResolvedValue({ data: { data: [] } });
  let billingReads = 0;
  mockGet.mockImplementation(async (account: string, path: string) => {
    if (path === billingPath) {
      billingReads++;
      return billingMethods;
    }
    return reply(account, path);
  });

  const playSetup = await setup(null, true, 'production-google-play');
  try {
    await jest.advanceTimersByTimeAsync(0);
    expect(playSetup.runtime.getState()).toMatchObject({
      phase: 'signed_out',
      distributionChannel: 'production-google-play',
    });

    await playSetup.runtime.refresh();
    expect(playSetup.runtime.getState()).toMatchObject({
      phase: 'signed_out',
      guestCatalog: 'ready',
      distributionChannel: 'production-google-play',
    });

    playSetup.change({ key: 'a', profileId: 'account-a', ...service, justSignedIn: false });
    await jest.advanceTimersByTimeAsync(0);
    expect(billingReads).toBe(1);

    playSetup.change(null);
    expect(playSetup.runtime.getState().billing).toBeUndefined();
    expect(playSetup.runtime.getState()).toMatchObject({
      phase: 'signed_out',
      distributionChannel: 'production-google-play',
    });
  } finally {
    await playSetup.runtime._doStop();
  }

  billingReads = 0;
  const apkSetup = await setup({ ...service, justSignedIn: false }, true, 'production-apk');
  try {
    await jest.advanceTimersByTimeAsync(0);
    expect(billingReads).toBe(0);
  } finally {
    await apkSetup.runtime._doStop();
  }
});

test.each(['404', 'missing channel status', 'missing purchase flag', 'missing methods'])(
  'treats billing methods as unsupported for %s',
  async (failure) => {
    mockGet.mockImplementation(async (account: string, path: string) => {
      if (path !== billingPath) return reply(account, path);
      if (failure === '404') throw new HttpError('Not available', { kind: 'http', status: 404 });
      return {
        ...billingMethods,
        ...(failure === 'missing channel status' && { channel_status: undefined }),
        ...(failure === 'missing purchase flag' && { new_purchase_available: undefined }),
        ...(failure === 'missing methods' && { payment_methods: undefined }),
      };
    });
    const { runtime } = await setup(service, true, 'production-apk');
    try {
      await runtime.refresh();
      await runtime.refreshBillingMethods();
      expect(runtime.getState()).toMatchObject({
        phase: 'ready',
        billing: { phase: 'unsupported' },
      });
    } finally {
      await runtime._doStop();
    }
  },
);

test('reports billing session errors, closes purchases and keeps confirmed account data', async () => {
  const { runtime } = await setup(service, true, 'production-apk');
  try {
    await runtime.refresh();
    await runtime.refreshBillingMethods();
    const account = runtime.getState().account;
    expect(account).not.toBeNull();
    mockGet.mockImplementation(async (id: string, path: string) => {
      if (path === billingPath)
        throw new HttpError('Session expired', {
          kind: 'http',
          status: 401,
          code: 'SESSION_EXPIRED',
          requestId: 'request-1',
        });
      return reply(id, path);
    });
    await runtime.refreshBillingMethods('background');
    expect(runtime.getState()).toMatchObject({
      account,
      phase: 'ready',
      billing: { phase: 'ready' },
    });
    await jest.advanceTimersByTimeAsync(31_000);
    await runtime.refreshBillingMethods('background');
    expect(runtime.getState()).toMatchObject({
      account,
      phase: 'error',
      accountIssue: 'reauth_required',
      billing: { phase: 'error', code: 'SESSION_EXPIRED', requestId: 'request-1' },
    });
  } finally {
    await runtime._doStop();
  }
});

test('loading billing methods does not block account refresh and late methods cannot survive sign-out', async () => {
  let complete!: (value: CloudBillingMethods) => void;
  const held = new Promise<CloudBillingMethods>((resolve) => {
    complete = resolve;
  });
  mockGet.mockImplementation(async (id: string, path: string) =>
    path === billingPath ? held : reply(id, path),
  );
  mockPublicRequest.mockResolvedValue({ data: { data: [] } });
  const { runtime, change } = await setup(service, true, 'production-apk');
  try {
    await runtime.refresh();
    const read = runtime.refreshBillingMethods();
    expect(runtime.getState()).toMatchObject({ phase: 'ready', billing: { phase: 'loading' } });
    change(null);
    complete(billingMethods);
    await read;
    expect(runtime.getState()).toMatchObject({ phase: 'signed_out', account: null });
    expect(runtime.getState().billing).toBeUndefined();
    expect(runtime.getState().distributionChannel).toBe('production-apk');
  } finally {
    complete(billingMethods);
    await runtime._doStop();
  }
});

test('sends the optional web checkout plan and rejects non-HTTPS checkout URLs', async () => {
  const { runtime } = await setup(service, true, 'production-apk');
  const response = {
    url: 'https://checkout.example.com/?app_checkout=fixture%2f#return',
    provider: 'alipay',
  };
  mockPostJson
    .mockResolvedValueOnce(response)
    .mockResolvedValueOnce(response)
    .mockResolvedValueOnce({ ...response, url: 'http://checkout.example.com/' });
  try {
    await expect(runtime.createWebCheckout('plus')).resolves.toEqual(response);
    await expect(runtime.createWebCheckout()).resolves.toEqual(response);
    await expect(runtime.createWebCheckout('plus')).rejects.toThrow();
    expect(mockPostJson).toHaveBeenNthCalledWith(
      1,
      checkoutPath,
      { plan_id: 'plus' },
      { logPath: checkoutPath },
    );
    expect(mockPostJson).toHaveBeenNthCalledWith(2, checkoutPath, {}, { logPath: checkoutPath });
  } finally {
    await runtime._doStop();
  }
});

test.each([404, 409])(
  'refreshes billing after a web checkout refusal with HTTP %d',
  async (status) => {
    const { runtime } = await setup(service, true, 'production-apk');
    try {
      await runtime.refresh();
      await runtime.refreshBillingMethods();
      mockGet.mockClear();
      mockGet.mockImplementation(async (id: string, path: string) =>
        path === billingPath
          ? { ...billingMethods, new_purchase_available: false }
          : reply(id, path),
      );
      const failure = new HttpError('Unavailable', {
        kind: 'http',
        status,
        code: 'PAYMENT_METHOD_UNAVAILABLE',
      });
      mockPostJson.mockRejectedValueOnce(failure);
      await expect(runtime.createWebCheckout('plus')).rejects.toBe(failure);
      await jest.advanceTimersByTimeAsync(0);
      expect(mockGet).toHaveBeenCalledWith('account-a', billingPath, service.apiOrigin);
      expect(runtime.getState().billing).toMatchObject({
        phase: 'ready',
        data: { new_purchase_available: false },
      });
    } finally {
      await runtime._doStop();
    }
  },
);

test('associates and verifies store purchases, refreshing account, plans, models and methods for an active result', async () => {
  const { runtime } = await setup(service, true, 'production-google-play');
  const associate = '/api/v1/account/billing/store/associate';
  const verify = '/api/v1/account/billing/store/verify';
  try {
    await runtime.refresh();
    await runtime.refreshBillingMethods();
    mockGet.mockClear();
    mockPostJson
      .mockResolvedValueOnce({ account_token: 'store-fixture' })
      .mockResolvedValueOnce({ plan_id: 'plus', status: 'waiting_for_provider', expires_at: null })
      .mockResolvedValueOnce({ plan_id: 'plus', status: 'active', expires_at: null });
    await expect(runtime.associateStoreAccount('google_play')).resolves.toEqual({
      account_token: 'store-fixture',
    });
    expect(mockPostJson).toHaveBeenCalledWith(
      associate,
      { provider: 'google_play' },
      { logPath: associate },
    );
    await expect(
      runtime.verifyStorePurchase({
        provider: 'google_play',
        purchaseReference: 'reference-fixture',
        intent: 'restore',
      }),
    ).resolves.toEqual({ plan_id: 'plus', status: 'waiting_for_provider', expires_at: undefined });
    expect(mockPostJson).toHaveBeenCalledWith(
      verify,
      { provider: 'google_play', purchase_reference: 'reference-fixture', intent: 'restore' },
      { logPath: verify },
    );
    expect(mockGet).not.toHaveBeenCalled();
    await expect(
      runtime.verifyStorePurchase({
        provider: 'google_play',
        purchaseReference: 'reference-fixture',
        intent: 'purchase',
      }),
    ).resolves.toEqual({ plan_id: 'plus', status: 'active', expires_at: undefined });
    expect(mockGet.mock.calls.map(([, path]) => path)).toEqual(
      expect.arrayContaining([
        '/api/v1/account',
        '/api/v1/account/plans',
        '/v1/models?limit=1000&catalog=full',
        billingPath,
      ]),
    );
    mockGet.mockClear();
    await runtime.reenterSession();
    expect(mockReenter).toHaveBeenCalledTimes(1);
    expect(mockGet.mock.calls.map(([, path]) => path)).toEqual(
      expect.arrayContaining(['/api/v1/account', billingPath]),
    );

    mockGet.mockClear();
    const unavailable = new HttpError('Store unavailable', {
      kind: 'http',
      status: 404,
      code: 'STORE_PROVIDER_UNAVAILABLE',
    });
    mockPostJson.mockRejectedValueOnce(unavailable);
    await expect(runtime.associateStoreAccount('google_play')).rejects.toBe(unavailable);
    await jest.advanceTimersByTimeAsync(0);
    expect(mockGet).toHaveBeenCalledWith('account-a', billingPath, service.apiOrigin);
  } finally {
    await runtime._doStop();
  }
});

test('warms billing methods once on interactive sign-in without touching cold-start refreshes', async () => {
  const { runtime, change } = await setup(null);
  try {
    await jest.advanceTimersByTimeAsync(0);
    expect(mockGet).not.toHaveBeenCalledWith('account-a', billingPath, service.apiOrigin);

    change({ key: 'b', profileId: 'account-a', ...service, justSignedIn: true });
    await jest.advanceTimersByTimeAsync(0);
    expect(mockGet.mock.calls.filter(([, path]) => path === billingPath)).toHaveLength(1);

    await runtime.refresh('manual');
    expect(mockGet.mock.calls.filter(([, path]) => path === billingPath)).toHaveLength(1);
  } finally {
    await runtime._doStop();
  }
});

const alipayPath = '/api/v1/account/billing/alipay';
const alipayPurchase = {
  purchase_id: 'purchase/id',
  status: 'awaiting_payment',
  alipay_launch_link: 'alipays://pay?a=%2f',
  link_status: 'available',
  can_cancel: true,
};
const alipayQuote = {
  first_cycle_amount_fen: 4990,
  recurring_amount_fen: 6900,
  quote_version: 'quote-1',
  offer_type: 'introductory',
  agreement_documents: { service_terms_url: 'http://localhost:8000/terms' },
};
const alipayInput = {
  planId: 'plus',
  quoteVersion: 'quote-1',
  offerType: 'introductory',
  flowId: 'C087CBBC-6D64-422B-9CF3-52089D3C1D0B',
} as const;

test('signs the quote using its encoded query and passes a query-free diagnostic path', async () => {
  const { runtime } = await setup(service, true, 'production-apk');
  try {
    await runtime.refresh();
    mockGet.mockResolvedValueOnce(alipayQuote);
    await expect(runtime.getAlipayQuote('plan a/+', alipayInput.flowId)).resolves.toMatchObject(
      alipayQuote,
    );
    expect(mockGet).toHaveBeenLastCalledWith(
      'account-a',
      `${alipayPath}/quote?plan_id=plan+a%2F%2B&flow_id=${alipayInput.flowId.toLowerCase()}`,
      service.apiOrigin,
      { logPath: `${alipayPath}/quote` },
    );
  } finally {
    await runtime._doStop();
  }
});

test('submits exactly the quoted offer and follows signed purchase routes', async () => {
  const { runtime } = await setup(service, true, 'production-apk');
  try {
    await runtime.refresh();
    mockPostJson.mockResolvedValueOnce({ purchase: alipayPurchase });
    await expect(runtime.createAlipayPurchase(alipayInput)).resolves.toMatchObject(alipayPurchase);
    expect(mockPostJson).toHaveBeenCalledWith(
      `${alipayPath}/purchases`,
      {
        plan_id: 'plus',
        offer_type: 'introductory',
        quote_version: 'quote-1',
        flow_id: alipayInput.flowId.toLowerCase(),
      },
      { logPath: `${alipayPath}/purchases` },
    );
    mockGet.mockResolvedValueOnce({ purchase: alipayPurchase });
    await expect(runtime.getAlipayPurchase(alipayPurchase.purchase_id)).resolves.toMatchObject(
      alipayPurchase,
    );
    expect(mockGet).toHaveBeenLastCalledWith(
      'account-a',
      `${alipayPath}/purchases/purchase%2Fid`,
      service.apiOrigin,
      {
        logPath: `${alipayPath}/purchases/[purchase-id]`,
      },
    );
    const checkedPurchase = {
      ...alipayPurchase,
      offer_type: 'regular',
      first_cycle_amount_fen: 1990,
      recurring_amount_fen: 1990,
      support_required: true,
    };
    mockPostEmpty
      .mockResolvedValueOnce({ purchase: checkedPurchase })
      .mockResolvedValue({ purchase: alipayPurchase });
    await expect(runtime.checkAlipayPurchase(alipayPurchase.purchase_id)).resolves.toMatchObject(
      checkedPurchase,
    );
    await runtime.refreshAlipayPurchase(alipayPurchase.purchase_id);
    await runtime.cancelAlipayPurchase(alipayPurchase.purchase_id);
    expect(mockPostEmpty.mock.calls).toEqual(
      ['check', 'refresh', 'cancel'].map((action) => [
        'account-a',
        `${alipayPath}/purchases/purchase%2Fid/${action}`,
        service.apiOrigin,
        { logPath: `${alipayPath}/purchases/[purchase-id]/${action}` },
      ]),
    );
    mockGet.mockResolvedValueOnce({
      purchase: {
        ...alipayPurchase,
        offer_type: '',
        first_cycle_amount_fen: null,
        recurring_amount_fen: -1,
      },
    });
    const parsedGet = await runtime.getAlipayPurchase(alipayPurchase.purchase_id);
    expect(parsedGet.offer_type).toBeUndefined();
    expect(parsedGet.first_cycle_amount_fen).toBeUndefined();
    expect(parsedGet.recurring_amount_fen).toBeUndefined();

    mockPostEmpty.mockResolvedValueOnce({
      purchase: {
        ...alipayPurchase,
        offer_type: 'unknown_offer',
        first_cycle_amount_fen: null,
        recurring_amount_fen: null,
      },
    });
    const parsedCheck = await runtime.checkAlipayPurchase(alipayPurchase.purchase_id);
    expect(parsedCheck.offer_type).toBeUndefined();
    expect(parsedCheck.first_cycle_amount_fen).toBeUndefined();
    expect(parsedCheck.recurring_amount_fen).toBeUndefined();
  } finally {
    await runtime._doStop();
  }
});

test('refreshes Cloud on paid purchase results and leaves successful quotes read-only', async () => {
  const { runtime } = await setup(service, true, 'production-apk');
  try {
    await runtime.refresh();
    const paid = { purchase: { ...alipayPurchase, status: 'paid' } };
    const refresh = jest.spyOn(runtime, 'refreshProvider').mockResolvedValue(undefined);
    mockPostJson.mockResolvedValueOnce(paid);
    mockPostEmpty.mockResolvedValue(paid);
    mockGet.mockResolvedValueOnce(paid).mockResolvedValueOnce(alipayQuote);
    await runtime.createAlipayPurchase(alipayInput);
    await runtime.checkAlipayPurchase('purchase');
    await runtime.refreshAlipayPurchase('purchase');
    await runtime.cancelAlipayPurchase('purchase');
    await runtime.getAlipayPurchase('purchase');
    await runtime.getAlipayQuote('plus');
    expect(refresh).toHaveBeenCalledTimes(5);
  } finally {
    await runtime._doStop();
  }
});

test.each([
  ['quote', 401, 'REAUTH_REQUIRED', undefined, 'auth'],
  ['quote', 404, 'ALIPAY_CHECKOUT_UNAVAILABLE', undefined, 'methods'],
  ['purchase', 404, 'PAYMENT_METHOD_UNAVAILABLE', undefined, 'methods'],
  ['quote', 404, 'ALIPAY_PLAN_NOT_PURCHASABLE', undefined, 'refresh'],
  ['purchase', 409, 'ALIPAY_PURCHASE_CONFLICT', 'entitlement_active', 'none'],
  ['quote', 409, 'ALIPAY_PURCHASE_CONFLICT', 'active_subscription', 'none'],
  ['quote', 409, 'ALIPAY_PURCHASE_CONFLICT', 'paid_period_active', 'none'],
  ['quote', 409, 'ALIPAY_PURCHASE_CONFLICT', undefined, 'none'],
  ['purchase', 409, 'ALIPAY_PURCHASE_NOT_REFRESHABLE', undefined, 'none'],
  ['purchase', 409, 'ALIPAY_PURCHASE_NOT_CANCELLABLE', undefined, 'none'],
  ['purchase', 409, 'ALIPAY_CONTACT_REQUIRED', undefined, 'none'],
] as const)(
  'handles %s %d %s and preserves unrelated billing state',
  async (route, status, code, reason, effect) => {
    const { runtime } = await setup(service, true, 'production-apk');
    try {
      await runtime.refresh();
      await runtime.refreshBillingMethods();
      const originalBilling = runtime.getState().billing;
      const refreshMethods = jest
        .spyOn(runtime, 'refreshBillingMethods')
        .mockResolvedValue(undefined);
      const refresh = jest.spyOn(runtime, 'refresh').mockResolvedValue(undefined);
      const refreshProvider = jest.spyOn(runtime, 'refreshProvider').mockResolvedValue(undefined);
      const purchase_id = code === 'ALIPAY_PURCHASE_CONFLICT' ? 'existing-order' : undefined;
      const decoded = decodeCloudControlPlaneError({
        data: { error: { code, reason, purchase_id } },
        headers: {},
        status,
      });
      const error = new HttpError(decoded?.message ?? 'Cloud request failed', {
        status,
        ...decoded,
        kind: 'http',
      });
      (route === 'quote' ? mockGet : mockPostJson).mockRejectedValueOnce(error);
      await expect(
        route === 'quote'
          ? runtime.getAlipayQuote('plus')
          : runtime.createAlipayPurchase(alipayInput),
      ).rejects.toBe(error);
      if (purchase_id) expect(error.details).toMatchObject({ purchase_id });
      expect(refreshMethods).toHaveBeenCalledTimes(effect === 'methods' ? 1 : 0);
      expect(refresh).toHaveBeenCalledTimes(effect === 'refresh' ? 1 : 0);
      expect(refreshProvider).not.toHaveBeenCalled();
      if (effect === 'auth') {
        expect(runtime.getState()).toMatchObject({
          accountIssue: 'reauth_required',
          billing: { phase: 'error', code },
        });
      } else {
        expect(runtime.getState().billing).toBe(originalBilling);
      }
    } finally {
      await runtime._doStop();
    }
  },
);

test('publishes only the current signed-in identity’s validated origin', async () => {
  const { runtime, change } = await setup(
    { apiOrigin: 'https://CLOUD.EXAMPLE:443/' },
    true,
    'production-apk',
  );
  try {
    expect(runtime.getState().apiOrigin).toBe(service.apiOrigin);
    await runtime.refresh();
    expect(runtime.getState()).toMatchObject({ phase: 'ready', apiOrigin: service.apiOrigin });
    change({ key: 'a', profileId: 'account-a', ...replacementService });
    expect(runtime.getState()).toMatchObject({
      phase: 'loading',
      apiOrigin: replacementService.apiOrigin,
    });
    change(null);
    expect(runtime.getState()).not.toHaveProperty('apiOrigin');
  } finally {
    await runtime._doStop();
  }
});

test('emits redacted schema diagnostics when Alipay quote or purchase payloads fail validation', async () => {
  const logs: LogRecord[] = [];
  const uninstall = installLogWriter((record) => logs.push(record));
  const { runtime } = await setup(service, true, 'production-apk');
  try {
    await runtime.refresh();

    mockGet.mockResolvedValueOnce({ unexpected: 'secret-quote-payload' });
    await expect(runtime.getAlipayQuote('plus')).rejects.toThrow();
    const quoteLog = logs.at(-1);
    expect(quoteLog).toBeDefined();
    expect(projectDiagnosticLog(quoteLog!)).toMatchObject({
      message: 'Alipay checkout failed',
      module: 'CloudRuntime',
      facts: {
        serviceName: 'CloudRuntime',
        operation: 'alipay.quote',
        phase: 'parse_response',
        reasonCode: 'invalid_response_schema',
      },
    });
    expect(JSON.stringify(projectDiagnosticLog(quoteLog!))).not.toContain('secret-quote-payload');

    mockPostJson.mockResolvedValueOnce({ purchase_id: 'secret-unwrapped-purchase' });
    await expect(runtime.createAlipayPurchase(alipayInput)).rejects.toThrow();
    const purchaseLog = logs.at(-1);
    expect(purchaseLog).toBeDefined();
    expect(projectDiagnosticLog(purchaseLog!)).toMatchObject({
      message: 'Alipay checkout failed',
      module: 'CloudRuntime',
      facts: {
        serviceName: 'CloudRuntime',
        operation: 'alipay.purchase',
        phase: 'parse_response',
        reasonCode: 'invalid_response_schema',
      },
    });
    expect(JSON.stringify(projectDiagnosticLog(purchaseLog!))).not.toContain(
      'secret-unwrapped-purchase',
    );
  } finally {
    uninstall();
    await runtime._doStop();
  }
});

const wechatPath = '/api/v1/account/billing/wechat';
const wechatPurchase = {
  id: 'wx-purchase/id',
  plan_id: 'plus',
  plan_name: 'Cherry Plus',
  status: 'awaiting_sign',
  trade_type: 'APP_ENTRUST',
  amount_fen: 4990,
  first_cycle_amount_fen: 4990,
  recurring_amount_fen: 6900,
  offer_type: 'introductory',
  quote_version: 'wx-quote-1',
  agreement_url: 'https://example.test/legal/wechat-auto-renew',
  signed: false,
  can_cancel: true,
  can_refresh: true,
  app_entrust: {
    appid: 'wxb1a6c820ef28b26b',
    pre_entrustweb_id: 'pre-entrust-1',
    miniprogram_username: 'gh_1234567890ab',
    miniprogram_path: 'pages/index/index?pre_entrustweb_id=pre-entrust-1',
    miniprogram_type: 0,
  },
};
const wechatQuote = {
  revision: 3,
  plan_id: 'plus',
  plan_name: 'Cherry Plus',
  amount_fen: 4990,
  first_cycle_amount_fen: 4990,
  recurring_amount_fen: 6900,
  quote_version: 'wx-quote-1',
  offer_type: 'introductory',
  agreement_url: 'https://example.test/legal/wechat-auto-renew',
};
const wechatInput = {
  planId: 'plus',
  revision: 3,
  amountFen: 4990,
  quoteVersion: 'wx-quote-1',
  offerType: 'introductory',
  agreementUrl: 'https://example.test/legal/wechat-auto-renew',
} as const;

test('signs WeChat quote and purchase routes with redacted diagnostic paths', async () => {
  const { runtime } = await setup(service, true, 'production-apk');
  try {
    await runtime.refresh();
    mockGet.mockResolvedValueOnce(wechatQuote);
    await expect(
      runtime.getWechatQuote('plan a/+', 'C087CBBC-6D64-422B-9CF3-52089D3C1D0B'),
    ).resolves.toMatchObject(wechatQuote);
    expect(mockGet).toHaveBeenLastCalledWith(
      'account-a',
      `${wechatPath}/quote?plan_id=plan+a%2F%2B`,
      service.apiOrigin,
      { logPath: `${wechatPath}/quote` },
    );

    mockPostJson.mockResolvedValueOnce(wechatPurchase);
    await expect(runtime.createWechatPurchase(wechatInput)).resolves.toMatchObject(wechatPurchase);
    expect(mockPostJson).toHaveBeenCalledWith(
      `${wechatPath}/purchases`,
      {
        plan_id: 'plus',
        revision: 3,
        amount_fen: 4990,
        offer_type: 'introductory',
        quote_version: 'wx-quote-1',
        agreement_url: 'https://example.test/legal/wechat-auto-renew',
        checkout_mode: 'app_entrust',
      },
      { logPath: `${wechatPath}/purchases` },
    );

    mockGet.mockResolvedValueOnce(wechatPurchase);
    await expect(runtime.getWechatPurchase(wechatPurchase.id)).resolves.toMatchObject(
      wechatPurchase,
    );
    expect(mockGet).toHaveBeenLastCalledWith(
      'account-a',
      `${wechatPath}/purchases/wx-purchase%2Fid`,
      service.apiOrigin,
      { logPath: `${wechatPath}/purchases/[purchase-id]` },
    );

    mockPostEmpty.mockResolvedValueOnce(wechatPurchase);
    await runtime.checkWechatPurchase(wechatPurchase.id);
    expect(mockPostEmpty).toHaveBeenCalledWith(
      'account-a',
      `${wechatPath}/purchases/wx-purchase%2Fid/check`,
      service.apiOrigin,
      { logPath: `${wechatPath}/purchases/[purchase-id]/check` },
    );

    mockPostEmpty.mockResolvedValueOnce(wechatPurchase);
    await runtime.refreshWechatPurchase(wechatPurchase.id);
    expect(mockPostEmpty).toHaveBeenLastCalledWith(
      'account-a',
      `${wechatPath}/purchases/wx-purchase%2Fid/refresh`,
      service.apiOrigin,
      { logPath: `${wechatPath}/purchases/[purchase-id]/refresh` },
    );

    mockPostEmpty.mockResolvedValueOnce({ ...wechatPurchase, status: 'failed', ended: true });
    await expect(runtime.cancelWechatPurchase(wechatPurchase.id)).resolves.toMatchObject({
      status: 'failed',
      ended: true,
    });
    expect(mockPostEmpty).toHaveBeenLastCalledWith(
      'account-a',
      `${wechatPath}/purchases/wx-purchase%2Fid/cancel`,
      service.apiOrigin,
      { logPath: `${wechatPath}/purchases/[purchase-id]/cancel` },
    );
  } finally {
    await runtime._doStop();
  }
});

test('refreshes Cloud on paid WeChat purchase results and handles WeChat 401/404 side effects', async () => {
  const { runtime } = await setup(service, true, 'production-apk');
  try {
    await runtime.refresh();
    await runtime.refreshBillingMethods();
    const paid = { ...wechatPurchase, status: 'paid' };
    const refreshProvider = jest.spyOn(runtime, 'refreshProvider').mockResolvedValue(undefined);
    mockPostJson.mockResolvedValueOnce(paid);
    mockPostEmpty.mockResolvedValueOnce(paid);
    await runtime.createWechatPurchase(wechatInput);
    await runtime.checkWechatPurchase('wx-purchase');
    expect(refreshProvider).toHaveBeenCalledTimes(2);

    const refreshMethods = jest
      .spyOn(runtime, 'refreshBillingMethods')
      .mockResolvedValue(undefined);
    const refresh = jest.spyOn(runtime, 'refresh').mockResolvedValue(undefined);

    for (const [status, code] of [
      [404, 'WECHAT_CHECKOUT_UNAVAILABLE'],
      [404, 'WECHAT_PLAN_NOT_PURCHASABLE'],
      [401, 'REAUTH_REQUIRED'],
    ] as const) {
      const decoded = decodeCloudControlPlaneError({
        data: { error: { code } },
        headers: {},
        status,
      });
      const error = new HttpError(decoded?.message ?? 'Cloud request failed', {
        status,
        ...decoded,
        kind: 'http',
      });
      mockGet.mockRejectedValueOnce(error);
      await expect(runtime.getWechatQuote('plus')).rejects.toBe(error);
    }

    expect(refreshMethods).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(runtime.getState()).toMatchObject({
      accountIssue: 'reauth_required',
      billing: { phase: 'error', code: 'REAUTH_REQUIRED' },
    });
  } finally {
    await runtime._doStop();
  }
});

test('emits redacted schema diagnostics when WeChat quote or purchase payloads fail validation', async () => {
  const logs: LogRecord[] = [];
  const uninstall = installLogWriter((record) => logs.push(record));
  const { runtime } = await setup(service, true, 'production-apk');
  try {
    await runtime.refresh();

    mockGet.mockResolvedValueOnce({ unexpected: 'secret-wechat-quote' });
    await expect(runtime.getWechatQuote('plus')).rejects.toThrow();
    const quoteLog = logs.at(-1);
    expect(quoteLog).toBeDefined();
    expect(projectDiagnosticLog(quoteLog!)).toMatchObject({
      message: 'WeChat Pay checkout failed',
      module: 'CloudRuntime',
      facts: {
        serviceName: 'CloudRuntime',
        operation: 'wechat.quote',
        phase: 'parse_response',
        reasonCode: 'invalid_response_schema',
      },
    });
    expect(JSON.stringify(projectDiagnosticLog(quoteLog!))).not.toContain('secret-wechat-quote');

    mockPostJson.mockResolvedValueOnce({ id: 'secret-wechat-purchase' });
    await expect(runtime.createWechatPurchase(wechatInput)).rejects.toThrow();
    const purchaseLog = logs.at(-1);
    expect(purchaseLog).toBeDefined();
    expect(projectDiagnosticLog(purchaseLog!)).toMatchObject({
      message: 'WeChat Pay checkout failed',
      module: 'CloudRuntime',
      facts: {
        serviceName: 'CloudRuntime',
        operation: 'wechat.purchase',
        phase: 'parse_response',
        reasonCode: 'invalid_response_schema',
      },
    });
    expect(JSON.stringify(projectDiagnosticLog(purchaseLog!))).not.toContain(
      'secret-wechat-purchase',
    );
  } finally {
    uninstall();
    await runtime._doStop();
  }
});

describe('auto model policy', () => {
  function enabledAutoPolicy(overrides: Record<string, unknown> = {}) {
    return {
      schema_version: 1,
      enabled: true,
      scope: 'plan',
      plan_id: '11111111-1111-4111-8111-111111111111',
      revision: 4,
      policy_hash: '36e4fbf5f848abe2',
      generated_at: '2026-12-15T12:00:00Z',
      refresh_interval_seconds: 300,
      router_mode: 'policy',
      auto_model: {
        id: 'auto',
        display_name: '默认',
        description: '按当前任务自动选择模型',
        is_default: true,
        is_free: false,
        context_window: 128000,
        max_output_tokens: 8192,
        capabilities: ['function-call', 'reasoning', 'file-input'],
        available_features: ['chat', 'agent'],
      },
      default_profile: 'chat',
      session_stickiness: { mode: 'upgrade_only', reset_on_policy_revision_change: false },
      fallback: {
        max_attempts: 3,
        retry_on_errors: ['timeout', 'upstream_unavailable'],
        only_before_first_token: true,
      },
      profiles: {
        chat: {
          candidates: [
            {
              model_id: 'cloud-model',
              display_name: 'Cloud Model',
              endpoint_type: 'anthropic-messages',
              health: 'healthy',
              is_free: false,
              capabilities: ['function-call', 'reasoning'],
              context_window: 128000,
              max_output_tokens: 8192,
            },
          ],
          fallback_model_ids: ['cloud-model'],
        },
      },
      ...overrides,
    };
  }

  test('uses stable account identity across session revisions and retries a failed withdrawal clear', async () => {
    let policy: unknown = enabledAutoPolicy();
    mockGet.mockImplementation(async (account: string, path: string) =>
      path === '/v1/auto-model/policy' ? policy : reply(account, path),
    );
    const first = await setup(null, false);
    first.change({
      ...service,
      profileId: 'account-a',
      key: 'account-a:1',
      region: 'CN',
      justSignedIn: true,
    });
    await first.runtime._doAllReady();
    await first.runtime.refresh();
    const key = first.runtime.getAutoIdentityKey();
    await first.runtime._doStop();
    const { runtime, change } = await setup({ ...service, region: 'CN' });
    try {
      change({ ...service, profileId: 'account-a', key: 'account-a:0', region: 'CN' });
      await runtime.refresh();
      expect(runtime.getAutoIdentityKey()).toBe(key);
      const epoch = runtime.getAutoModelEpoch();
      policy = enabledAutoPolicy({ policy_hash: 'new-hash' });
      await runtime.refreshAutoPolicy();
      expect(runtime.getAutoModelEpoch()).toBe(epoch);
      mockClearAutoModelChoices.mockClear().mockRejectedValueOnce(new Error('database busy'));
      policy = { enabled: false };
      await runtime.refreshAutoPolicy();
      expect(runtime.getAutoModelEpoch()).toBeGreaterThan(epoch);
      expect(mockClearAutoModelChoices).toHaveBeenCalledTimes(1);
      await runtime.refreshAutoPolicy();
      expect(mockClearAutoModelChoices.mock.calls.map((call) => call[1])).toEqual([key, key]);
      change({ ...service, profileId: 'account-b', key: 'b', region: 'CN' });
      expect(runtime.getAutoIdentityKey()).not.toBe(key);
    } finally {
      await runtime._doStop();
    }
  });

  test.each(['RATE_LIMITED', 'CONCURRENCY_LIMITED', 'upstream'])(
    'keeps signed-in %s cooldown scoped to the original limit',
    async (code) => {
      const upstream = code === 'upstream';
      mockInference.mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { code: upstream ? 'insufficient_quota' : code } }), {
          status: 429,
          headers: { 'retry-after': '60' },
        }),
      );
      const { runtime, change } = await setup();
      try {
        await runtime.refresh();
        const send = (modelId: string) =>
          runtime.createModelFetch(modelId, 'agent')('https://cloud.example/v1/messages', {
            method: 'POST',
            body: JSON.stringify({ model: modelId }),
          });
        for (const id of ['cloud-model', upstream ? 'cloud-model' : 'another']) {
          const error = await send(id).catch((error: unknown) => error);
          expect(error).toMatchObject({
            code: upstream ? 'RATE_LIMITED' : code,
            isUpstreamRateLimit: upstream,
          });
          expect(classifyAutoFallbackError(error)).toMatchObject({
            category: 'rate_limited',
            isGlobalRateLimit: !upstream,
          });
        }
        if (upstream)
          await expect(send('another')).rejects.toMatchObject({ code: 'cloud_unavailable' });
        expect(mockInference).toHaveBeenCalledTimes(1);
        change({ ...service, key: 'b', profileId: 'account-b' });
        await runtime.refresh();
        mockInference.mockResolvedValueOnce(new Response(null, { status: 200 }));
        await expect(send('cloud-model')).resolves.toMatchObject({ status: 200 });
      } finally {
        await runtime._doStop();
      }
    },
  );
  test.each(['INTERNAL_ERROR', 'FUTURE_CHERRY_ERROR'])(
    'prefers Cherry-Error-Code %s over an upstream-looking response',
    async (code) => {
      const { runtime } = await setup();
      try {
        await runtime.refresh();
        mockInference.mockResolvedValueOnce(
          new Response(JSON.stringify({ error: { code: 'UPSTREAM_UNAVAILABLE' } }), {
            status: 500,
            headers: { 'Cherry-Error-Code': code },
          }),
        );
        const error = await runtime
          .createModelFetch('cloud-model', 'agent')('https://cloud.example/v1/messages', {
            method: 'POST',
            body: JSON.stringify({ model: 'cloud-model' }),
          })
          .catch((err: unknown) => err);
        expect(error).toMatchObject({ statusCode: 500, code });
        expect(classifyAutoFallbackError(error).category).toBeNull();
      } finally {
        await runtime._doStop();
      }
    },
  );
  test('revalidates a fresh policy when request admission observes a plan swap and expiry', async () => {
    let plan = 'p1';
    const expiry = Date.now() + 70_000;
    const reads: string[] = [];
    mockGet.mockImplementation(async (account: string, path: string) => {
      if (path === '/v1/auto-model/policy') {
        reads.push(plan);
        if (Date.now() >= expiry) throw new Error('not available');
        return enabledAutoPolicy({ plan_id: plan, policy_hash: plan });
      }
      if (path === '/api/v1/account') {
        const state = cloudSnapshot(account).account!;
        return {
          ...state,
          entitlements: [
            {
              ...state.entitlements[0]!,
              plan_id: plan,
              expires_at: new Date(expiry).toISOString(),
            },
          ],
        };
      }
      return reply(account, path);
    });
    const { runtime } = await setup();
    try {
      await jest.advanceTimersByTimeAsync(0);
      const send = () =>
        runtime.createModelFetch('cloud-model', 'agent')('https://cloud.example/v1/messages', {
          method: 'POST',
          body: JSON.stringify({ model: 'cloud-model' }),
        });
      expect(runtime.getState().autoPolicy).toMatchObject({ plan_id: 'p1' });
      let finishOld!: (value: unknown) => void;
      mockGet.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishOld = resolve;
          }),
      );
      const oldRefresh = runtime.refreshAutoPolicy('manual');
      await jest.advanceTimersByTimeAsync(0);
      plan = 'p2';
      await jest.advanceTimersByTimeAsync(31_000);
      mockInference.mockResolvedValueOnce(new Response(null, { status: 200 }));
      await send();
      await jest.advanceTimersByTimeAsync(0);
      expect(runtime.getState().autoPolicy).toMatchObject({ plan_id: 'p2' });
      finishOld(enabledAutoPolicy({ plan_id: 'p1', policy_hash: 'p1' }));
      await oldRefresh;
      expect(runtime.getState().autoPolicy).toMatchObject({ plan_id: 'p2' });
      await jest.advanceTimersByTimeAsync(40_000);
      await expect(send()).rejects.toMatchObject({ code: 'cloud_subscription_required' });
      await jest.advanceTimersByTimeAsync(0);
      expect(reads).toEqual(['p1', 'p2', 'p2']);
      expect(runtime.getState().autoPolicy).toBeUndefined();
    } finally {
      await runtime._doStop();
    }
  });

  test('loads signed-in auto policy, projects virtual auto model, adopts auto default, and deduplicates by policy_hash', async () => {
    let currentPolicy = enabledAutoPolicy();
    mockGet.mockImplementation(async (account: string, path: string) =>
      path === '/v1/auto-model/policy' ? currentPolicy : reply(account, path),
    );
    const { runtime } = await setup({ ...service, justSignedIn: true });
    try {
      await jest.advanceTimersByTimeAsync(0);
      expect(runtime.getState().autoPolicy).toMatchObject({
        enabled: true,
        policy_hash: '36e4fbf5f848abe2',
      });
      expect(mockProject.mock.calls.at(-1)?.[2]?.[0]).toMatchObject({
        id: 'auto',
        display_name: '默认',
      });
      expect(mockAdoptDefaultModel).toHaveBeenCalledTimes(1);
      expect(mockAdoptDefaultModel.mock.calls[0]?.[1]).toBe('auto');

      mockProject.mockClear();
      await runtime.refresh('if-stale');
      expect(mockProject).not.toHaveBeenCalled();

      await jest.advanceTimersByTimeAsync(301_000);
      await runtime.refresh('if-stale');
      expect(mockProject).not.toHaveBeenCalled();

      currentPolicy = enabledAutoPolicy({
        policy_hash: 'ff1ab731f98de3c0',
        auto_model: {
          ...enabledAutoPolicy().auto_model,
          display_name: 'Auto Pro',
        },
      });
      await runtime.refreshAutoPolicy('manual');
      expect(runtime.getState().autoPolicy).toMatchObject({
        enabled: true,
        policy_hash: 'ff1ab731f98de3c0',
      });
      expect(mockProject).toHaveBeenCalledTimes(1);
    } finally {
      await runtime._doStop();
    }
  });

  test('loads guest auto policy with HMAC signature and projects virtual auto model without adopting guest default', async () => {
    mockClientSignatureHeaders.mockResolvedValue({ 'X-Signature': 'signed' });
    mockPublicRequest.mockImplementation(async ({ path }: { path: string }) => {
      if (path === '/v1/auto-model/policy') {
        return { data: enabledAutoPolicy({ scope: 'global', plan_id: undefined }) };
      }
      return { data: { data: [] } };
    });

    const { runtime, change } = await setup(null);
    try {
      await jest.advanceTimersByTimeAsync(0);
      expect(runtime.getState().guestCatalog).toBe('ready');
      expect(runtime.getState().autoPolicy).toMatchObject({ enabled: true, scope: 'global' });
      expect(mockProject.mock.calls.at(-1)?.[2]?.[0]).toMatchObject({
        id: 'auto',
        display_name: '默认',
      });
      expect(mockAdoptDefaultModel).not.toHaveBeenCalled();
      expect(mockClientSignatureHeaders).toHaveBeenCalledWith('GET', '/v1/auto-model/policy', '');
      const guest = runtime.getAutoIdentityKey();
      expect(JSON.parse(guest)).toEqual(['guest', expect.any(String)]);
      change({ ...service, key: 'a', profileId: 'account-a' });
      expect(runtime.getAutoIdentityKey()).not.toBe(guest);
    } finally {
      await runtime._doStop();
    }
  });

  test('treats 404 as disabled, retains cached policy on transient failure/429, and clears on identity switch', async () => {
    let policyHandler: () => Promise<unknown> = async () => enabledAutoPolicy();
    mockGet.mockImplementation(async (account: string, path: string) =>
      path === '/v1/auto-model/policy' ? policyHandler() : reply(account, path),
    );
    const { runtime, change } = await setup();
    try {
      await jest.advanceTimersByTimeAsync(0);
      expect(runtime.getState().autoPolicy?.enabled).toBe(true);

      policyHandler = async () => {
        throw new HttpError('rate limited', { kind: 'http', status: 429, retryAfter: '60' });
      };
      await runtime.refreshAutoPolicy('manual');
      expect(runtime.getState().autoPolicy?.enabled).toBe(true);

      await jest.advanceTimersByTimeAsync(61_000);
      policyHandler = async () => {
        throw new HttpError('not found', { kind: 'http', status: 404 });
      };
      await runtime.refreshAutoPolicy('manual');
      expect(runtime.getState().autoPolicy?.enabled).toBe(false);

      policyHandler = async () => enabledAutoPolicy();
      change({ key: 'b', profileId: 'account-b', ...replacementService });
      expect(runtime.getState().autoPolicy).toBeUndefined();
      await jest.advanceTimersByTimeAsync(0);
      expect(runtime.getState().autoPolicy?.enabled).toBe(true);
    } finally {
      await runtime._doStop();
    }
  });

  test('publishes signed-in and guest models without waiting for slow auto policy, then projects and adopts when it arrives', async () => {
    let resolveSignedPolicy!: (value: unknown) => void;
    const signedPolicyPromise = new Promise((resolve) => {
      resolveSignedPolicy = resolve;
    });
    mockGet.mockImplementation(async (account: string, path: string) =>
      path === '/v1/auto-model/policy' ? signedPolicyPromise : reply(account, path),
    );
    const signed = await setup({ ...service, justSignedIn: true });
    try {
      await jest.advanceTimersByTimeAsync(0);
      expect(signed.runtime.getState().phase).toBe('ready');
      expect(signed.runtime.getState().models.length).toBeGreaterThan(0);
      expect(signed.runtime.getState().autoPolicy).toBeUndefined();
      expect(mockAdoptDefaultModel).not.toHaveBeenCalled();

      resolveSignedPolicy(enabledAutoPolicy());
      await jest.advanceTimersByTimeAsync(0);
      expect(signed.runtime.getState().autoPolicy?.enabled).toBe(true);
      expect(mockAdoptDefaultModel).toHaveBeenCalledTimes(1);
      expect(mockAdoptDefaultModel.mock.calls[0]?.[1]).toBe('auto');
    } finally {
      await signed.runtime._doStop();
    }

    mockAdoptDefaultModel.mockClear();
    mockClientSignatureHeaders.mockResolvedValue({ 'X-Signature': 'signed' });
    let resolveGuestPolicy!: (value: { data: unknown }) => void;
    const guestPolicyPromise = new Promise<{ data: unknown }>((resolve) => {
      resolveGuestPolicy = resolve;
    });
    mockPublicRequest.mockImplementation(async ({ path }: { path: string }) => {
      if (path === '/v1/auto-model/policy') return guestPolicyPromise;
      return { data: { data: [] } };
    });
    const guest = await setup(null);
    try {
      await jest.advanceTimersByTimeAsync(0);
      expect(guest.runtime.getState().guestCatalog).toBe('ready');
      expect(guest.runtime.getState().autoPolicy).toBeUndefined();

      resolveGuestPolicy({ data: enabledAutoPolicy({ scope: 'global', plan_id: undefined }) });
      await jest.advanceTimersByTimeAsync(0);
      expect(guest.runtime.getState().autoPolicy?.enabled).toBe(true);
      expect(mockAdoptDefaultModel).not.toHaveBeenCalled();
    } finally {
      await guest.runtime._doStop();
    }
  });

  test('ignores stale policy responses, honors 503 Retry-After up to 1h over older success, coalesces manual reads, and clears SQLite choices on withdrawal', async () => {
    const calls: {
      resolve: (value: unknown) => void;
      reject: (error: unknown) => void;
    }[] = [];
    mockGet.mockImplementation((account: string, path: string) => {
      if (path === '/v1/auto-model/policy') {
        return new Promise((resolve, reject) => {
          calls.push({ resolve, reject });
        });
      }
      return Promise.resolve(reply(account, path));
    });

    mockClearAutoModelChoices.mockClear();
    const { runtime } = await setup();
    try {
      await jest.advanceTimersByTimeAsync(0);
      expect(calls).toHaveLength(1);
      const initialKey = runtime.getAutoIdentityKey();

      // Start a newer forced refresh that returns a confirmed withdrawal before the older read completes.
      const withdrawalRead = runtime.refreshAutoPolicy('manual');
      // Concurrent manual refresh coalesces with the in-flight manual read.
      const coalescedRead = runtime.refreshAutoPolicy('manual');
      await jest.advanceTimersByTimeAsync(0);
      expect(calls).toHaveLength(2);
      calls[1]!.resolve({ schema_version: 1, enabled: false, refresh_interval_seconds: 300 });
      await Promise.all([withdrawalRead, coalescedRead]);
      expect(runtime.getState().autoPolicy?.enabled).toBe(false);
      // Identity key stays clean; SQLite stickiness is deleted directly instead of using an epoch suffix.
      expect(runtime.getAutoIdentityKey()).toBe(initialKey);
      expect(mockClearAutoModelChoices).toHaveBeenCalledWith(
        expect.anything(),
        initialKey,
        expect.any(Function),
      );

      // Resolving the older enabled response must not overwrite the withdrawal.
      calls[0]!.resolve(enabledAutoPolicy());
      await jest.advanceTimersByTimeAsync(0);
      expect(runtime.getState().autoPolicy?.enabled).toBe(false);

      // Re-enable keeps the clean key (SQLite rows were already removed on withdrawal).
      const reenableRead = runtime.refreshAutoPolicy('manual');
      await jest.advanceTimersByTimeAsync(0);
      calls[2]!.resolve(enabledAutoPolicy());
      await reenableRead;
      expect(runtime.getState().autoPolicy?.enabled).toBe(true);
      expect(runtime.getAutoIdentityKey()).toBe(initialKey);

      // An if-stale read A can be preempted by a manual read B that gets 503 + Retry-After: 1200.
      await jest.advanceTimersByTimeAsync(301_000);
      const readA = runtime.refreshAutoPolicy('if-stale');
      const readB = runtime.refreshAutoPolicy('manual');
      await jest.advanceTimersByTimeAsync(0);
      expect(calls).toHaveLength(5);
      calls[4]!.reject(
        new HttpError('unavailable', { kind: 'http', status: 503, retryAfter: '1200' }),
      );
      await readB;

      // Older read A succeeding may commit its payload, but must not clear B's newer 1200s Retry-After backoff.
      calls[3]!.resolve(enabledAutoPolicy({ policy_hash: 'stale-hash' }));
      await readA;
      expect(runtime.getState().autoPolicy).toMatchObject({
        enabled: true,
        policy_hash: 'stale-hash',
      });

      await jest.advanceTimersByTimeAsync(1_100_000);
      await runtime.refreshAutoPolicy('manual');
      expect(calls).toHaveLength(5);

      await jest.advanceTimersByTimeAsync(101_000);
      const afterBackoff = runtime.refreshAutoPolicy('manual');
      await jest.advanceTimersByTimeAsync(0);
      expect(calls).toHaveLength(6);
      calls[5]!.reject(
        new HttpError('unavailable', { kind: 'http', status: 503, retryAfter: '999999' }),
      );
      await afterBackoff;

      // Absurdly huge Retry-After is capped at 1 hour.
      await jest.advanceTimersByTimeAsync(3_599_000);
      await runtime.refreshAutoPolicy('manual');
      expect(calls).toHaveLength(6);

      await jest.advanceTimersByTimeAsync(2_000);
      const afterCap = runtime.refreshAutoPolicy('manual');
      await jest.advanceTimersByTimeAsync(0);
      expect(calls).toHaveLength(7);
      calls[6]!.resolve(enabledAutoPolicy({ policy_hash: 'after-cap' }));
      await afterCap;
      expect(runtime.getState().autoPolicy).toMatchObject({
        enabled: true,
        policy_hash: 'after-cap',
      });
    } finally {
      await runtime._doStop();
    }
  });

  test('does not lock guest global cooldown on upstream 429 and marks CloudGatewayRequestError accordingly', async () => {
    const modelA: CloudModel = {
      ...cloudSnapshot().models[0]!,
      id: 'guest-a',
      requires_login: false,
      requires_plan: false,
      is_free: true,
    };
    const modelB: CloudModel = {
      ...modelA,
      id: 'guest-b',
    };
    mockClientSignatureHeaders.mockResolvedValue({ 'X-Signature': 'signed' });
    mockPublicRequest.mockImplementation(async ({ path }: { path: string }) => {
      if (path === '/v1/auto-model/policy') {
        return { data: { schema_version: 1, enabled: false, refresh_interval_seconds: 300 } };
      }
      return { data: { data: [modelA, modelB] } };
    });
    mockInference
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: 'upstream rate limit' } }), {
          status: 429,
          headers: { 'retry-after': '60' },
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 200 }));

    const { runtime } = await setup(null);
    try {
      await jest.advanceTimersByTimeAsync(0);
      await expect(
        runtime.createModelFetch('guest-a', 'agent')('https://cloud.example/v1/messages', {
          method: 'POST',
          body: JSON.stringify({ model: 'guest-a' }),
        }),
      ).rejects.toMatchObject({
        statusCode: 429,
        code: 'RATE_LIMITED',
        isUpstreamRateLimit: true,
      });

      // Second guest model succeeds immediately (global guest cooldown was NOT locked).
      await expect(
        runtime.createModelFetch('guest-b', 'agent')('https://cloud.example/v1/messages', {
          method: 'POST',
          body: JSON.stringify({ model: 'guest-b' }),
        }),
      ).resolves.toMatchObject({ status: 200 });

      // Calling the cooled-down guest-a directly still reports isUpstreamRateLimit: true.
      await expect(
        runtime.createModelFetch('guest-a', 'agent')('https://cloud.example/v1/messages', {
          method: 'POST',
          body: JSON.stringify({ model: 'guest-a' }),
        }),
      ).rejects.toMatchObject({
        statusCode: 429,
        code: 'RATE_LIMITED',
        isUpstreamRateLimit: true,
      });

      // Explicit gateway RATE_LIMITED marks isUpstreamRateLimit: false and locks guest cooldown.
      mockInference.mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { code: 'RATE_LIMITED' } }), {
          status: 429,
          headers: { 'retry-after': '60' },
        }),
      );
      await expect(
        runtime.createModelFetch('guest-b', 'agent')('https://cloud.example/v1/messages', {
          method: 'POST',
          body: JSON.stringify({ model: 'guest-b' }),
        }),
      ).rejects.toMatchObject({
        statusCode: 429,
        code: 'RATE_LIMITED',
        isUpstreamRateLimit: false,
      });
    } finally {
      await runtime._doStop();
    }
  });

  test('triggers a due policy read even when the signed-in catalog read fails with 503', async () => {
    let failCatalog = false;
    let policyPayload: unknown = enabledAutoPolicy();
    mockGet.mockImplementation(async (account: string, path: string) => {
      if (path === '/v1/auto-model/policy') return policyPayload;
      if (path === '/v1/models?limit=1000&catalog=full' && failCatalog) {
        throw new HttpError('catalog down', { kind: 'http', status: 503 });
      }
      return reply(account, path);
    });
    const { runtime } = await setup();
    try {
      await jest.advanceTimersByTimeAsync(0);
      expect(runtime.getState().autoPolicy?.enabled).toBe(true);

      failCatalog = true;
      policyPayload = { schema_version: 1, enabled: false, refresh_interval_seconds: 300 };
      await expect(runtime.refresh('manual')).rejects.toMatchObject({ status: 503 });
      await jest.advanceTimersByTimeAsync(0);
      expect(runtime.getState().autoPolicy?.enabled).toBe(false);
    } finally {
      await runtime._doStop();
    }
  });

  test('waits for slow auto policy before adopting sign-in catalog default, preferring auto when enabled', async () => {
    let resolvePolicy!: (value: unknown) => void;
    const policyPromise = new Promise((resolve) => {
      resolvePolicy = resolve;
    });
    const freeDefaultModel: CloudModel = {
      ...cloudSnapshot().models[0]!,
      id: 'deepseek-free',
      display_name: 'DeepSeek Free',
      is_free: true,
      is_default: true,
      requires_plan: false,
      requires_login: false,
    };
    mockGet.mockImplementation(async (account: string, path: string) => {
      if (path === '/v1/auto-model/policy') return policyPromise;
      if (path === '/v1/models?limit=1000&catalog=full') return { data: [freeDefaultModel] };
      return reply(account, path);
    });
    const { runtime } = await setup({ ...service, justSignedIn: true });
    try {
      await jest.advanceTimersByTimeAsync(0);
      expect(runtime.getState().phase).toBe('ready');
      expect(mockAdoptDefaultModel).not.toHaveBeenCalled();

      resolvePolicy(enabledAutoPolicy());
      await jest.advanceTimersByTimeAsync(0);
      expect(mockAdoptDefaultModel).toHaveBeenCalledTimes(1);
      expect(mockAdoptDefaultModel.mock.calls[0]?.[1]).toBe('auto');
    } finally {
      await runtime._doStop();
    }
  });

  test('falls back to catalog default on sign-in when auto policy request fails', async () => {
    const freeDefaultModel: CloudModel = {
      ...cloudSnapshot().models[0]!,
      id: 'deepseek-free',
      display_name: 'DeepSeek Free',
      is_free: true,
      is_default: true,
      requires_plan: false,
      requires_login: false,
    };
    mockGet.mockImplementation(async (account: string, path: string) => {
      if (path === '/v1/auto-model/policy') {
        throw new HttpError('policy down', { kind: 'http', status: 500 });
      }
      if (path === '/v1/models?limit=1000&catalog=full') return { data: [freeDefaultModel] };
      return reply(account, path);
    });
    const { runtime } = await setup({ ...service, justSignedIn: true });
    try {
      await jest.advanceTimersByTimeAsync(0);
      expect(runtime.getState().phase).toBe('ready');
      expect(mockAdoptDefaultModel).toHaveBeenCalledTimes(1);
      expect(mockAdoptDefaultModel.mock.calls[0]?.[1]).toBe('deepseek-free');
    } finally {
      await runtime._doStop();
    }
  });

  test('waits for fresh paid auto policy on plan activation before switching from catalog paid default', async () => {
    let paid = false;
    let resolvePolicy!: (value: unknown) => void;
    let policyCall = 0;
    const paidCatalogDefault: CloudModel = { ...cloudSnapshot().models[0]!, is_default: true };
    const freeModel: CloudModel = {
      ...cloudSnapshot().models[0]!,
      id: 'deepseek-free',
      display_name: 'DeepSeek Free',
      is_free: true,
      is_default: true,
      requires_plan: false,
      requires_login: false,
    };
    mockGet.mockImplementation(async (account: string, path: string) => {
      if (path === '/v1/auto-model/policy') {
        policyCall += 1;
        if (policyCall === 1) {
          return { schema_version: 1, enabled: false, refresh_interval_seconds: 300 };
        }
        return new Promise((resolve) => {
          resolvePolicy = resolve;
        });
      }
      if (path === '/v1/models?limit=1000&catalog=full') {
        return { data: [freeModel, paidCatalogDefault] };
      }
      if (path === '/api/v1/account') {
        const state = cloudSnapshot(account).account!;
        return { ...state, entitlements: paid ? state.entitlements : [] };
      }
      return reply(account, path);
    });
    const { runtime } = await setup(service);
    const switched = jest.fn();
    const unsubscribe = runtime.subscribeDefaultModelSwitch(switched);
    try {
      await runtime.refresh();
      expect(mockAdoptDefaultModel).not.toHaveBeenCalled();

      paid = true;
      await runtime.refresh();
      expect(mockAdoptDefaultModel).not.toHaveBeenCalled();
      expect(switched).not.toHaveBeenCalled();

      resolvePolicy(enabledAutoPolicy());
      await jest.advanceTimersByTimeAsync(0);
      expect(mockAdoptDefaultModel).toHaveBeenCalledTimes(1);
      expect(mockAdoptDefaultModel.mock.calls[0]?.[1]).toBe('auto');
      expect(switched).toHaveBeenCalledTimes(1);
      expect(switched).toHaveBeenCalledWith({
        modelId: 'auto',
        modelName: '默认',
      });
    } finally {
      unsubscribe();
      await runtime._doStop();
    }
  });
});

test.each([
  ['CONCURRENCY_LIMITED', 'CONCURRENCY_LIMITED'],
  ['MODEL_UNAVAILABLE', 'RATE_LIMITED'],
])('keeps guest catalog cooldown global for %s', async (code, cooldownCode) => {
  mockClientSignatureHeaders.mockResolvedValue({ 'X-Signature': 'signed' });
  mockPublicRequest.mockImplementation(async ({ path, errorDecoder }: HttpRequest) => {
    if (path !== '/v1/models?limit=1000&catalog=full') return { data: {} };
    const failure = errorDecoder?.({
      status: 429,
      headers: { 'cherry-error-code': code },
      data: { code: 'RATE_LIMITED' },
    });
    throw new HttpError('rate limited', { kind: 'http', status: 429, code: failure?.code });
  });
  const { runtime } = await setup(null);
  try {
    await expect(runtime.refresh()).rejects.toMatchObject({ code });
    await expect(
      runtime.createModelFetch('guest-a', 'agent')('https://cloud.example/v1/messages', {
        method: 'POST',
        body: JSON.stringify({ model: 'guest-a' }),
      }),
    ).rejects.toMatchObject({ statusCode: 429, code: cooldownCode, isUpstreamRateLimit: false });
    expect(mockInference).not.toHaveBeenCalled();
  } finally {
    await runtime._doStop();
  }
});

test('preserves guest apiOrigin when catalog fails so H5 URL can still resolve', async () => {
  mockClientSignatureHeaders.mockResolvedValue({
    'X-Client-ID': 'cherry-studio',
    'X-Timestamp': '123',
    'X-Signature': 'signed',
  });
  mockPublicRequest.mockImplementation(async (options: { path: string }) => {
    if (options.path === '/api/v1/public/plans') {
      return {
        data: {
          measured_at: '2026-12-21T00:00:00Z',
          plans: [],
        },
      };
    }
    throw new HttpError('rate limited', { kind: 'http', status: 429 });
  });

  const guestSetup = await setup(null);
  try {
    await expect(guestSetup.runtime.refresh()).rejects.toThrow();
    expect(guestSetup.runtime.getState().guestCatalog).toBe('error');
    expect(guestSetup.runtime.getState().apiOrigin).toBe(service.apiOrigin);
    expect(guestSetup.runtime.getState().plans).toMatchObject({
      measured_at: '2026-12-21T00:00:00Z',
      available_plans: [],
    });
  } finally {
    await guestSetup.runtime._doStop();
  }
});

test('re-enables provider and includes free auto model when activating a paid plan', async () => {
  let paid = false;
  const paidModel = { ...cloudSnapshot().models[0]!, is_default: true };
  mockGet.mockImplementation(async (account: string, path: string) => {
    if (path === '/v1/auto-model/policy') {
      return {
        schema_version: 1,
        enabled: true,
        scope: 'global',
        revision: 1,
        generated_at: '2026-12-15T12:00:00Z',
        refresh_interval_seconds: 300,
        router_mode: 'policy',
        auto_model: {
          id: 'auto',
          display_name: 'Auto',
          is_default: !paid,
          is_free: !paid,
          capabilities: [],
          available_features: ['agent', 'chat'],
          context_window: 128000,
          max_output_tokens: 8192,
        },
        default_profile: 'agent',
        profiles: {
          agent: {
            candidates: [
              {
                model_id: 'deepseek-free',
                display_name: 'DeepSeek Free',
                endpoint_type: 'anthropic-messages',
                health: 'healthy',
                is_free: true,
                capabilities: [],
                context_window: 128000,
                max_output_tokens: 8192,
              },
            ],
            fallback_model_ids: [],
          },
        },
      };
    }
    if (path === '/v1/models?limit=1000&catalog=full') {
      return { data: [paidModel] };
    }
    if (path === '/api/v1/account') {
      const state = cloudSnapshot(account).account!;
      return { ...state, entitlements: paid ? state.entitlements : [] };
    }
    return reply(account, path);
  });

  const { runtime } = await setup(service);
  try {
    await runtime.refresh();
    await jest.advanceTimersByTimeAsync(0);
    expect(mockProject).toHaveBeenCalled();

    mockProject.mockClear();
    mockAdoptDefaultModel.mockClear();
    paid = true;
    await runtime.refresh('manual');
    await jest.advanceTimersByTimeAsync(0);

    expect(mockProject).toHaveBeenCalledWith(
      expect.anything(),
      service.apiOrigin,
      expect.anything(),
      expect.anything(),
      expect.anything(),
      true,
    );
    expect(mockAdoptDefaultModel).toHaveBeenCalledTimes(1);
    expect(mockAdoptDefaultModel.mock.calls[0]?.[3]).toContain('cherryai-subscription::auto');
  } finally {
    await runtime._doStop();
  }
});

test('passes free model ids when signing directly into a subscribed account', async () => {
  const paidModel = { ...cloudSnapshot().models[0]!, is_default: true };
  const freeModel: CloudModel = {
    ...cloudSnapshot().models[0]!,
    id: 'deepseek-free',
    display_name: 'DeepSeek Free',
    is_free: true,
    is_default: false,
    requires_plan: false,
    requires_login: false,
  };
  mockGet.mockImplementation(async (account: string, path: string) => {
    if (path === '/v1/models?limit=1000&catalog=full') return { data: [freeModel, paidModel] };
    return reply(account, path);
  });

  const { runtime } = await setup({ ...service, justSignedIn: true });
  const switched = jest.fn();
  const unsubscribe = runtime.subscribeDefaultModelSwitch(switched);
  try {
    await runtime.refresh();
    await jest.advanceTimersByTimeAsync(0);

    expect(mockAdoptDefaultModel).toHaveBeenCalledTimes(1);
    expect(mockAdoptDefaultModel.mock.calls[0]?.[1]).toBe(paidModel.id);
    expect(mockAdoptDefaultModel.mock.calls[0]?.[3]).toEqual(
      new Set(['cherryai-subscription::deepseek-free']),
    );
    expect(switched).not.toHaveBeenCalled();
  } finally {
    unsubscribe();
    await runtime._doStop();
  }
});
