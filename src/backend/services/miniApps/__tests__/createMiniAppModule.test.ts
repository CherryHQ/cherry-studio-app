import { zipSync } from 'fflate';

import { CLOUD_PROVIDER_ID, CloudModelSchema, type CloudState } from '@/shared/contracts/cloud';
import {
  createUniqueModelId,
  UniqueModelIdSchema,
  parseUniqueModelId,
} from '@/shared/data/types/model';
import { sha256Hex } from '@/shared/utils/sha256';

import { createMiniAppModule } from '../createMiniAppModule';
import { createStore, enabledModelAccess } from './_miniAppTestStore';

const enc = new TextEncoder();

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

    const { store } = createStore();
    const module = createMiniAppModule({
      hostVersion: '0.9.0',
      store,
      ai: {
        ai: { generateText: jest.fn() },
        cloud: { getState: () => ({ phase: 'idle' }) as never, refresh: jest.fn() },
        ...enabledModelAccess,
        models: { getById: async () => null },
        preference: { get: async () => null },
        locale: () => 'zh-CN',
      },
      fetchUrlJson: async () => ({
        ...manifest,
        name: { 'zh-CN': '六顶思考帽', en: 'Six Hats' },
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
      { reviewed: preview, grantedOptionalPermissions: ['ai.chat'] },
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

    const readPackage = jest.spyOn(store, 'readAllPackageFiles');
    const [asset] = await Promise.all([
      runtime.readAsset('./data.json'),
      runtime.readAsset('./app.js'),
    ]);
    expect(readPackage).not.toHaveBeenCalled();
    expect(asset.mediaType).toBe('application/json');
    expect(asset.size).toBe(17);

    const host = { isForegroundVisible: () => true, runtimeKey: runtime.runtimeKey };
    await module.setPermission(installed.id, 'storage.set', false);
    await expect(
      module.invokeCapability(installed.id, 'storage.set', { key: 'k', value: 'v' }, host),
    ).rejects.toMatchObject({ code: 'PermissionDenied' });
    await expect(
      module.installFromUrl(
        { url: 'https://apps.example.com/council/manifest.json' },
        { reviewed: { ...preview, digest: '0'.repeat(64) } },
      ),
    ).rejects.toMatchObject({ code: 'PermissionDenied' });
    await module.installFromUrl(
      { url: 'https://apps.example.com/council/manifest.json' },
      { reviewed: preview },
    );
    await expect(
      module.invokeCapability(installed.id, 'storage.keys', {}, host),
    ).rejects.toMatchObject({ code: 'Cancelled' });
  });

  it('resolves dynamic assets relative to nested manifest.entry directory', async () => {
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
    const { store } = createStore();
    const module = createMiniAppModule({
      hostVersion: '0.9.0',
      store,
      ai: {
        ai: { generateText: jest.fn() },
        cloud: { getState: () => ({ phase: 'idle' }) as never, refresh: jest.fn() },
        ...enabledModelAccess,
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

    const input = { url: 'https://apps.example.com/nested/manifest.json' };
    await module.installFromUrl(input, { reviewed: await module.previewFromUrl(input) });
    const runtime = await module.loadRuntimeDocument('com.example.nested', {
      colorScheme: 'light',
      locale: 'en',
    });
    const asset = await runtime.readAsset('./data.json');
    expect(asset.path).toBe('pages/data.json');
  });

  it('installs standalone HTML via wrapSingleHtmlAsMiniApp and updates model slots cleanly', async () => {
    const { store } = createStore();
    const cloudId = createUniqueModelId(CLOUD_PROVIDER_ID, 'guest');
    const guest = CloudModelSchema.parse({
      id: 'guest',
      requires_plan: false,
      requires_login: false,
      available_features: ['chat'],
    });
    const state: CloudState = {
      phase: 'signed_out',
      guestCatalog: 'ready',
      models: [guest],
      isRefreshing: false,
      account: null,
      plans: null,
    };
    const module = createMiniAppModule({
      hostVersion: '0.9.0',
      store,
      ai: {
        ai: { generateText: jest.fn() },
        cloud: { getState: () => state, refresh: jest.fn() },
        ...enabledModelAccess,
        models: {
          getById: async (key) => {
            const id = UniqueModelIdSchema.parse(key);
            return {
              id,
              ...parseUniqueModelId(id),
              name: id,
              isDeprecated: false,
              isEnabled: true,
              isHidden: false,
              capabilities: [],
              supportsStreaming: true,
            };
          },
        },
        preference: { get: async () => null },
        locale: () => 'en-US',
      },
    });

    const input = {
      html: '<html><head><title>Unit Converter</title></head><body>Hi</body></html>',
    };
    const record = await module.installFromHtml(input, {
      reviewed: await module.previewFromHtml(input),
    });
    expect(record.id).toBe('local.cherry.unit-converter');
    await module.setPermission(record.id, 'ai.chat', true);
    const updatedApp = await module.installFromHtml(input, {
      reviewed: { updateAppId: record.id },
      grantedOptionalPermissions: ['clipboard.write'],
    });
    expect(updatedApp.grantedPermissions).toContain('ai.chat');
    expect(updatedApp.grantedPermissions).not.toContain('clipboard.write');
    const document = await module.loadRuntimeDocument(record.id, {
      colorScheme: 'light',
      locale: 'en',
    });
    const host = { isForegroundVisible: () => true, runtimeKey: document.runtimeKey };
    await module.clearData(record.id);
    expect((await module.get(record.id))?.runtimeKey).not.toBe(document.runtimeKey);
    await expect(document.readAsset('./index.html')).rejects.toMatchObject({ code: 'Cancelled' });
    await expect(
      module.invokeCapability(record.id, 'storage.set', { key: 'stale', value: '1' }, host),
    ).rejects.toMatchObject({ code: 'Cancelled' });
    expect(await store.storageKeys(record.id)).toEqual({ keys: [] });
    const reviewed = await module.previewFromHtml(input);
    await expect(
      module.installFromHtml({ ...input, html: input.html.replace('Hi', 'Changed') }, { reviewed }),
    ).rejects.toMatchObject({ code: 'PermissionDenied' });
    await module.setPermission(record.id, 'storage.get', false);
    await expect(
      module.installFromHtml(input, { reviewed: { updateAppId: record.id } }),
    ).rejects.toMatchObject({ code: 'PermissionDenied' });

    const updated = await module.updateModelSlots(record.id, {
      defaultModelId: 'openai::gpt-4o',
      quickModelId: 'openai::gpt-4o-mini',
    });
    expect(updated.modelSlots).toEqual({
      defaultModelId: 'openai::gpt-4o',
      quickModelId: 'openai::gpt-4o-mini',
    });

    await expect(
      module.updateModelSlots(record.id, {
        defaultModelId: null,
        quickModelId: cloudId,
      }),
    ).rejects.toMatchObject({ code: 'Unavailable' });
    expect((await module.get(record.id))?.modelSlots).toEqual(updated.modelSlots);

    guest.available_features = ['chat', 'translate'];
    const accepted = await module.updateModelSlots(record.id, {
      defaultModelId: null,
      quickModelId: cloudId,
    });
    expect(accepted.modelSlots).toEqual({ defaultModelId: null, quickModelId: cloudId });
    const capabilities = () =>
      module.invokeCapability(
        record.id,
        'ai.getCapabilities',
        { model: 'quick' },
        {
          isForegroundVisible: () => true,
          runtimeKey: accepted.runtimeKey,
        },
      );
    await expect(capabilities()).resolves.toMatchObject({ available: true });
    guest.available_features = ['chat'];
    await expect(capabilities()).resolves.toEqual({ available: false });
  });

  it('fetches and verifies package.iconUrl during previewFromUrl and degrades to null on hash mismatch', async () => {
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 8, 7, 6]);
    const iconHash = sha256Hex(pngBytes);
    const manifest = {
      id: 'com.example.with-icon',
      name: { zh: '带图标应用', en: 'Icon App' },
      description: { zh: '预览图标校验', en: 'Preview icon check' },
      version: '1.0.0',
      entry: 'index.html',
      icon: { path: 'icon.png', sha256: iconHash },
    };
    const { store } = createStore();
    let servedIcon = pngBytes;

    const module = createMiniAppModule({
      hostVersion: '0.9.0',
      store,
      ai: {
        ai: { generateText: jest.fn() },
        cloud: { getState: () => ({ phase: 'idle' }) as never, refresh: jest.fn() },
        ...enabledModelAccess,
        models: { getById: async () => null },
        preference: { get: async () => null },
        locale: () => 'zh-CN',
      },
      fetchUrlJson: async () => ({
        ...manifest,
        package: {
          url: 'https://apps.example.com/with-icon/app.miniapp',
          iconUrl: 'https://apps.example.com/with-icon/icon.png',
          sha256: 'a'.repeat(64),
          size: 2048,
        },
      }),
      fetchUrlBytes: async () => servedIcon,
    });

    const okPreview = await module.previewFromUrl({
      url: 'https://apps.example.com/with-icon/manifest.json',
    });
    expect(okPreview.iconDataUrl).toContain('data:image/png;base64,');

    servedIcon = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const badHashPreview = await module.previewFromUrl({
      url: 'https://apps.example.com/with-icon/manifest.json',
    });
    expect(badHashPreview.iconDataUrl).toBeNull();
  });
});
