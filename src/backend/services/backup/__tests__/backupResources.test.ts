import { Directory, File } from 'expo-file-system';

import { describeDatabase, restoredFile, validateResourceReferences } from '../backupResources';

const digest = 'a'.repeat(64);
let mockHasSkills = true;
let mockInstalled = false;
const packageKey = '10000000-0000-4000-8000-000000000001';
const dataKey = '10000000-0000-4000-8000-000000000002';
const mockDb = {
  getFirstAsync: jest.fn(async (sql: string) => {
    if (sql.includes('sqlite_master') && sql.includes('mini_app_installation'))
      return mockInstalled ? { name: 'mini_app_installation' } : null;
    if (mockInstalled && sql.includes('COUNT(*) AS count FROM mini_app')) return { count: 1 };
    if (sql.includes('COUNT(*)')) return { count: 0 };
    if (sql.includes('sqlite_master')) return mockHasSkills ? { name: 'agent_global_skill' } : null;
    return null;
  }),
  getAllAsync: jest.fn(async (sql: string) => {
    if (sql.includes('FROM agent WHERE')) return [];
    if (sql.includes('FROM agent LIMIT')) return [{ id: packageKey }];
    if (sql.includes('FROM mini_app_installation')) return [{ packageKey, dataKey }];
    if (!sql.includes('FROM agent_global_skill')) return [];
    return [
      {
        folderName: 'brief',
        contentHash: digest,
        manifest: JSON.stringify([
          { path: 'SKILL.md', size: 20, digest },
          { path: 'references/format.md', size: 30, digest },
        ]),
      },
    ];
  }),
};

jest.mock('@/backend/data/db/backupDatabase', () => ({
  withBackupDatabase: (_file: unknown, run: (db: typeof mockDb) => unknown) => run(mockDb),
}));

beforeEach(() => {
  mockHasSkills = true;
  mockInstalled = false;
});

test('requires complete installed packages, including nested resources', async () => {
  const description = await describeDatabase(new File('file:///backup/database/cherry.db'));
  expect(description.requiredPaths).toEqual(
    ['SKILL.md', 'references/format.md'].map((path) => `skills/brief/${digest}/${path}`),
  );
  const manifest = {
    counts: description.counts,
    entries: description.requiredPaths.slice(1).map((path) => ({ path, size: 20, sha256: digest })),
  };
  await expect(
    validateResourceReferences(new Directory('file:///backup'), manifest),
  ).rejects.toMatchObject({ code: 'invalid' });
});

test('accepts an older database that predates Skill installation', async () => {
  mockHasSkills = false;
  expect(
    (await describeDatabase(new File('file:///backup/database/cherry.db'))).requiredPaths,
  ).toEqual([]);
});

test('requires the live MiniApp archive and maps private data into the destination generation', async () => {
  mockInstalled = true;
  mockHasSkills = false;
  const root = new Directory('file:///backup');
  const description = await describeDatabase(new File(root, 'database/cherry.db'));
  expect(description.requiredPaths).toEqual(['miniapps/packages/' + packageKey + '.miniapp']);
  expect(restoredFile(root, 'miniapps/data/' + dataKey + '/photo.jpg').uri).toContain(
    '/Data/MiniApps/data/' + dataKey + '/photo.jpg',
  );
  await expect(
    validateResourceReferences(root, { counts: description.counts, entries: [] }),
  ).rejects.toMatchObject({ code: 'invalid' });
});

test('rejects private data for an app absent from the restored database', async () => {
  mockHasSkills = false;
  const root = new Directory('file:///backup');
  const { counts } = await describeDatabase(new File(root, 'database/cherry.db'));
  const entries = [{ path: 'miniapps/data/' + dataKey + '/photo.jpg', size: 100, sha256: digest }];
  await expect(validateResourceReferences(root, { counts, entries })).rejects.toMatchObject({
    code: 'invalid',
  });
});

test('maps per-Agent memory into Data/Agents and rejects orphaned memory files', async () => {
  mockHasSkills = false;
  const root = new Directory('file:///backup');
  const { counts } = await describeDatabase(new File(root, 'database/cherry.db'));
  expect(restoredFile(root, `agent-memory/${packageKey}/MEMORY.md`).uri).toContain(
    `/Data/Agents/${packageKey}/MEMORY.md`,
  );
  const validEntries = [{ path: `agent-memory/${packageKey}/MEMORY.md`, size: 64, sha256: digest }];
  await expect(
    validateResourceReferences(root, { counts, entries: validEntries }),
  ).resolves.toBeUndefined();
  const orphanEntries = [{ path: `agent-memory/${dataKey}/MEMORY.md`, size: 64, sha256: digest }];
  await expect(
    validateResourceReferences(root, { counts, entries: orphanEntries }),
  ).rejects.toMatchObject({ code: 'invalid' });
});
