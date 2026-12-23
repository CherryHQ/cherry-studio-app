import type { MiniAppRecord } from '@/shared/miniApp';

import { createMiniAppReadTool, type MiniAppReadStorePort } from '../miniAppReadTool';

const encoder = new TextEncoder();

function makeRecord(overrides: Partial<MiniAppRecord> = {}): MiniAppRecord {
  return {
    id: 'local.cherry.trip',
    manifest: {
      id: 'local.cherry.trip',
      name: { en: 'Trip Planner', 'zh-CN': '旅行规划' },
      description: { en: 'Track itinerary' },
      version: '1.0.0',
      entry: 'index.html',
    },
    requiredPermissions: ['storage.get', 'storage.set'],
    optionalPermissions: [],
    runtimeKey: 'test',
    grantedPermissions: ['storage.get', 'storage.set'],
    networkHosts: [],
    modelSlots: {},
    pinned: true,
    iconDataUrl: null,
    source: { kind: 'agent' },
    packageSizeBytes: 120,
    installedAt: 1,
    updatedAt: 2,
    lastOpenedAt: null,
    ...overrides,
  };
}

describe('createMiniAppReadTool', () => {
  const signal = new AbortController().signal;

  it('lists installed MiniApps with storage key names when appId is omitted', async () => {
    const store: MiniAppReadStorePort = {
      listRecords: jest.fn().mockResolvedValue([makeRecord()]),
      getRecord: jest.fn(),
      readAllPackageFiles: jest.fn(),
      storageKeys: jest.fn().mockResolvedValue({ keys: ['trips', 'prefs'] }),
    };

    const tool = createMiniAppReadTool(store);
    expect(tool.deferred).toBe(true);
    const result = await tool.execute({
      toolCallId: 'c1',
      turnId: 't1',
      input: {},
      signal,
    });
    expect(result.value).toEqual({
      apps: [
        {
          id: 'local.cherry.trip',
          name: 'Trip Planner',
          description: 'Track itinerary',
          version: '1.0.0',
          pinned: true,
          storageKeys: ['trips', 'prefs'],
        },
      ],
    });
  });

  it('returns UTF-8 text files and skips binary assets when appId is provided', async () => {
    const files = new Map<string, Uint8Array>([
      ['manifest.json', encoder.encode('{"id":"local.cherry.trip"}')],
      ['index.html', encoder.encode('<html><body>Trip</body></html>')],
      ['assets/cover.png', new Uint8Array([137, 80, 78, 71])],
    ]);
    const store: MiniAppReadStorePort = {
      listRecords: jest.fn(),
      getRecord: jest.fn().mockResolvedValue(makeRecord()),
      readAllPackageFiles: jest.fn().mockResolvedValue(files),
      storageKeys: jest.fn().mockResolvedValue({ keys: ['trips'] }),
    };

    const tool = createMiniAppReadTool(store);
    expect(tool.deferred).toBe(true);
    const result = await tool.execute({
      toolCallId: 'c2',
      turnId: 't1',
      input: { appId: 'local.cherry.trip' },
      signal,
    });
    expect(result.value).toMatchObject({
      id: 'local.cherry.trip',
      storageKeys: ['trips'],
      files: [
        { path: 'assets/cover.png', binary: true, size: 4 },
        { path: 'index.html', content: '<html><body>Trip</body></html>' },
        { path: 'manifest.json', content: '{"id":"local.cherry.trip"}' },
      ],
    });
  });
});
