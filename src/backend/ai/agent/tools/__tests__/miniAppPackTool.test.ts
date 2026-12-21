import { createMiniAppPackTool, MINI_APP_MEDIA_TYPE } from '../miniAppPackTool';

jest.mock('expo-file-system', () => {
  const store = new Map<string, Uint8Array>();
  class MockDirectory {
    uri: string;
    constructor(...parts: Array<string | { uri: string }>) {
      this.uri = parts.map((p) => (typeof p === 'string' ? p : p.uri)).join('/');
    }
    get exists() {
      return true;
    }
    create() {}
  }
  class MockFile {
    uri: string;
    constructor(...parts: Array<string | { uri: string }>) {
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
          { path: 'icon.svg', content: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' },
        ],
      },
    });

    expect(createFileEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        mediaType: MINI_APP_MEDIA_TYPE,
        name: 'habits-1.0.0.miniapp',
        provenance: 'generated',
      }),
      expect.any(AbortSignal),
    );
    expect(result.value).toMatchObject({
      status: 'packed',
      fileEntryId: '11111111-1111-4111-8111-111111111111',
      filename: 'habits-1.0.0.miniapp',
      manifest: {
        id: 'local.cherry.habits',
        name: 'Habit Tracker',
        version: '1.0.0',
      },
    });
    expect(result.artifacts).toHaveLength(1);
    expect(result.artifacts[0]?.ref).toEqual({
      kind: 'managed-file',
      fileEntryId: '11111111-1111-4111-8111-111111111111',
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
});
