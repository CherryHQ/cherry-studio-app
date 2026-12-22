import { MODEL_CAPABILITY } from '@cherrystudio/provider-registry';

import type { MiniAppHostCallbacks } from '@/shared/contracts/miniApp';
import type { MiniAppRecord } from '@/shared/miniApp';

import { FileMiniAppStore, type MiniAppFileSystem } from '../FileMiniAppStore';
import { MiniAppAiRunner } from '../miniAppAiRunner';
import { MiniAppCapabilityDispatcher } from '../miniAppCapabilities';

function createMemoryFs(): MiniAppFileSystem {
  const files = new Map<string, Uint8Array>();
  const dirs = new Set<string>(['file:///p', 'file:///c']);
  const key = (path: readonly string[]) => path.join('/');
  return {
    exists: (path) => files.has(key(path)) || dirs.has(key(path)),
    isDirectory: (path) => dirs.has(key(path)),
    list: (path) => {
      const prefix = `${key(path)}/`;
      const names = new Set<string>();
      for (const k of [...files.keys(), ...dirs.values()]) {
        if (!k.startsWith(prefix)) continue;
        const seg = k.slice(prefix.length).split('/')[0];
        if (seg) names.add(seg);
      }
      return [...names];
    },
    readBytes: async (path) => files.get(key(path))!.slice(),
    writeBytes: async (path, bytes) => {
      files.set(key(path), bytes.slice());
    },
    createDirectory: (path) => {
      let acc = '';
      for (const s of path) {
        acc = acc ? `${acc}/${s}` : s;
        dirs.add(acc);
      }
    },
    move: (from, to) => {
      const src = key(from);
      const dst = key(to);
      if (files.has(src)) {
        files.set(dst, files.get(src)!);
        files.delete(src);
      }
    },
    remove: (path) => {
      const target = key(path);
      files.delete(target);
      dirs.delete(target);
    },
    toUri: (path) => key(path),
  };
}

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
    const store = new FileMiniAppStore(createMemoryFs(), {
      persistent: () => ['file:///p'],
      cache: () => ['file:///c'],
    });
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
      models: {
        getById: async () =>
          ({
            id: 'openai::gpt-4o',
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
      isForegroundVisible: () => true,
      onAiChunk: (_callId, chunk) => receivedChunks.push(chunk),
    };

    const record = makeRecord();
    const caps = await dispatcher.invoke(record, 'ai.getCapabilities', {}, host);
    expect(caps).toEqual({ available: true, reasoning: true, contextWindow: null });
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

  it('aborts ai.chat during async model resolution when caller signal aborts', async () => {
    const controller = new AbortController();
    const generateText = jest.fn();
    const aiRunner = new MiniAppAiRunner({
      ai: { generateText },
      cloud: { getState: () => ({ phase: 'idle' }) as never, refresh: jest.fn() },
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
    const store = new FileMiniAppStore(createMemoryFs(), {
      persistent: () => ['file:///p'],
      cache: () => ['file:///c'],
    });
    const aiRunner = new MiniAppAiRunner({
      ai: { generateText: jest.fn() },
      cloud: { getState: () => ({ phase: 'idle' }) as never, refresh: jest.fn() },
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
