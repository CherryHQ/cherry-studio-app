import { strToU8, zipSync } from 'fflate';

import { HttpError } from '@/backend/services/http';
import { cherryinSkillUrl, parseCherryinSkillUrl } from '@/shared/utils/cherryinSkills';

import { createCherryinSkillClient } from '../cherryinSkillClient';
import { createCherryinSkillSource } from '../cherryinSkillSource';
import { SKILL_COLLECTION_ARCHIVE_MAX_COMPRESSED_BYTES } from '../skillArchive';
import { createSkillMarketplace } from '../skillMarketplace';
import { SKILL_FILE_MAX_BYTES, SKILL_PACKAGE_MAX_BYTES } from '../skillPackage';
import type { createGithubSkillSource } from '../skillSources';

const mockRequest = jest.fn();
jest.mock('@/backend/services/http', () => ({
  ...jest.requireActual('@/backend/services/http'),
  createHttpClient: () => ({ request: (request: unknown) => mockRequest(request) }),
}));

const listing = {
  id: 'notes-collection',
  name: { en: 'Notes', zh: '笔记' },
  description: { en: 'Take notes', zh: '记录笔记' },
  longDescription: { en: 'More notes', zh: null },
  author: 'CherryIN',
  version: '1',
  tags: ['collection'],
  mobileSupport: 'supported',
  downloads: 1,
  hasPackage: true,
  packageSize: null,
  sourceUrl: null,
};
const page = (items: unknown[], offset = 0, hasMore = false) => ({
  data: { items, pagination: { offset, limit: 20, hasMore } },
});
const entry = (name: string) =>
  strToU8(`---\nname: ${name}\ndescription: Take notes\n---\nWrite notes.`);

beforeEach(() => {
  mockRequest.mockReset();
});

it('requests the full catalog without filtering mobile support', async () => {
  mockRequest.mockResolvedValueOnce(
    page([listing, { ...listing, id: 'desktop-notes', mobileSupport: 'unsupported' }]),
  );
  const { items } = await createCherryinSkillClient().list({});
  expect(items.map((item) => item.mobileSupport)).toEqual(['supported', 'unsupported']);
  expect(mockRequest.mock.calls[0]![0]).toMatchObject({
    credentials: 'omit',
    query: { limit: 20 },
  });
  expect(mockRequest.mock.calls[0]![0].query).not.toHaveProperty('mobileSupport');
});

it('preserves search, popularity order and pagination without mobile filtering', async () => {
  mockRequest.mockResolvedValueOnce(page([listing], 0, true));
  mockRequest.mockResolvedValueOnce(page([listing], 20));
  const client = createCherryinSkillClient();
  const query = { query: ' notes ' };
  const first = await client.list(query);
  expect(first.nextOffset).toBe(20);
  const result = await client.list({ ...query, offset: first.nextOffset! });
  expect(result.nextOffset).toBeNull();
  expect(mockRequest.mock.calls[1]![0].query).toEqual({
    q: 'notes',
    sort: 'popular',
    offset: 20,
    limit: 20,
  });
});

it('requires the documented mobile-support classification in catalog responses', async () => {
  mockRequest.mockResolvedValueOnce(page([{ ...listing, mobileSupport: 'unknown' }]));
  await expect(createCherryinSkillClient().list({})).rejects.toMatchObject({
    code: 'search-unavailable',
  });
});

it('keeps details addressable when upstream no longer marks an installed Skill as mobile-supported', async () => {
  mockRequest.mockResolvedValueOnce({ data: { ...listing, mobileSupport: 'unsupported' } });
  await expect(createCherryinSkillClient().detail(listing.id)).resolves.toMatchObject({
    mobileSupport: 'unsupported',
  });
  expect(mockRequest.mock.calls[0]![0]).toMatchObject({ path: `/api/skills/${listing.id}` });
  expect(mockRequest.mock.calls[0]![0].query).toBeUndefined();
});

it('prefers CherryIN for Agent discovery and only falls back when the catalog has no match', async () => {
  const client = createCherryinSkillClient();
  const marketplace = createSkillMarketplace({} as ReturnType<typeof createGithubSkillSource>, {
    client,
    source: createCherryinSkillSource(client),
  });
  mockRequest.mockResolvedValueOnce(page([listing]));
  expect((await marketplace.search('notes'))[0]?.url).toBe(cherryinSkillUrl(listing.id));
  expect(mockRequest).toHaveBeenCalledTimes(1);
  for (const items of [[], [{ ...listing, hasPackage: false }]]) {
    mockRequest.mockResolvedValueOnce(page(items));
    mockRequest.mockResolvedValueOnce({
      data: { skills: [{ source: 'o/r', skillId: 'notes', name: 'notes' }] },
    });
    expect((await marketplace.search('notes'))[0]?.url).toBe('https://skills.sh/o/r/notes');
  }
});

it('pins collection bytes and distinct member identities during resolution', async () => {
  const archive = zipSync({
    'wrapper/a/SKILL.md': entry('alpha'),
    'wrapper/a/references/a.md': strToU8('Reference'),
    'wrapper/b/SKILL.md': entry('beta'),
  });
  mockRequest.mockResolvedValueOnce({ data: listing });
  mockRequest.mockResolvedValueOnce({ data: archive.buffer });
  const source = createCherryinSkillSource(createCherryinSkillClient());
  const candidates = await source.resolveUrl(cherryinSkillUrl(listing.id));
  expect(candidates.map((item) => parseCherryinSkillUrl(item.source.url!)?.entryPath)).toEqual([
    'a/SKILL.md',
    'b/SKILL.md',
  ]);
  mockRequest.mockRejectedValue(new Error('Upstream changed or went offline'));
  const acquired = await source.acquire(candidates[0]!);
  expect([...acquired.files.keys()]).toEqual(['SKILL.md', 'references/a.md']);
  expect(acquired.files.get('SKILL.md')).toEqual(entry('alpha'));
  expect(mockRequest).toHaveBeenCalledTimes(2);
});

it.each([
  'https://skills.cherryin.ai.evil.test/?detail=notes',
  'https://skills.cherryin.ai/?detail=notes#..%2FSKILL.md',
  'https://skills.cherryin.ai/?detail=notes#NOT-SKILL.md',
])('rejects an unsupported or unsafe member URL: %s', (url) => {
  expect(parseCherryinSkillUrl(url)).toBeNull();
});

it('resolves and acquires individual skills from a collection exceeding 32 MiB total uncompressed', async () => {
  // 18 skills * 2 MiB stored = 36 MiB total uncompressed (> old 32 MiB archive ceiling),
  // while every individual skill stays well within the 8 MiB per-skill and 2 MiB per-file limits.
  const payload = new Uint8Array(2 * 1024 * 1024);
  const archiveEntries: Record<string, Uint8Array> = {};
  for (let i = 0; i < 18; i++) {
    const id = `skill-${i}`;
    archiveEntries[`bundle/${id}/SKILL.md`] = entry(id);
    archiveEntries[`bundle/${id}/assets/data.bin`] = payload;
  }
  const archive = zipSync(archiveEntries, { level: 0 });
  mockRequest.mockResolvedValueOnce({ data: { ...listing, packageSize: archive.byteLength } });
  mockRequest.mockResolvedValueOnce({ data: archive.buffer });

  const source = createCherryinSkillSource(createCherryinSkillClient());
  const candidates = await source.resolveUrl(cherryinSkillUrl(listing.id));
  expect(candidates).toHaveLength(18);

  const acquired = await source.acquire(candidates[0]!);
  expect(acquired.preflightIssues).toBeUndefined();
  expect(acquired.files.get('SKILL.md')).toEqual(entry('skill-0'));
  expect(acquired.files.get('assets/data.bin')?.byteLength).toBe(payload.byteLength);
});

it('isolates an oversized skill inside a collection with structured preflight issues while keeping valid siblings installable', async () => {
  const oversizedFile = new Uint8Array(SKILL_FILE_MAX_BYTES + 1024);
  const archive = zipSync(
    {
      'bundle/good-skill/SKILL.md': entry('good-skill'),
      'bundle/huge-skill/SKILL.md': entry('huge-skill'),
      'bundle/huge-skill/assets/model.bin': oversizedFile,
    },
    { level: 0 },
  );
  mockRequest.mockResolvedValueOnce({ data: { ...listing, packageSize: archive.byteLength } });
  mockRequest.mockResolvedValueOnce({ data: archive.buffer });

  const source = createCherryinSkillSource(createCherryinSkillClient());
  const candidates = await source.resolveUrl(cherryinSkillUrl(listing.id));
  const good = candidates.find((item) => item.name === 'good-skill')!;
  const huge = candidates.find((item) => item.name === 'huge-skill')!;

  const goodAcquired = await source.acquire(good);
  expect(goodAcquired.preflightIssues).toBeUndefined();
  expect(goodAcquired.files.get('SKILL.md')).toEqual(entry('good-skill'));

  const hugeAcquired = await source.acquire(huge);
  expect(hugeAcquired.preflightIssues).toEqual([
    {
      code: 'file-too-large',
      subject: 'assets/model.bin',
      actual: oversizedFile.byteLength,
      limit: SKILL_FILE_MAX_BYTES,
      unit: 'bytes',
    },
  ]);
  expect(hugeAcquired.files.size).toBe(0);
});

it('maps download RESPONSE_TOO_LARGE to package-too-large with structured limit details', async () => {
  mockRequest.mockResolvedValueOnce({ data: { ...listing, packageSize: null } });
  mockRequest.mockRejectedValueOnce(
    new HttpError('maxContentLength size exceeded', {
      code: 'RESPONSE_TOO_LARGE',
      kind: 'invalid_response',
    }),
  );

  const source = createCherryinSkillSource(createCherryinSkillClient());
  await expect(source.resolveUrl(cherryinSkillUrl(listing.id))).rejects.toMatchObject({
    code: 'package-too-large',
    details: {
      limit: SKILL_COLLECTION_ARCHIVE_MAX_COMPRESSED_BYTES,
      unit: 'bytes',
    },
  });
});

it('reports structured package-too-large preflight issue when a collection member exceeds 8 MiB total', async () => {
  const chunk = new Uint8Array(2 * 1024 * 1024);
  const skillMd = entry('heavy-skill');
  const archive = zipSync(
    {
      'bundle/heavy-skill/SKILL.md': skillMd,
      'bundle/heavy-skill/a.bin': chunk,
      'bundle/heavy-skill/b.bin': chunk,
      'bundle/heavy-skill/c.bin': chunk,
      'bundle/heavy-skill/d.bin': chunk,
    },
    { level: 0 },
  );
  mockRequest.mockResolvedValueOnce({ data: { ...listing, packageSize: archive.byteLength } });
  mockRequest.mockResolvedValueOnce({ data: archive.buffer });

  const source = createCherryinSkillSource(createCherryinSkillClient());
  const candidates = await source.resolveUrl(cherryinSkillUrl(listing.id));
  const acquired = await source.acquire(candidates[0]!);
  expect(acquired.preflightIssues).toEqual([
    {
      code: 'package-too-large',
      subject: String(skillMd.byteLength + 4 * chunk.byteLength),
      actual: skillMd.byteLength + 4 * chunk.byteLength,
      limit: SKILL_PACKAGE_MAX_BYTES,
      unit: 'bytes',
    },
  ]);
});
