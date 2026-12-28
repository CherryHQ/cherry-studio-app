import type { CherryinSkill } from '@/shared/contracts/skillMarketplace';
import type { SkillListing } from '@/shared/contracts/skills';

import {
  readCherryinCatalogSnapshot,
  readPopularSkillsSnapshot,
  writeCherryinCatalogSnapshot,
  writePopularSkillsSnapshot,
} from '../skillMarketplaceSnapshot';

jest.mock('expo-file-system', () => {
  const state = { files: new Map<string, string>(), failMove: false };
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
      return state.files.has(this.uri);
    }
    get size() {
      return state.files.get(this.uri)?.length ?? 0;
    }
    get name() {
      return this.uri.slice(this.uri.lastIndexOf('/') + 1);
    }
    get parentDirectory() {
      return new MockDirectory(this.uri.slice(0, this.uri.lastIndexOf('/')));
    }
    create() {
      state.files.set(this.uri, '');
    }
    writeSync(body: string) {
      state.files.set(this.uri, body);
    }
    async text() {
      const body = state.files.get(this.uri);
      if (body === undefined) throw new Error('File not found');
      return body;
    }
    async move(destination: MockFile) {
      state.files.delete(destination.uri);
      if (state.failMove) throw new Error('Move interrupted');
      state.files.set(destination.uri, await this.text());
      state.files.delete(this.uri);
    }
  }
  return { File: MockFile, Paths: { cache: '/cache' }, testState: state };
});

const { testState } = jest.requireMock<{
  testState: { files: Map<string, string>; failMove: boolean };
}>('expo-file-system');

function skill(id: string): CherryinSkill {
  return {
    id,
    name: { en: `Skill ${id}`, zh: `技能 ${id}` },
    description: { en: `Description ${id}`, zh: null },
    domain: 'Developer Tools',
    author: 'CherryIN',
    version: '1.0.0',
    tags: ['dev'],
    mobileSupport: 'supported',
    downloads: 10,
    hasPackage: true,
    packageSize: 2048,
    githubRepoUrl: 'https://github.com/anthropics/skills',
    sourceUrl: 'https://github.com/anthropics/skills',
    icon: null,
  };
}

function listing(name: string): SkillListing {
  return {
    name,
    source: 'vercel-labs/skills',
    url: `https://skills.sh/vercel-labs/skills/${name}`,
    installs: 100,
  };
}

beforeEach(() => {
  testState.files.clear();
  testState.failMove = false;
});

it('keeps the previous CherryIN snapshot intact when an inactive-slot move is interrupted', async () => {
  const first = await writeCherryinCatalogSnapshot([skill('a')], null);
  const second = await writeCherryinCatalogSnapshot([skill('b')], first);
  testState.failMove = true;
  await expect(writeCherryinCatalogSnapshot([skill('c')], second)).rejects.toThrow(
    'Move interrupted',
  );
  await expect(readCherryinCatalogSnapshot()).resolves.toEqual(second);
});

it('recovers from corrupt or incompatible snapshot slots', async () => {
  const first = await writeCherryinCatalogSnapshot([skill('a')], null);
  testState.files.set('/cache/skill-marketplace/cherryin-b.json', '{broken');
  await expect(readCherryinCatalogSnapshot()).resolves.toEqual(first);
});

it('round-trips skills.sh popular snapshots with monotonic fetchedAt', async () => {
  const clock = jest.spyOn(Date, 'now').mockReturnValue(5000);
  try {
    const first = await writePopularSkillsSnapshot([listing('find-skills')], null);
    clock.mockReturnValue(2000);
    const second = await writePopularSkillsSnapshot([listing('agent-browser')], first);
    expect(second.fetchedAt).toBe(5001);
    await expect(readPopularSkillsSnapshot()).resolves.toEqual(second);
  } finally {
    clock.mockRestore();
  }
});
