import { createSkillMarketplace } from '../skillMarketplace';
import type { createGithubSkillSource } from '../skillSources';

const mockRequest = jest.fn();
jest.mock('@/backend/services/http', () => ({
  createHttpClient: () => ({ request: (request: unknown) => mockRequest(request) }),
}));

const mockSnapshotFiles = new Map<string, string>();
jest.mock('expo-file-system', () => {
  const join = (parts: (string | { uri: string })[]) =>
    parts.map((part) => (typeof part === 'string' ? part : part.uri).replace(/\/$/, '')).join('/');
  class MockDirectory {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = join(parts);
    }
    create() {}
  }
  class MockFile {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = join(parts);
    }
    get exists() {
      return mockSnapshotFiles.has(this.uri);
    }
    get size() {
      return mockSnapshotFiles.get(this.uri)?.length ?? 0;
    }
    get name() {
      return this.uri.slice(this.uri.lastIndexOf('/') + 1);
    }
    get parentDirectory() {
      return new MockDirectory(this.uri.slice(0, this.uri.lastIndexOf('/')));
    }
    create() {
      mockSnapshotFiles.set(this.uri, '');
    }
    writeSync(body: string) {
      mockSnapshotFiles.set(this.uri, body);
    }
    async text() {
      const body = mockSnapshotFiles.get(this.uri);
      if (body === undefined) throw new Error('File not found');
      return body;
    }
    async move(destination: MockFile) {
      mockSnapshotFiles.set(destination.uri, await this.text());
      mockSnapshotFiles.delete(this.uri);
    }
  }
  return { File: MockFile, Paths: { cache: '/cache' } };
});

let marketplace: ReturnType<typeof createSkillMarketplace>;

beforeEach(() => {
  mockRequest.mockReset();
  mockSnapshotFiles.clear();
  marketplace = createSkillMarketplace({} as ReturnType<typeof createGithubSkillSource>);
});

describe('skills.sh listings', () => {
  it('lists the most installed GitHub-hosted Skills in registry order and persists snapshot', async () => {
    mockRequest.mockResolvedValueOnce({
      data: {
        skills: [
          {
            source: 'vercel-labs/skills',
            skillId: 'find-skills',
            name: 'find-skills',
            installs: 9,
          },
          { source: 'open.feishu.cn', skillId: 'lark-wiki', name: 'lark-wiki', installs: 8 },
          { source: 'o/r', skillId: 'nested/skill', name: 'nested', installs: 7 },
          { source: 'o/r', skillId: 'notes', name: 'notes', installs: 'many' },
        ],
      },
    });

    const refreshed = await marketplace.refreshPopular();
    expect(refreshed.items).toEqual([
      {
        name: 'find-skills',
        source: 'vercel-labs/skills',
        url: 'https://skills.sh/vercel-labs/skills/find-skills',
        installs: 9,
      },
      { name: 'notes', source: 'o/r', url: 'https://skills.sh/o/r/notes' },
    ]);
    expect(mockRequest.mock.calls[0]![0]).toMatchObject({
      method: 'GET',
      path: '/api/skills/all-time/0',
    });
    await expect(marketplace.readCachedPopular()).resolves.toEqual(refreshed);
  });

  it('bounds the popular list to one screen of rows', async () => {
    mockRequest.mockResolvedValueOnce({
      data: {
        skills: Array.from({ length: 200 }, (_, index) => ({
          source: 'o/r',
          skillId: `skill-${index}`,
          name: `skill-${index}`,
          installs: 200 - index,
        })),
      },
    });

    const { items: listings } = await marketplace.refreshPopular();

    expect(listings).toHaveLength(50);
    expect(listings[0]!.name).toBe('skill-0');
  });

  it('drops in-memory cached snapshot when disk cache files are cleared externally', async () => {
    mockRequest.mockResolvedValueOnce({
      data: {
        skills: [{ source: 'o/r', skillId: 'notes', name: 'notes', installs: 5 }],
      },
    });
    await marketplace.refreshPopular();
    expect(await marketplace.readCachedPopular()).not.toBeNull();

    mockSnapshotFiles.clear();
    await expect(marketplace.readCachedPopular()).resolves.toBeNull();
  });

  it('searches by keywords with the same listing rules', async () => {
    mockRequest.mockResolvedValueOnce({
      data: {
        skills: [
          { id: 'o/r/notes', source: 'o/r', skillId: 'notes', name: 'notes', installs: 3 },
          {
            id: 'open.feishu.cn/lark-wiki',
            source: 'open.feishu.cn',
            skillId: 'lark-wiki',
            name: 'lark-wiki',
          },
        ],
      },
    });

    await expect(marketplace.search('notes')).resolves.toEqual([
      { name: 'notes', source: 'o/r', url: 'https://skills.sh/o/r/notes', installs: 3 },
    ]);
    expect(mockRequest.mock.calls[0]![0]).toMatchObject({
      path: '/api/search',
      query: { q: 'notes', limit: '20' },
    });
  });

  it('reports an unreachable or malformed registry as unavailable', async () => {
    mockRequest.mockRejectedValueOnce(new Error('offline'));
    await expect(marketplace.refreshPopular()).rejects.toMatchObject({
      code: 'search-unavailable',
    });

    mockRequest.mockResolvedValueOnce({ data: { items: [] } });
    await expect(marketplace.refreshPopular()).rejects.toMatchObject({
      code: 'search-unavailable',
    });
  });

  it('aborts in-flight refreshes when disposed', async () => {
    mockRequest.mockImplementationOnce(
      ({ signal }: { signal?: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(signal.reason ?? new Error('aborted')));
        }),
    );

    const pending = marketplace.refreshPopular();
    await marketplace.dispose();
    await expect(pending).rejects.toThrow();
  });
});
