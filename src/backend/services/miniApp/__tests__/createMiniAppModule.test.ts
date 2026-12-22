import { zipSync } from 'fflate';

import { sha256Hex } from '@/shared/utils/sha256';

import { createMiniAppModule } from '../createMiniAppModule';
import { FileMiniAppStore, type MiniAppFileSystem } from '../FileMiniAppStore';

const enc = new TextEncoder();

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
        return;
      }
      if (dirs.has(src)) {
        dirs.delete(src);
        dirs.add(dst);
        const prefix = `${src}/`;
        for (const k of [...files.keys()]) {
          if (k.startsWith(prefix)) {
            files.set(`${dst}/${k.slice(prefix.length)}`, files.get(k)!);
            files.delete(k);
          }
        }
        for (const d of [...dirs.values()]) {
          if (d.startsWith(prefix)) {
            dirs.add(`${dst}/${d.slice(prefix.length)}`);
            dirs.delete(d);
          }
        }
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

describe('createMiniAppModule', () => {
  it('installs from a verified Desktop HTTPS distribution manifest and loads assembled runtime HTML', async () => {
    const manifest = {
      id: 'com.example.council',
      name: { en: 'Six Hats', 'zh-CN': '六顶思考帽' },
      description: 'Council debate app',
      version: '1.1.0',
      entry: 'index.html',
      permissions: ['storage.*'],
      optionalPermissions: ['ai.chat'],
    };
    const archiveBytes = zipSync({
      'manifest.json': enc.encode(JSON.stringify(manifest)),
      'index.html': enc.encode(
        '<!doctype html><html><head><link rel="stylesheet" href="/__cherry/theme.css"></head><body><script src="./app.js"></script></body></html>',
      ),
      'app.js': enc.encode('console.log("ok");'),
      'data.json': enc.encode('{"items":[1,2,3]}'),
    });

    const store = new FileMiniAppStore(createMemoryFs(), {
      persistent: () => ['file:///p'],
      cache: () => ['file:///c'],
    });
    const module = createMiniAppModule({
      hostVersion: '0.9.0',
      store,
      ai: {
        ai: { generateText: jest.fn() },
        cloud: { getState: () => ({ phase: 'idle' }) as never, refresh: jest.fn() },
        models: { getById: async () => null },
        preference: { get: async () => null },
        locale: () => 'zh-CN',
      },
      fetchUrlJson: async () => ({
        ...manifest,
        package: {
          url: 'https://apps.example.com/council/council-1.1.0.miniapp',
          sha256: sha256Hex(archiveBytes),
          size: archiveBytes.byteLength,
        },
      }),
      fetchUrlBytes: async () => archiveBytes,
    });

    const preview = await module.previewFromUrl({
      url: 'https://apps.example.com/council/manifest.json',
    });
    expect(preview.manifest.id).toBe('com.example.council');
    expect(preview.optionalPermissions).toEqual(['ai.chat']);

    const installed = await module.installFromUrl(
      { url: 'https://apps.example.com/council/manifest.json' },
      { grantedOptionalPermissions: ['ai.chat'] },
    );
    expect(installed.grantedPermissions).toContain('ai.chat');

    const onChange = jest.fn();
    module.subscribe(onChange);

    const runtime = await module.loadRuntimeDocument('com.example.council', {
      colorScheme: 'dark',
      locale: 'zh-CN',
    });
    expect(runtime.title).toBe('六顶思考帽');
    expect(runtime.html).toContain('console.log("ok");');
    expect(runtime.html).toContain('data-cherry-theme="1"');
    expect(onChange).not.toHaveBeenCalled();

    await module.markOpened('com.example.council');
    expect(onChange).toHaveBeenCalledTimes(1);
    expect((await module.get('com.example.council'))?.lastOpenedAt).not.toBeNull();

    const asset = await module.readPackageAsset('com.example.council', './data.json');
    expect(asset.mediaType).toBe('application/json');
    expect(asset.size).toBe(17);
  });

  it('resolves dynamic readPackageAsset relative to nested manifest.entry directory', async () => {
    const manifest = {
      id: 'com.example.nested',
      name: 'Nested',
      description: 'Nested entry',
      version: '1.0.0',
      entry: 'pages/index.html',
      permissions: ['storage.*'],
    };
    const archiveBytes = zipSync({
      'manifest.json': enc.encode(JSON.stringify(manifest)),
      'pages/index.html': enc.encode('<html><body>Hi</body></html>'),
      'pages/data.json': enc.encode('{"nested":true}'),
    });
    const store = new FileMiniAppStore(createMemoryFs(), {
      persistent: () => ['file:///p'],
      cache: () => ['file:///c'],
    });
    const module = createMiniAppModule({
      hostVersion: '0.9.0',
      store,
      ai: {
        ai: { generateText: jest.fn() },
        cloud: { getState: () => ({ phase: 'idle' }) as never, refresh: jest.fn() },
        models: { getById: async () => null },
        preference: { get: async () => null },
        locale: () => 'en-US',
      },
      fetchUrlJson: async () => ({
        ...manifest,
        package: {
          url: 'https://apps.example.com/nested/app.miniapp',
          sha256: sha256Hex(archiveBytes),
          size: archiveBytes.byteLength,
        },
      }),
      fetchUrlBytes: async () => archiveBytes,
    });

    await module.installFromUrl({ url: 'https://apps.example.com/nested/manifest.json' });
    const asset = await module.readPackageAsset('com.example.nested', './data.json');
    expect(asset.path).toBe('pages/data.json');
  });

  it('installs standalone HTML via wrapSingleHtmlAsMiniApp and updates model slots cleanly', async () => {
    const store = new FileMiniAppStore(createMemoryFs(), {
      persistent: () => ['file:///p'],
      cache: () => ['file:///c'],
    });
    const module = createMiniAppModule({
      hostVersion: '0.9.0',
      store,
      ai: {
        ai: { generateText: jest.fn() },
        cloud: { getState: () => ({ phase: 'idle' }) as never, refresh: jest.fn() },
        models: { getById: async () => null },
        preference: { get: async () => null },
        locale: () => 'en-US',
      },
    });

    const record = await module.installFromHtml({
      html: '<html><head><title>Unit Converter</title></head><body>Hi</body></html>',
    });
    expect(record.id).toBe('local.cherry.unit-converter');

    const updated = await module.updateModelSlots(record.id, {
      defaultModelId: 'openai:gpt-4o',
      quickModelId: 'openai:gpt-4o-mini',
    });
    expect(updated.modelSlots).toEqual({
      defaultModelId: 'openai:gpt-4o',
      quickModelId: 'openai:gpt-4o-mini',
    });
  });
});
