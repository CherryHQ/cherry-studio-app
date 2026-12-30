import { strToU8, zipSync } from 'fflate';

import { HttpError } from '@/backend/services/http';
import { cherryinSkillUrl, parseCherryinSkillUrl } from '@/shared/utils/cherryinSkills';

import { createCherryinSkillClient } from '../cherryinSkillClient';
import { createCherryinSkillSource } from '../cherryinSkillSource';
import { SKILL_COLLECTION_ARCHIVE_MAX_COMPRESSED_BYTES } from '../skillArchive';
import { createSkillMarketplace } from '../skillMarketplace';
import {
  SKILL_FILE_MAX_BYTES,
  SKILL_PACKAGE_MAX_BYTES,
  SKILL_PACKAGE_MAX_FILES,
} from '../skillPackage';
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
    domain: 'Other',
    githubRepoUrl: null,
    icon: null,
    mobileSupport: 'unsupported',
  });
  expect(mockRequest.mock.calls[0]![0]).toMatchObject({ path: `/api/skills/${listing.id}` });
  expect(mockRequest.mock.calls[0]![0].query).toBeUndefined();
});

it('preserves domain, githubRepoUrl, and icon metadata and emits progress only after the first page', async () => {
  const firstItem = {
    ...listing,
    id: 'skill-a',
    domain: 'Design',
    githubRepoUrl: 'https://github.com/anthropics/skills',
    icon: 'palette',
  };
  const secondItem = {
    ...listing,
    id: 'skill-b',
    domain: 'Documentation',
    githubRepoUrl: null,
    icon: null,
  };
  const thirdItem = {
    ...listing,
    id: 'skill-c',
    domain: 'Automation',
    githubRepoUrl: null,
    icon: 'workflow',
  };
  mockRequest.mockResolvedValueOnce({
    data: { items: [firstItem], pagination: { offset: 0, limit: 100, hasMore: true } },
  });
  mockRequest.mockResolvedValueOnce({
    data: { items: [secondItem], pagination: { offset: 100, limit: 100, hasMore: true } },
  });
  mockRequest.mockResolvedValueOnce({
    data: { items: [thirdItem], pagination: { offset: 200, limit: 100, hasMore: false } },
  });

  const progress: string[][] = [];
  const items = await createCherryinSkillClient().listAll({
    onProgress: (partial) => progress.push(partial.map((item) => item.id)),
  });

  expect(progress).toEqual([['skill-a']]);
  expect(items).toMatchObject([
    {
      id: 'skill-a',
      domain: 'Design',
      githubRepoUrl: 'https://github.com/anthropics/skills',
      icon: 'palette',
    },
    {
      id: 'skill-b',
      domain: 'Documentation',
      githubRepoUrl: null,
      icon: null,
    },
    {
      id: 'skill-c',
      domain: 'Automation',
      githubRepoUrl: null,
      icon: 'workflow',
    },
  ]);
  expect(mockRequest.mock.calls[0]![0].query).toMatchObject({ offset: 0, limit: 100 });
  expect(mockRequest.mock.calls[1]![0].query).toMatchObject({ offset: 100, limit: 100 });
  expect(mockRequest.mock.calls[2]![0].query).toMatchObject({ offset: 200, limit: 100 });
});

it('caches CherryIN skill details in memory across repeated reads', async () => {
  const client = createCherryinSkillClient();
  const marketplace = createSkillMarketplace({} as ReturnType<typeof createGithubSkillSource>, {
    client,
    source: createCherryinSkillSource(client),
  });
  mockRequest.mockResolvedValueOnce({ data: listing });

  const first = await marketplace.getCherryin(listing.id);
  const second = await marketplace.getCherryin(listing.id);

  expect(first).toEqual(second);
  expect(mockRequest).toHaveBeenCalledTimes(1);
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
  expect(acquired).toEqual({
    ok: true,
    expectedName: 'alpha',
    files: new Map([
      ['SKILL.md', entry('alpha')],
      ['references/a.md', strToU8('Reference')],
    ]),
  });
  expect(mockRequest).toHaveBeenCalledTimes(2);
});

it.each([
  'https://skills.cherryin.ai.evil.test/?detail=notes',
  'https://skills.cherryin.ai/?detail=notes#..%2FSKILL.md',
  'https://skills.cherryin.ai/?detail=notes#NOT-SKILL.md',
])('rejects an unsupported or unsafe member URL: %s', (url) => {
  expect(parseCherryinSkillUrl(url)).toBeNull();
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

  await expect(source.acquire(good)).resolves.toMatchObject({
    ok: true,
    files: new Map([['SKILL.md', entry('good-skill')]]),
  });
  await expect(source.acquire(huge)).resolves.toEqual({
    ok: false,
    issues: [
      {
        code: 'file-too-large',
        subject: 'assets/model.bin',
        size: { actual: oversizedFile.byteLength, limit: SKILL_FILE_MAX_BYTES, unit: 'bytes' },
      },
    ],
  });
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
      archive: true,
      actual: undefined,
      limit: SKILL_COLLECTION_ARCHIVE_MAX_COMPRESSED_BYTES,
      unit: 'bytes',
    },
  });
});

it('reports full member totals when its expanded bytes and file count exceed limits', async () => {
  const chunk = new Uint8Array(SKILL_FILE_MAX_BYTES);
  const skillMd = entry('heavy-skill');
  const emptyFiles = Object.fromEntries(
    Array.from({ length: SKILL_PACKAGE_MAX_FILES }, (_, index) => [
      `bundle/heavy-skill/empty-${index}.txt`,
      new Uint8Array(),
    ]),
  );
  const archive = zipSync({
    ...emptyFiles,
    'bundle/heavy-skill/SKILL.md': skillMd,
    'bundle/heavy-skill/a.bin': chunk,
    'bundle/heavy-skill/b.bin': chunk,
    'bundle/heavy-skill/c.bin': chunk,
    'bundle/heavy-skill/d.bin': chunk,
  });

  mockRequest.mockResolvedValueOnce({ data: { ...listing, packageSize: archive.byteLength } });
  mockRequest.mockResolvedValueOnce({ data: archive.buffer });

  const source = createCherryinSkillSource(createCherryinSkillClient());
  const [candidate] = await source.resolveUrl(cherryinSkillUrl(listing.id));
  await expect(source.acquire(candidate!)).resolves.toEqual({
    ok: false,
    issues: [
      {
        code: 'too-many-files',
        subject: null,
        size: {
          actual: SKILL_PACKAGE_MAX_FILES + 5,
          limit: SKILL_PACKAGE_MAX_FILES,
          unit: 'files',
        },
      },
      {
        code: 'package-too-large',
        subject: null,
        size: {
          actual: skillMd.byteLength + 4 * chunk.byteLength,
          limit: SKILL_PACKAGE_MAX_BYTES,
          unit: 'bytes',
        },
      },
    ],
  });
});

it('resolves a specified member even when catalog size and unrelated expanded size exceed the old ceilings', async () => {
  const archive = zipSync({
    'bundle/bad/SKILL.md': entry('bad'),
    'bundle/good/SKILL.md': entry('good'),
  });
  const view = new DataView(archive.buffer);
  const directory = view.getUint32(archive.length - 6, true);
  view.setUint32(directory + 24, 300 * 1024 * 1024, true);
  mockRequest.mockResolvedValueOnce({
    data: { ...listing, packageSize: SKILL_COLLECTION_ARCHIVE_MAX_COMPRESSED_BYTES + 1 },
  });
  mockRequest.mockResolvedValueOnce({ data: archive.buffer });

  const source = createCherryinSkillSource(createCherryinSkillClient());
  const [candidate, other] = await source.resolveUrl(cherryinSkillUrl(listing.id, 'good/SKILL.md'));
  expect(other).toBeUndefined();
  await expect(source.acquire(candidate!)).resolves.toMatchObject({
    ok: true,
    expectedName: 'good',
  });
});
