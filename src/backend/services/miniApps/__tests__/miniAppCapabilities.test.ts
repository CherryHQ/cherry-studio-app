import { MODEL_CAPABILITY } from '@cherrystudio/provider-registry';

import type { MiniAppHostCallbacks } from '@/shared/contracts/miniApps';
import type { MiniAppRecord } from '@/shared/miniApp';

import { MiniAppAiRunner } from '../miniAppAiRunner';
import { MiniAppCapabilityDispatcher } from '../miniAppCapabilities';
import { MiniAppHostCapabilityRunner } from '../miniAppHostCapabilities';
import { MiniAppVoice } from '../miniAppVoice';
import { createStore, enabledModelAccess } from './_miniAppTestStore';

function makeRecord(overrides: Partial<MiniAppRecord> = {}): MiniAppRecord {
  return {
    id: 'com.example.council',
    manifest: {
      id: 'com.example.council',
      name: 'Council',
      description: 'AI debate app',
      version: '1.0.0',
      entry: 'index.html',
      permissions: ['ai.chat', 'storage.*', 'network.fetch'],
      network: ['api.github.com'],
    },
    requiredPermissions: [
      'ai.chat',
      'storage.get',
      'storage.set',
      'storage.delete',
      'storage.keys',
      'network.fetch',
    ],
    optionalPermissions: ['clipboard.read'],
    runtimeKey: 'test',
    grantedPermissions: [
      'ai.chat',
      'storage.get',
      'storage.set',
      'storage.delete',
      'storage.keys',
      'network.fetch',
    ],
    networkHosts: ['api.github.com'],
    modelSlots: {},
    pinned: false,
    source: { kind: 'file' },
    packageSizeBytes: 1024,
    installedAt: 1,
    updatedAt: 1,
    lastOpenedAt: null,
    ...overrides,
  };
}

describe('MiniAppCapabilityDispatcher & MiniAppAiRunner', () => {
  it('streams AI chunks with mini-app usage attribution and hides model identity from capabilities', async () => {
    const { store } = createStore();
    const receivedChunks: unknown[] = [];
    const seenSources: unknown[] = [];

    const seenEfforts: string[] = [];
    const aiRunner = new MiniAppAiRunner({
      ai: {
        async generateText(req, opts) {
          seenSources.push(opts.source);
          seenEfforts.push(req.options.reasoningEffort);
          expect(req.messages).toEqual([{ role: 'user', content: 'Hello' }]);
          opts.onChunk?.({ reasoningDelta: 'thinking...' });
          opts.onChunk?.({ delta: 'Hi there!' });
          return { finishReason: 'stop', text: 'Hi there!' };
        },
      },
      cloud: {
        getState: () => ({ phase: 'idle', accountIssue: null }) as never,
        refresh: async () => ({ phase: 'idle', accountIssue: null }) as never,
      },
      ...enabledModelAccess,
      models: {
        getById: async () =>
          ({
            id: 'openai::gpt-4o',
            isEnabled: true,
            capabilities: [MODEL_CAPABILITY.REASONING],
            contextWindow: undefined,
          }) as never,
      },
      preference: {
        get: async () => 'openai::gpt-4o',
      },
      locale: () => 'en-US',
    });

    const dispatcher = new MiniAppCapabilityDispatcher({
      store,
      aiRunner,
      hostVersion: '0.9.0',
      locale: () => 'en-US',
    });

    const host: MiniAppHostCallbacks = {
      runtimeKey: 'test',
      isForegroundVisible: () => true,
      onAiChunk: (_callId, chunk) => receivedChunks.push(chunk),
    };

    const record = makeRecord();
    const caps = await dispatcher.invoke(record, 'ai.getCapabilities', {}, host);
    expect(caps).toEqual({
      available: true,
      inputModalities: ['text'],
      reasoning: true,
      contextWindow: null,
    });
    expect(JSON.stringify(caps)).not.toContain('gpt-4o');
    expect(JSON.stringify(caps)).not.toContain('openai');

    const chatRes = await dispatcher.invoke(
      record,
      'ai.chat',
      {
        callId: 'c1',
        request: { messages: [{ role: 'user', content: 'Hello' }], reasoning: 'on' },
      },
      host,
    );
    expect(chatRes).toEqual({ ok: true });
    expect(seenEfforts).toEqual(['auto']);
    expect(receivedChunks).toEqual([{ reasoningDelta: 'thinking...' }, { delta: 'Hi there!' }]);
    expect(seenSources).toEqual([
      { type: 'mini-app', id: 'com.example.council', name: 'Council', icon: null },
    ]);

    await dispatcher.invoke(
      record,
      'ai.chat',
      {
        callId: 'c2',
        request: { messages: [{ role: 'user', content: 'Hello' }], reasoning: 'off' },
      },
      host,
    );
    expect(seenEfforts).toEqual(['auto', 'none']);
  });

  it('reports image input capability from inputModalities when file.load is granted', async () => {
    const aiRunner = new MiniAppAiRunner({
      ai: { generateText: jest.fn() },
      cloud: { getState: () => ({ phase: 'idle' }) as never, refresh: jest.fn() },
      ...enabledModelAccess,
      models: {
        getById: async () =>
          ({
            id: 'relay::vision',
            isEnabled: true,
            capabilities: [],
            inputModalities: ['text', 'image'],
            contextWindow: 128_000,
          }) as never,
      },
      preference: { get: async () => 'relay::vision' },
      locale: () => 'en-US',
    });

    await expect(
      aiRunner.getCapabilities(makeRecord({ grantedPermissions: ['file.load'] }), 'default'),
    ).resolves.toMatchObject({
      available: true,
      inputModalities: ['text', 'image'],
    });
  });

  it('aborts ai.chat during async model resolution when caller signal aborts', async () => {
    const controller = new AbortController();
    const generateText = jest.fn();
    const aiRunner = new MiniAppAiRunner({
      ai: { generateText },
      cloud: { getState: () => ({ phase: 'idle' }) as never, refresh: jest.fn() },
      ...enabledModelAccess,
      models: {
        getById: async () => {
          controller.abort();
          return { id: 'openai::gpt-4o', capabilities: [] } as never;
        },
      },
      preference: { get: async () => 'openai::gpt-4o' },
      locale: () => 'en-US',
    });

    await expect(
      aiRunner.chat({
        app: makeRecord(),
        callId: 'abort-during-resolve',
        request: { messages: [{ role: 'user', content: 'hi' }] },
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ code: 'Cancelled' });
    expect(generateText).not.toHaveBeenCalled();
  });

  it('rejects ungranted permissions, undeclared network hosts, forbidden headers, and background clipboard', async () => {
    const { store } = createStore();
    const aiRunner = new MiniAppAiRunner({
      ai: { generateText: jest.fn() },
      cloud: { getState: () => ({ phase: 'idle' }) as never, refresh: jest.fn() },
      ...enabledModelAccess,
      models: { getById: async () => null },
      preference: { get: async () => null },
      locale: () => 'en-US',
    });
    const dispatcher = new MiniAppCapabilityDispatcher({
      store,
      aiRunner,
      hostVersion: '0.9.0',
      locale: () => 'en-US',
    });

    const record = makeRecord();
    const visibleHost: MiniAppHostCallbacks = {
      runtimeKey: 'test',
      isForegroundVisible: () => true,
      readClipboard: async () => 'secret',
    };

    // clipboard.read is optional and not granted yet.
    await expect(
      dispatcher.invoke(record, 'clipboard.read', {}, visibleHost),
    ).rejects.toMatchObject({ code: 'PermissionDenied' });

    // Background clipboard denied even when granted.
    const grantedRecord = makeRecord({
      grantedPermissions: [...record.grantedPermissions, 'clipboard.read'],
    });
    await expect(
      dispatcher.invoke(
        grantedRecord,
        'clipboard.read',
        {},
        {
          runtimeKey: 'test',
          isForegroundVisible: () => false,
          readClipboard: async () => 'secret',
        },
      ),
    ).rejects.toMatchObject({ code: 'PermissionDenied' });

    // Host not in manifest.network rejected.
    await expect(
      dispatcher.invoke(
        record,
        'network.fetch',
        { request: { url: 'https://evil.example.com/steal' } },
        visibleHost,
      ),
    ).rejects.toMatchObject({ code: 'PermissionDenied' });

    // Forbidden Cookie header rejected even for allowed host.
    await expect(
      dispatcher.invoke(
        record,
        'network.fetch',
        {
          request: {
            url: 'https://api.github.com/zen',
            headers: { Cookie: 'session=1' },
          },
        },
        visibleHost,
      ),
    ).rejects.toMatchObject({ code: 'PermissionDenied' });
  });
});

it.each(['provider', 'model', 'hidden', 'unsupported'])(
  'rejects a revoked %s at selection and execution without calling the AI transport',
  async (revoked) => {
    const id = 'openai::gpt-4o';
    const generateText = jest.fn();
    const runner = new MiniAppAiRunner({
      ai: { generateText },
      cloud: { getState: jest.fn(), refresh: jest.fn() },
      models: {
        getById: async () =>
          ({
            id,
            capabilities: [],
            isEnabled: revoked !== 'model',
            isHidden: revoked === 'hidden',
          }) as never,
      },
      getProvider: async () => ({ isEnabled: revoked !== 'provider' }) as never,
      isModelSupported: () => revoked !== 'unsupported',
      preference: { get: async () => id },
      locale: () => 'en',
    });
    const app = makeRecord({ modelSlots: { defaultModelId: id } });
    await expect(runner.validateModelSlots({ defaultModelId: id })).rejects.toMatchObject({
      code: 'Unavailable',
    });
    await expect(runner.getCapabilities(app)).resolves.toEqual({ available: false });
    await expect(runner.getCapabilities(app, 'quick')).resolves.toEqual({ available: false });
    await expect(
      runner.chat({
        app,
        callId: 'revoked',
        request: { messages: [{ role: 'user', content: 'Hello' }] },
      }),
    ).rejects.toMatchObject({ code: 'Unavailable' });
    expect(generateText).not.toHaveBeenCalled();
  },
);

it('sends only recognized private images to a vision model and requires a separate read grant', async () => {
  const loadImage = jest.fn(async () => new Uint8Array([255, 216, 255]));
  const generateText = jest.fn().mockResolvedValue({ finishReason: 'stop', text: 'photo' });
  const runner = new MiniAppAiRunner({
    ai: { generateText },
    loadImage,
    cloud: { getState: jest.fn(), refresh: jest.fn() },
    ...enabledModelAccess,
    models: {
      getById: async () =>
        ({ isEnabled: true, capabilities: [MODEL_CAPABILITY.IMAGE_RECOGNITION] }) as never,
    },
    preference: { get: async () => 'openai::gpt-4o' },
    locale: () => 'en',
  });
  const request = {
    messages: [{ role: 'user' as const, content: 'What?', images: ['photo.jpg'] }],
  };
  await expect(runner.chat({ app: makeRecord(), request, callId: '1' })).rejects.toMatchObject({
    code: 'PermissionDenied',
  });
  expect(loadImage).not.toHaveBeenCalled();
  const app = makeRecord({ grantedPermissions: ['file.load', 'ai.chat'] });
  await runner.chat({ app, request, callId: '2' });
  expect(loadImage).toHaveBeenCalledWith(app.id, 'photo.jpg');
  expect(generateText).toHaveBeenCalledWith(
    expect.objectContaining({
      messages: [
        { role: 'user', content: 'What?', images: [{ mimeType: 'image/jpeg', data: '/9j/' }] },
      ],
    }),
    expect.anything(),
  );
});

it('filters host discovery, refuses other tools and asks before invoking a granted image tool', async () => {
  const { store } = createStore();
  const invoke = jest.fn();
  const hostCapabilities = new MiniAppHostCapabilityRunner({
    getCapabilities: async () => [
      { id: 'generate_image', category: 'ai', description: 'Generate' },
      { id: 'translate', category: 'ai', description: 'Translate' },
    ],
    invoke,
    listMcpTools: jest.fn(),
    callMcpTool: jest.fn(),
  });
  const dispatcher = new MiniAppCapabilityDispatcher({
    store,
    hostCapabilities,
    aiRunner: new MiniAppAiRunner({
      ai: { generateText: jest.fn() },
      cloud: { getState: jest.fn(), refresh: jest.fn() },
      ...enabledModelAccess,
      models: { getById: jest.fn() },
      preference: { get: jest.fn() },
      locale: () => 'en',
    }),
    hostVersion: '1',
    locale: () => 'en',
  });
  const host = {
    runtimeKey: 'test',
    isForegroundVisible: () => true,
    confirm: jest.fn(async () => false),
  };
  const app = makeRecord({ grantedPermissions: ['host.generateImage'] });
  expect(await dispatcher.invoke(app, 'host.getCapabilities', {}, host)).toEqual([
    expect.objectContaining({ id: 'generate_image' }),
  ]);
  await expect(
    dispatcher.invoke(app, 'host.invoke', { capabilityId: 'translate' }, host),
  ).rejects.toMatchObject({ code: 'PermissionDenied' });
  await expect(
    dispatcher.invoke(app, 'host.invoke', { capabilityId: 'generate_image' }, host),
  ).rejects.toMatchObject({ code: 'PermissionDenied' });
  expect(host.confirm).toHaveBeenCalledTimes(1);
  expect(invoke).not.toHaveBeenCalled();
});

it('copies only the selected media into the calling installation and requires file.save', async () => {
  const { store } = createStore();
  const record = makeRecord();
  const app = await store.commitPackageInstall({
    appId: record.id,
    files: new Map(),
    buildRecord: () => ({
      ...record,
      manifest: {
        ...record.manifest,
        permissions: ['media.pickImage', 'file.save'],
        network: undefined,
      },
      requiredPermissions: ['media.pickImage', 'file.save'],
      optionalPermissions: [],
      grantedPermissions: ['media.pickImage', 'file.save'],
    }),
  });
  const dispatcher = new MiniAppCapabilityDispatcher({
    store,
    hostVersion: '1',
    locale: () => 'en',
    aiRunner: new MiniAppAiRunner({
      ai: { generateText: jest.fn() },
      cloud: { getState: jest.fn(), refresh: jest.fn() },
      ...enabledModelAccess,
      models: { getById: jest.fn() },
      preference: { get: jest.fn() },
      locale: () => 'en',
    }),
  });
  const bytes = new Uint8Array([255, 216, 255]);
  const host = {
    runtimeKey: app.runtimeKey,
    isForegroundVisible: () => true,
    pickMedia: jest.fn(async () => ({ bytes, extension: 'jpg', mediaType: 'image/jpeg' })),
  };
  await expect(
    dispatcher.invoke(
      { ...app, grantedPermissions: ['media.pickImage'] },
      'media.pickImage',
      {},
      host,
    ),
  ).rejects.toMatchObject({
    code: 'PermissionDenied',
  });
  expect(host.pickMedia).not.toHaveBeenCalled();
  const result = await dispatcher.invoke(app, 'media.pickImage', {}, host);
  const { names } = await store.fileList(app.id);
  expect(result).toEqual({ name: names[0], mediaType: 'image/jpeg', size: 3 });
  expect(await store.fileLoad(app.id, names[0]!)).toEqual(bytes);
});

it('rechecks queued writes on revocation and returns committed IDs even after a late abort', async () => {
  const { store } = createStore();
  const base = makeRecord();
  const record = await store.commitPackageInstall({
    appId: base.id,
    files: new Map(),
    buildRecord: () => ({
      ...base,
      manifest: { ...base.manifest, permissions: ['db.*'], network: undefined },
      requiredPermissions: ['db.read', 'db.write'],
      optionalPermissions: [],
      grantedPermissions: ['db.read', 'db.write'],
    }),
  });
  const dispatcher = new MiniAppCapabilityDispatcher({
    store,
    hostVersion: '1',
    locale: () => 'en',
    aiRunner: new MiniAppAiRunner({
      ai: { generateText: jest.fn() },
      cloud: { getState: jest.fn(), refresh: jest.fn() },
      ...enabledModelAccess,
      models: { getById: jest.fn() },
      preference: { get: jest.fn() },
      locale: () => 'en',
    }),
  });
  const host = { runtimeKey: record.runtimeKey, isForegroundVisible: () => true };
  const collection = 'bills';
  const params = { changes: [{ op: 'insert', collection, data: { amount: 4 } }] };
  const revoke = store.updateRecord(record.id, (app) => ({
    ...app,
    grantedPermissions: ['db.read'],
  }));
  const queued = dispatcher.invoke(record, 'db.batch', params, host);
  await revoke;
  await expect(queued).rejects.toMatchObject({ code: 'PermissionDenied' });
  expect(await store.readRecords(record.id, 'db.count', { collection })).toBe(0);
  await store.updateRecord(record.id, () => record);
  const controller = new AbortController();
  const write = store.writeRecords.bind(store);
  jest.spyOn(store, 'writeRecords').mockImplementationOnce(async (...args) => {
    const result = await write(...args);
    controller.abort();
    return result;
  });
  const result = await dispatcher.invoke(record, 'db.batch', params, host, controller.signal);
  const page = await store.readRecords(record.id, 'db.query', { collection });
  if (!Array.isArray(page)) throw new Error('Expected records');
  expect(page).toHaveLength(1);
  expect(result).toEqual({ ids: [page[0]!.id] });
});

it('cancels dictation during startup and releases the microphone for the next request', async () => {
  const { store } = createStore();
  let starting!: () => void;
  const started = new Promise<void>((resolve) => {
    starting = resolve;
  });
  let firstRequest = true;
  const startDictation = jest.fn(async ({ signal }: { signal: AbortSignal }) => {
    if (!firstRequest) return { result: Promise.resolve('done'), stop: jest.fn() };
    firstRequest = false;
    starting();
    return new Promise<never>((_, reject) =>
      signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
    );
  });
  const voice = new MiniAppVoice(store, () => ({
    module: {
      getActivity: () => ({ kind: 'idle' as const }),
      getEffectiveEngine: async () => 'system' as const,
      getEngineStatus: async () => 'ready' as const,
      startDictation: (options) => startDictation({ signal: options!.signal! }),
      speak: jest.fn(),
      stopSpeaking: jest.fn(),
      listVoices: jest.fn(),
    },
    transcribePrivate: jest.fn(),
  }));
  const record = makeRecord({ grantedPermissions: ['voice.dictate'] });
  const signal = new AbortController().signal;
  const confirm = jest.fn(async () => {});
  const first = voice.invoke(record, 'voice.dictate', {}, signal, confirm);
  await started;
  expect(confirm).toHaveBeenCalledWith('voice.dictate', { voiceEngine: 'system' });
  await voice.invoke(record, 'voice.stopDictation', {}, signal, confirm);
  await expect(first).rejects.toMatchObject({ code: 'Cancelled' });
  expect(startDictation.mock.calls[0]![0].signal.aborted).toBe(true);
  await expect(voice.invoke(record, 'voice.dictate', {}, signal, confirm)).resolves.toEqual({
    text: 'done',
  });
  expect(startDictation).toHaveBeenCalledTimes(2);
});

it.each([
  ['system', false],
  ['deepseek', true],
] as const)(
  'uses the same %s engine for voice consent and playback',
  async (engine, requiresConsent) => {
    const { store } = createStore();
    const speak = jest.fn();
    const voice = new MiniAppVoice(store, () => ({
      module: {
        getActivity: () => ({ kind: 'idle' as const }),
        getEffectiveEngine: async () => engine,
        getEngineStatus: async () => 'ready' as const,
        startDictation: jest.fn(),
        speak,
        stopSpeaking: jest.fn(),
        listVoices: jest.fn(),
      },
      transcribePrivate: jest.fn(),
    }));
    const confirm = jest.fn(async () => {});
    await voice.invoke(
      makeRecord({ grantedPermissions: ['voice.speak'] }),
      'voice.speak',
      { text: 'Hello' },
      new AbortController().signal,
      confirm,
    );
    if (requiresConsent)
      expect(confirm).toHaveBeenCalledWith('voice.speak', { voiceEngine: engine });
    else expect(confirm).not.toHaveBeenCalled();
    expect(speak).toHaveBeenCalledWith(
      'Hello',
      expect.objectContaining({ expectedEngine: engine }),
    );
  },
);
