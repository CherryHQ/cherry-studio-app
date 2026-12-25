import { Skia } from '@shopify/react-native-skia';

import { createMiniAppPackTool, MINI_APP_MEDIA_TYPE } from '../miniApp/pack';

jest.mock('expo-file-system', () => {
  const store = new Map<string, Uint8Array>();
  class MockDirectory {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = parts.map((p) => (typeof p === 'string' ? p : p.uri)).join('/');
    }
    get exists() {
      return true;
    }
    create() {}
  }
  class MockFile {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = parts.map((p) => (typeof p === 'string' ? p : p.uri)).join('/');
    }
    get exists() {
      return store.has(this.uri);
    }
    create() {
      store.set(this.uri, new Uint8Array(0));
    }
    open() {
      const chunks: Uint8Array[] = [];
      return {
        writeBytesSync: (chunk: Uint8Array) => {
          chunks.push(chunk.slice());
        },
        close: () => {
          const total = chunks.reduce((sum, c) => sum + c.byteLength, 0);
          const merged = new Uint8Array(total);
          let offset = 0;
          for (const c of chunks) {
            merged.set(c, offset);
            offset += c.byteLength;
          }
          store.set(this.uri, merged);
        },
      };
    }
    delete() {
      store.delete(this.uri);
    }
  }
  return {
    Directory: MockDirectory,
    File: MockFile,
    FileMode: { ReadOnly: 'r', WriteOnly: 'w' },
    Paths: { cache: { uri: 'file:///cache' } },
  };
});

describe('mini_app_pack tool', () => {
  it('validates, auto-fills icon sha256, and emits a managed .miniapp artifact', async () => {
    const createFileEntry = jest.fn(async (input) => ({
      id: '11111111-1111-4111-8111-111111111111',
      filename: input.name,
      mediaType: input.mediaType,
      size: 1234,
      provenance: input.provenance,
      createdAt: 1,
      updatedAt: 1,
    }));

    const tool = createMiniAppPackTool({ createFileEntry } as never, null);
    expect(tool.deferred).toBe(true);
    const result = await tool.execute({
      toolCallId: 'call-1',
      turnId: 'turn-1',
      signal: new AbortController().signal,
      input: {
        files: [
          {
            path: 'manifest.json',
            content: JSON.stringify({
              id: 'local.cherry.habits',
              name: 'Habit Tracker',
              description: 'Track daily habits',
              version: '1.0.0',
              entry: 'index.html',
              icon: { path: 'icon.svg' },
              permissions: ['storage.*'],
              optionalPermissions: ['ai.chat'],
            }),
          },
          { path: 'index.html', content: '<!doctype html><html><body>Habits</body></html>' },
          {
            path: 'icon.svg',
            content:
              '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="20"/></svg>',
          },
        ],
      },
    });

    expect(createFileEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        mediaType: MINI_APP_MEDIA_TYPE,
        name: 'habits.miniapp',
        provenance: 'generated',
      }),
      expect.any(AbortSignal),
    );
    expect(result.value).toMatchObject({
      status: 'packed',
      replaced: false,
      fileEntryId: '11111111-1111-4111-8111-111111111111',
      filename: 'habits.miniapp',
      iconDataUrl: expect.stringContaining('data:image/svg+xml;base64,'),
      manifest: {
        id: 'local.cherry.habits',
        name: 'Habit Tracker',
        version: '1.0.0',
      },
    });
    expect(result.artifacts).toHaveLength(1);
    expect(result.artifacts[0]?.kind).toBe('created');
    expect(result.artifacts[0]?.ref).toEqual({
      kind: 'managed-file',
      fileEntryId: '11111111-1111-4111-8111-111111111111',
    });
  });

  it('auto-wires icon.svg, recomputes stale hashes, and publishes a new version without deleting history', async () => {
    const oldEntryId = '22222222-2222-4222-8222-222222222222';
    const newEntryId = '33333333-3333-4333-8333-333333333333';
    const legacyEntryId = '44444444-4444-4444-8444-444444444444';
    const createFileEntry = jest.fn(async (input) => ({
      id: newEntryId,
      filename: input.name,
      mediaType: input.mediaType,
      size: 2048,
      provenance: input.provenance,
      createdAt: 2,
      updatedAt: 2,
    }));
    const findActiveByName = jest.fn(async () => ({
      currentEntryId: oldEntryId,
      mediaType: MINI_APP_MEDIA_TYPE,
    }));
    const getFolderIdForEntry = jest.fn(async (id: string) =>
      id === legacyEntryId ? null : 'other-folder',
    );
    const miniAppStore = {
      getRecord: jest.fn(async () => ({
        source: { kind: 'agent', fileEntryId: legacyEntryId },
      })),
    };

    const tool = createMiniAppPackTool(
      { createFileEntry, findActiveByName, getFolderIdForEntry } as never,
      null,
      miniAppStore as never,
    );

    const result = await tool.execute({
      toolCallId: 'call-3',
      turnId: 'turn-2',
      signal: new AbortController().signal,
      input: {
        files: [
          {
            path: 'manifest.json',
            content: JSON.stringify({
              id: 'local.cherry.habits',
              name: 'Habit Tracker',
              description: 'Track daily habits',
              version: '1.1.0',
              entry: 'index.html',
              permissions: ['storage.*'],
            }),
          },
          { path: 'index.html', content: '<!doctype html><html><body>Habits v2</body></html>' },
          {
            path: 'icon.svg',
            content:
              '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect x="10" y="10" width="44" height="44" rx="10"/></svg>',
          },
        ],
      },
    });

    expect(createFileEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        baseFileEntryId: legacyEntryId,
        name: 'habits.miniapp',
        aiOperation: 'edit',
      }),
      expect.any(AbortSignal),
    );
    expect(result.value).toMatchObject({
      status: 'packed',
      replaced: true,
      fileEntryId: newEntryId,
      iconDataUrl: expect.stringContaining('data:image/svg+xml;base64,'),
    });
    expect(result.artifacts[0]?.kind).toBe('derived');
  });

  it('supports base_app_id incremental packing while preserving untouched assets and removing requested paths', async () => {
    const enc = new TextEncoder();
    const createFileEntry = jest.fn(async (input) => ({
      id: '99999999-9999-4999-8999-999999999999',
      filename: input.name,
      mediaType: input.mediaType,
      size: 2048,
      provenance: input.provenance,
      createdAt: 2,
      updatedAt: 2,
    }));
    const existingFiles = new Map<string, Uint8Array>([
      [
        'manifest.json',
        enc.encode(
          JSON.stringify({
            id: 'local.cherry.inc',
            name: 'Inc',
            description: 'Incremental test',
            version: '1.0.0',
            entry: 'index.html',
          }),
        ),
      ],
      ['index.html', enc.encode('<html><body>v1</body></html>')],
      ['asset.bin', new Uint8Array([1, 2, 3, 4])],
      ['old.css', enc.encode('body{color:red}')],
    ]);
    const tool = createMiniAppPackTool({ createFileEntry } as never, null, {
      getRecord: jest.fn(async () => null),
      readAllPackageFiles: jest.fn(async () => existingFiles),
    });

    const result = await tool.execute({
      toolCallId: 'call-inc',
      turnId: 'turn-inc',
      signal: new AbortController().signal,
      input: {
        base_app_id: 'local.cherry.inc',
        remove_paths: ['old.css'],
        files: [{ path: 'index.html', content: '<html><body>v2</body></html>' }],
      },
    });
    expect(result.value).toMatchObject({
      status: 'packed',
      fileCount: 3, // manifest.json + index.html + asset.bin (old.css removed)
    });
  });

  it('refreshes stale icon sha256 when editing an existing icon', async () => {
    const createFileEntry = jest.fn(async (input) => ({
      id: '55555555-5555-4555-8555-555555555555',
      filename: input.name,
      mediaType: input.mediaType,
      size: 1000,
      provenance: input.provenance,
      createdAt: 1,
      updatedAt: 1,
    }));
    const tool = createMiniAppPackTool({ createFileEntry } as never, null);
    expect(tool.deferred).toBe(true);
    const result = await tool.execute({
      toolCallId: 'call-4',
      turnId: 'turn-3',
      signal: new AbortController().signal,
      input: {
        files: [
          {
            path: 'manifest.json',
            content: JSON.stringify({
              id: 'local.cherry.stale',
              name: 'Stale Hash',
              description: 'Edited icon',
              version: '1.0.1',
              entry: 'index.html',
              icon: { path: 'icon.svg', sha256: '0'.repeat(64) },
            }),
          },
          { path: 'index.html', content: '<!doctype html><html><body>Hi</body></html>' },
          {
            path: 'icon.svg',
            content:
              '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="16"/></svg>',
          },
        ],
      },
    });
    expect(result.value).toMatchObject({
      status: 'packed',
      iconDataUrl: expect.stringContaining('data:image/svg+xml;base64,'),
    });
  });

  it('rejects a large authorized resource before allocating its body', async () => {
    const id = '66666666-6666-4666-8666-666666666666';
    const readAsBytes = jest.fn();
    const tool = createMiniAppPackTool({ createFileEntry: jest.fn() }, null, undefined, {
      access: { resolveRead: jest.fn().mockResolvedValue(id) },
      resolver: {
        resolveAvailable: jest.fn().mockResolvedValue(new Map([[id, { size: 32 * 1024 * 1024 }]])),
        readAsBytes,
      },
    });
    const result = await tool.execute({
      toolCallId: 'pack-large',
      turnId: 'turn-1',
      signal: new AbortController().signal,
      input: {
        files: [
          { path: 'large.bin', file_entry_id: id },
          { path: 'manifest.json', content: '{}' },
        ],
      },
    });
    expect(result.value).toMatchObject({ status: 'error', code: 'file_too_large' });
    expect(readAsBytes).not.toHaveBeenCalled();
  });

  it('packs files referenced by managed file_entry_id and rejects unauthorized or ambiguous entries', async () => {
    const manifestId = '66666666-6666-4666-8666-666666666666';
    const htmlId = '77777777-7777-4777-8777-777777777777';
    const iconId = '88888888-8888-4888-8888-888888888888';
    const enc = new TextEncoder();
    const contents = new Map<string, Uint8Array>([
      [
        manifestId,
        enc.encode(
          JSON.stringify({
            id: 'local.cherry.sky-raiders',
            name: 'Sky Raiders',
            description: '3D flight combat',
            version: '1.0.0',
            entry: 'index.html',
          }),
        ),
      ],
      [htmlId, enc.encode('<!doctype html><html><body>Sky Raiders</body></html>')],
      [
        iconId,
        enc.encode(
          '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="20"/></svg>',
        ),
      ],
    ]);
    const createFileEntry = jest.fn(async (input) => ({
      id: '99999999-9999-4999-8999-999999999999',
      filename: input.name,
      mediaType: input.mediaType,
      size: 2345,
      provenance: input.provenance,
      createdAt: 1,
      updatedAt: 1,
    }));
    const sourceFiles = {
      access: {
        resolveRead: jest.fn(async ({ file_entry_id }: { file_entry_id?: string }) => {
          if (!file_entry_id || !contents.has(file_entry_id)) {
            throw new Error('The file is not part of this conversation.');
          }
          return file_entry_id;
        }),
      },
      resolver: {
        resolveAvailable: jest.fn(
          async (ids: readonly string[]) =>
            new Map(
              ids
                .filter((id) => contents.has(id))
                .map((id) => [
                  id,
                  {
                    fileEntryId: id,
                    name: id,
                    mediaType: 'text/plain',
                    size: contents.get(id)!.byteLength,
                  },
                ]),
            ),
        ),
        readAsBytes: jest.fn(async (fact: { fileEntryId: string }) =>
          contents.get(fact.fileEntryId),
        ),
      },
    };

    const tool = createMiniAppPackTool(
      { createFileEntry } as never,
      null,
      undefined,
      sourceFiles as never,
    );

    const ok = await tool.execute({
      toolCallId: 'call-ref-ok',
      turnId: 'turn-1',
      signal: new AbortController().signal,
      input: {
        files: [
          { path: 'manifest.json', file_entry_id: manifestId },
          { path: 'index.html', file_entry_id: htmlId },
          { path: 'icon.svg', file_entry_id: iconId },
        ],
      },
    });
    expect(ok.value).toMatchObject({
      status: 'packed',
      filename: 'sky-raiders.miniapp',
      fileCount: 3,
      iconDataUrl: expect.stringContaining('data:image/svg+xml;base64,'),
    });

    const unauthorized = await tool.execute({
      toolCallId: 'call-ref-denied',
      turnId: 'turn-1',
      signal: new AbortController().signal,
      input: {
        files: [
          { path: 'manifest.json', file_entry_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' },
          { path: 'index.html', file_entry_id: htmlId },
        ],
      },
    });
    expect(unauthorized.value).toMatchObject({
      status: 'error',
      code: 'unauthorized_file',
    });

    const both = await tool.execute({
      toolCallId: 'call-ref-both',
      turnId: 'turn-1',
      signal: new AbortController().signal,
      input: {
        files: [
          { path: 'manifest.json', content: '{}', file_entry_id: manifestId },
          { path: 'index.html', file_entry_id: htmlId },
        ],
      },
    });
    expect(both.value).toMatchObject({
      status: 'error',
      code: 'invalid_tool_input',
    });
  });

  it('returns actionable error values when manifest.json is missing or invalid', async () => {
    const tool = createMiniAppPackTool({ createFileEntry: jest.fn() } as never, null);
    const result = await tool.execute({
      toolCallId: 'call-2',
      turnId: 'turn-1',
      signal: new AbortController().signal,
      input: {
        files: [
          { path: 'index.html', content: '<html></html>' },
          { path: 'style.css', content: 'body{}' },
        ],
      },
    });
    expect(result.value).toMatchObject({
      status: 'error',
    });
    expect(result.artifacts).toEqual([]);
  });

  it('normalizes localized manifest maps and rasterizes icon.svg to icon.png when Skia is active', async () => {
    const fakePng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7, 7, 7, 7]);
    const skiaRecord = Skia as unknown as Record<string, unknown>;
    skiaRecord.SVG = {
      MakeFromString: jest.fn(() => ({ dispose: jest.fn() })),
    };
    skiaRecord.Surface = {
      Make: jest.fn(() => ({
        getCanvas: () => ({ clear: jest.fn(), drawSvg: jest.fn() }),
        flush: jest.fn(),
        makeImageSnapshot: () => ({
          encodeToBytes: () => fakePng,
          dispose: jest.fn(),
        }),
        dispose: jest.fn(),
      })),
    };

    try {
      const createFileEntry = jest.fn(async (input) => ({
        id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        filename: input.name,
        mediaType: input.mediaType,
        size: 1500,
        provenance: input.provenance,
        createdAt: 1,
        updatedAt: 1,
      }));
      const tool = createMiniAppPackTool({ createFileEntry } as never, null);
      const result = await tool.execute({
        toolCallId: 'call-skia',
        turnId: 'turn-1',
        signal: new AbortController().signal,
        input: {
          files: [
            {
              path: 'manifest.json',
              content: JSON.stringify({
                id: 'local.cherry.bilingual',
                name: { 'zh-CN': '双语记账', 'en-US': 'Bilingual Ledger' },
                description: {
                  'zh-CN': '支持双端图标与双语',
                  'en-US': 'Cross-platform icon & i18n',
                },
                version: '1.0.0',
                entry: 'index.html',
              }),
            },
            { path: 'index.html', content: '<!doctype html><html><body>Ledger</body></html>' },
            {
              path: 'icon.svg',
              content:
                '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#4F46E5"/><circle cx="32" cy="32" r="16" fill="#FFFFFF"/></svg>',
            },
          ],
        },
      });

      expect(result.value).toMatchObject({
        status: 'packed',
        fileCount: 4, // manifest.json + index.html + icon.svg + rasterized icon.png
        iconDataUrl: expect.stringContaining('data:image/png;base64,'),
        manifest: {
          id: 'local.cherry.bilingual',
          name: { zh: '双语记账', en: 'Bilingual Ledger' },
          description: { zh: '支持双端图标与双语', en: 'Cross-platform icon & i18n' },
        },
      });
    } finally {
      delete skiaRecord.SVG;
      delete skiaRecord.Surface;
    }
  });
});
