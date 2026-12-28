import { randomUUID as mockRandomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

import { strToU8, zipSync } from 'fflate';

import { installTestHost, uninstallTestHost } from '@/backend/core/testHost';
import { PreferenceService } from '@/backend/data/preference';
import { createTestDb } from '@/backend/data/services/__tests__/_testDb';
import {
  AgentGlobalSkillService,
  type SkillInstallRecord,
} from '@/backend/data/services/agentGlobalSkill';
import { agentService } from '@/backend/services/agents/agentData';
import type { HttpClient } from '@/backend/services/http';
import { DataApiErrorFactory } from '@/shared/data/api/errors';
import { CHERRY_SKILL_COMPATIBILITY, type Skill } from '@/shared/data/types/skill';
import { cherryinSkillLocator, cherryinSkillUrl } from '@/shared/utils/cherryinSkills';

import { createCherryinSkillSource } from '../cherryinSkillSource';
import { createSkillsModule, type SkillsModuleDependencies } from '../createSkillsModule';
import { SKILL_FILE_MAX_BYTES, type SkillPackageFiles } from '../skillPackage';
import type { SkillSourceCandidate } from '../skillSources';
import type { SkillStorage } from '../skillStorage';

jest.mock('uuid', () => ({ v4: mockRandomUUID, v7: mockRandomUUID }));
jest.mock('@/backend/services/http', () => ({
  createHttpClient: jest.fn(),
  isHttpError: () => false,
}));

/** A package served by the fake GitHub source; `files` are read on every acquisition. */
type TestPackage = { name: string; files: Record<string, string> };

const reviewed: TestPackage = {
  name: 'notes',
  files: {
    'SKILL.md': '---\nname: notes\ndescription: Take notes\n---\nWrite notes.',
    'references/t.md': '# T',
  },
};
const needsWeb: TestPackage = {
  name: 'web-notes',
  files: { 'SKILL.md': '---\nname: web-notes\ndescription: Web notes\n---\nSearch first.' },
};
const needsPython: TestPackage = {
  name: 'py-notes',
  files: {
    'SKILL.md':
      '---\nname: py-notes\ndescription: Py notes\nallowed-tools: Bash(python:*) Read\n---\nRun python.',
    'scripts/run.py': 'print(1)',
  },
};

function createFakes() {
  const rows = new Map<string, Skill>();
  const published: string[] = [];
  const staged = new Set<string>();
  const stageFiles = new Map<string, SkillPackageFiles>();
  const revisionFiles = new Map<string, SkillPackageFiles>();
  let nextId = 1;
  const toSkill = (record: SkillInstallRecord, id: string, folderName: string): Skill => ({
    ...record,
    id,
    folderName,
    isEnabled: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  });
  const skills = {
    findByFolderName: async (folderName: string) =>
      [...rows.values()].find((s) => s.folderName === folderName) ?? null,
    getById: async (id: string) => {
      const row = rows.get(id);
      if (!row) throw new Error('not found');
      return row;
    },
    applyBindingUpdatesTx: async (
      _tx: unknown,
      agentId: string,
      updates: { skillId: string; isEnabled: boolean }[],
    ) => {
      fakes.bound.push(
        ...updates
          .filter((update) => update.isEnabled)
          .map((update) => `${agentId}:${update.skillId}`),
      );
    },
    createTx: async (_tx: unknown, record: SkillInstallRecord, agentIds: readonly string[]) => {
      const id = `00000000-0000-4000-8000-00000000000${nextId++}`;
      const skill = toSkill(record, id, record.name);
      rows.set(id, skill);
      fakes.bound.push(...agentIds.map((agentId) => `${agentId}:${id}`));
      return skill;
    },
    saveBuiltInTx: async (_tx: unknown, record: SkillInstallRecord) => {
      rows.set(record.name, toSkill({ ...record, source: 'builtin' }, record.name, record.name));
    },
    updateRevisionTx: async (_tx: unknown, id: string, record: SkillInstallRecord) => {
      const skill = toSkill(record, id, rows.get(id)!.folderName);
      rows.set(id, skill);
      return skill;
    },
    deleteTx: async (_tx: unknown, id: string) => {
      rows.delete(id);
    },
    listStorageReferences: async () =>
      [...rows.values()].map((s) => ({ folderName: s.folderName, contentHash: s.contentHash })),
  } as unknown as AgentGlobalSkillService;
  const storage: SkillStorage = {
    stage: async (files) => {
      const handle = `stage-${staged.size + 1}`;
      staged.add(handle);
      stageFiles.set(handle, files);
      return handle;
    },
    discardStaging: (handle) => void staged.delete(handle),
    publish: async (handle, ref) => {
      if (!staged.delete(handle)) throw new Error('missing staging');
      published.push(`${ref.folderName}/${ref.contentHash}`);
      revisionFiles.set(`${ref.folderName}/${ref.contentHash}`, stageFiles.get(handle)!);
      stageFiles.delete(handle);
    },
    hasRevision: () => true,
    readFile: async (ref, path) =>
      revisionFiles.get(`${ref.folderName}/${ref.contentHash}`)?.get(path) ?? null,
    reconcile: jest.fn(),
  };
  const fakes = {
    rows,
    published,
    staged,
    bound: [] as string[],
    skills,
    storage,
    withStorageWrite: <T>(write: () => Promise<T>) => write(),
    db: {
      withWriteTx: async <T>(fn: (tx: never) => Promise<T>) => fn(undefined as never),
    },
  };
  return fakes;
}

const marketplace = {
  popular: async () => [],
  readCachedPopular: async () => null,
  refreshPopular: async () => ({ fetchedAt: 1, items: [] }),
  resolveUrl: async () => [],
  search: async () => [],
  searchSkillsSh: async () => [],
  listCherryin: async () => ({ items: [], nextOffset: null }),
  readCachedCherryinCatalog: async () => null,
  refreshCherryinCatalog: async () => ({ fetchedAt: 1, items: [] }),
  getCherryin: async (): Promise<never> => {
    throw new Error('unused');
  },
};

function suggestionHistory(): SkillsModuleDependencies['suggestions'] {
  let seen: string[] = [];
  return {
    read: () => seen,
    write: async (names) => {
      seen = names;
    },
  };
}

function createModule(
  fakes: Pick<SkillsModuleDependencies, 'db' | 'skills' | 'storage' | 'withStorageWrite'> &
    Partial<Pick<SkillsModuleDependencies, 'suggestions'>>,
  packages: TestPackage[],
  cherryin?: ReturnType<typeof createCherryinSkillSource>,
) {
  const candidates = (): SkillSourceCandidate[] =>
    packages.map((pkg) => ({
      candidateId: `github:${pkg.name}`,
      name: pkg.name,
      description: '',
      author: null,
      version: null,
      tags: [],
      source: {
        registry: 'github',
        locator: `github:owner/repo/${pkg.name}`,
        url: `https://github.com/owner/repo/blob/main/${pkg.name}/SKILL.md`,
        revision: 'commit',
      },
    }));
  return createSkillsModule({
    suggestions: fakes.suggestions ?? suggestionHistory(),
    readAuthor: async () => 'Current user',
    marketplace: { ...marketplace, resolveUrl: cherryin?.resolveUrl ?? (async () => candidates()) },
    db: fakes.db,
    skills: fakes.skills,
    storage: fakes.storage,
    withStorageWrite: fakes.withStorageWrite,
    sources: {
      cherryin,
      github: {
        registry: 'github',
        resolve: async () => {
          throw new Error('unused');
        },
        acquire: async (candidate) => {
          const pkg = packages.find((item) => item.name === candidate.name);
          if (!pkg) throw new Error('not found');
          return {
            ok: true,
            expectedName: pkg.name,
            files: new Map(
              Object.entries(pkg.files).map(([path, text]) => [
                path,
                new TextEncoder().encode(text),
              ]),
            ),
          };
        },
        resolveUrl: async (url) => {
          const candidate = candidates().find((item) => item.source.url === url);
          if (!candidate) throw new Error('not found');
          return candidate;
        },
      },
    },
    agentExists: async () => true,
  });
}

function cherryinArchive(archive: Uint8Array) {
  return createCherryinSkillSource({
    detail: async (id) => ({
      id,
      name: { en: id, zh: null },
      domain: 'Other',
      author: 'CherryIN',
      version: '1',
      tags: ['collection'],
      description: { en: 'Notes', zh: null },
      longDescription: { en: '', zh: null },
      mobileSupport: 'supported',
      downloads: 1,
      hasPackage: true,
      packageSize: null,
      githubRepoUrl: null,
      sourceUrl: null,
      icon: null,
    }),
    list: async () => ({ items: [], nextOffset: null }),
    listAll: async () => [],
    client: { request: async () => ({ data: archive.slice().buffer }) } as unknown as HttpClient,
  });
}

const skillEntry = (name: string) =>
  strToU8(
    `---
name: ${name}
description: Take notes
---
Write notes.`,
  );

describe('createSkillsModule', () => {
  it('keeps all 18 candidates live when opening the same 36 MiB collection twice', async () => {
    const payload = new Uint8Array(SKILL_FILE_MAX_BYTES);
    const files: Record<string, Uint8Array> = {};
    for (let index = 0; index < 18; index++) {
      const name = `skill-${index}`;
      files[`bundle/${name}/SKILL.md`] = skillEntry(name);
      files[`bundle/${name}/data.bin`] = payload;
    }
    const source = cherryinArchive(zipSync(files, { level: 0 }));
    const module = createModule(createFakes(), [], source);
    const url = cherryinSkillUrl('large-collection');
    const first = await module.resolve(url);
    const second = await module.resolve(url);

    expect(first).toHaveLength(18);
    expect(second).toEqual(first);
    for (const { candidateId, name } of second) {
      await expect(module.inspect(candidateId)).resolves.toMatchObject({
        issues: [],
        package: {
          name,
          manifest: [{ path: 'SKILL.md' }, { path: 'data.bin', size: payload.length }],
        },
      });
    }
  }, 30_000);

  it.each(['SKILL.md', 'reference.txt'])(
    'isolates a CRC failure in %s and still installs the sibling Skill',
    async (path) => {
      const archive = zipSync(
        {
          [`bundle/bad/${path}`]: path === 'SKILL.md' ? skillEntry('bad') : strToU8('Reference'),
          'bundle/bad/SKILL.md': skillEntry('bad'),
          'bundle/good/SKILL.md': skillEntry('good'),
        },
        { level: 0 },
      );
      const view = new DataView(archive.buffer);
      const dataStart = 30 + view.getUint16(26, true) + view.getUint16(28, true);
      archive[dataStart] = archive[dataStart]! ^ 1;

      const module = createModule(createFakes(), [], cherryinArchive(archive));
      const [bad, good] = await module.resolve(cherryinSkillUrl('mixed-collection'));
      const issues = [{ code: 'package-invalid', subject: null }];
      await expect(module.inspect(bad!.candidateId)).resolves.toMatchObject({
        package: null,
        issues,
      });
      await expect(module.install({ candidateId: bad!.candidateId })).rejects.toMatchObject({
        issues,
      });
      await expect(module.inspect(good!.candidateId)).resolves.toMatchObject({
        issues: [],
        package: { name: 'good' },
      });
      await expect(module.install({ candidateId: good!.candidateId })).resolves.toMatchObject({
        name: 'good',
      });
    },
  );

  it('reports a different source occupying the name without exposing its installed ID', async () => {
    const fakes = createFakes();
    const module = createModule(fakes, [reviewed]);
    const [candidate] = await module.resolve('https://github.com/owner/repo');
    const input = { candidateId: candidate!.candidateId };
    const installed = await module.install(input);
    fakes.rows.set(installed.id, {
      ...installed,
      sourceUrl: cherryinSkillUrl('another-skill', 'SKILL.md'),
    });

    const [differentSource] = await module.resolve('https://github.com/owner/repo');
    expect(differentSource?.installedSkillId).toBeNull();
    await expect(module.install(input)).rejects.toMatchObject({ code: 'name-conflict' });
    expect(fakes.rows.size).toBe(1);
    expect(fakes.published).toHaveLength(1);
  });

  it.each([
    [true, 'already-installed'],
    [false, 'name-conflict'],
  ])(
    'classifies a concurrent installation with the same name (same source: %s)',
    async (sameSource, code) => {
      const fakes = createFakes();
      const module = createModule(fakes, [reviewed]);
      const [candidate] = await module.resolve('https://github.com/owner/repo');
      const createTx = fakes.skills.createTx;
      fakes.skills.createTx = async (tx, record) => {
        const sourceUrl = sameSource
          ? record.sourceUrl
          : cherryinSkillUrl('another-skill', 'SKILL.md');
        await createTx(tx, { ...record, sourceUrl }, []);
        throw DataApiErrorFactory.conflict('Skill is already installed', record.name);
      };

      await expect(module.install({ candidateId: candidate!.candidateId })).rejects.toMatchObject({
        code,
      });
      expect(fakes.rows.size).toBe(1);
    },
  );

  it('preserves a CherryIN installation when an upstream update changes its declared name', async () => {
    const fakes = createFakes();
    let name = 'notes';
    const candidate = (): SkillSourceCandidate => ({
      candidateId: `cherryin:${name}`,
      name,
      description: 'Take notes',
      author: null,
      version: null,
      tags: [],
      source: {
        registry: 'cherryin',
        locator: cherryinSkillLocator('notes', 'SKILL.md'),
        url: cherryinSkillUrl('notes', 'SKILL.md'),
        revision: name,
      },
    });
    const module = createSkillsModule({
      ...fakes,
      suggestions: suggestionHistory(),
      readAuthor: async () => 'Current user',
      marketplace: { ...marketplace, resolveUrl: async () => [candidate()] },
      sources: {
        github: {
          registry: 'github',
          resolve: async () => {
            throw new Error('unused');
          },
          resolveUrl: async () => {
            throw new Error('unused');
          },
          acquire: async () => {
            throw new Error('unused');
          },
        },
        cherryin: {
          registry: 'cherryin',
          resolve: async () => candidate(),
          acquire: async () => ({
            ok: true,
            expectedName: name,
            files: new Map([
              [
                'SKILL.md',
                new TextEncoder().encode(
                  `---\nname: ${name}\ndescription: Take notes\n---\nWrite notes.`,
                ),
              ],
            ]),
          }),
        },
      },
      agentExists: async () => true,
    });
    const [resolved] = await module.resolve(cherryinSkillUrl('notes'));
    const installed = await module.install({ candidateId: resolved!.candidateId });
    name = 'renamed-notes';
    await expect(module.update(installed.id)).resolves.toMatchObject({
      outcome: 'rejected',
      inspection: { issues: [{ code: 'name-mismatch' }] },
    });
    expect(await fakes.skills.getById(installed.id)).toEqual(installed);
    expect(fakes.published).toHaveLength(1);
  });

  it('saves generated content with the current author and no Agent binding', async () => {
    const fakes = createFakes();
    const module = createModule(fakes, []);
    const changed = jest.fn();
    module.subscribeChanges(changed);
    const input = {
      name: 'my-notes',
      description: 'When asked for notes',
      instructions: 'Keep notes concise.',
      allowedTools: ['write_file'],
      tags: ['notes'],
    };
    const saved = await module.create(input);
    expect(saved).toMatchObject({
      source: 'marketplace',
      sourceUrl: null,
      name: input.name,
      author: 'Current user',
      version: '1.0',
      tags: ['notes'],
      profile: { declaredTools: ['write_file'] },
    });
    expect(await module.instructionReader.read(saved)).toBe(input.instructions);
    expect(fakes.bound).toEqual([]);
    expect(changed).toHaveBeenCalledTimes(1);
    await expect(module.create(input)).rejects.toMatchObject({ code: 'already-installed' });
    expect(fakes.rows.size).toBe(1);
    expect(fakes.bound).toEqual([]);
    await expect(module.update(saved.id)).rejects.toMatchObject({ code: 'source-invalid' });
  });

  it('reads the complete instruction body from the supplied immutable revision without an interpreter', async () => {
    const fakes = createFakes();
    const module = createModule(fakes, [needsPython]);
    const [candidate] = await module.resolve('https://github.com/owner/repo');
    const installed = await module.install({ candidateId: candidate!.candidateId });
    fakes.storage.readFile = async (ref, path) =>
      ref.contentHash === installed.contentHash && path === 'SKILL.md'
        ? new TextEncoder().encode(needsPython.files['SKILL.md']!)
        : null;
    expect(await module.instructionReader.read({ ...installed, isEnabled: false })).toBe(
      'Run python.',
    );
    expect(
      await module.instructionReader.read({ ...installed, contentHash: 'missing-revision' }),
    ).toBeNull();
  });
  it('reuses the same accepted package for a new Agent without republishing it', async () => {
    const fakes = createFakes();
    const module = createModule(fakes, [reviewed]);
    const [first] = await module.resolve('https://github.com/owner/repo');
    const installed = await module.install({
      candidateId: first!.candidateId,
      agentIds: ['first'],
    });
    const [again] = await module.resolve('https://github.com/owner/repo');
    const reused = await module.install({ candidateId: again!.candidateId, agentIds: ['second'] });
    expect(reused.id).toBe(installed.id);
    expect(fakes.rows.size).toBe(1);
    expect(fakes.published).toHaveLength(1);
    expect(fakes.bound).toEqual([`first:${installed.id}`, `second:${installed.id}`]);
  });

  it('inspects, binds explicitly, and installs packages despite app limitations', async () => {
    const fakes = createFakes();
    const module = createModule(fakes, [reviewed, needsWeb, needsPython]);
    const changes = jest.fn();
    module.subscribeChanges(changes);
    const [notes, web, py] = await module.resolve('https://github.com/owner/repo');
    expect(notes).toMatchObject({
      name: 'notes',
      installedSkillId: null,
    });

    const inspection = await module.inspect(notes!.candidateId);
    expect(inspection).toMatchObject({
      issues: [],
      limitations: { scripts: [], unavailableTools: [] },
      package: {
        name: 'notes',
        instructions: 'Write notes.',
        manifest: [{ path: 'SKILL.md' }, { path: 'references/t.md' }],
      },
    });
    expect(await module.inspect(py!.candidateId)).toMatchObject({
      limitations: { scripts: ['scripts/run.py'], unavailableTools: ['Bash'] },
    });
    expect(fakes.staged.size).toBe(0);

    const installed = await module.install({
      candidateId: notes!.candidateId,
      agentIds: ['agent-1'],
    });
    expect(installed).toMatchObject({
      name: 'notes',
      folderName: 'notes',
      profile: { declaredTools: [] },
    });
    expect(fakes.published).toEqual([`notes/${installed.contentHash}`]);
    expect(fakes.bound).toEqual([`agent-1:${installed.id}`]);
    expect(changes).toHaveBeenCalledTimes(1);
    await expect(module.install({ candidateId: notes!.candidateId })).rejects.toMatchObject({
      code: 'candidate-expired',
    });
    const [again] = await module.resolve('https://github.com/owner/repo');
    expect(again!.installedSkillId).toBe(installed.id);
    await expect(module.install({ candidateId: again!.candidateId })).rejects.toMatchObject({
      code: 'already-installed',
    });
    expect(await module.inspect(web!.candidateId)).toMatchObject({
      candidate: { installedSkillId: null },
    });
    await expect(module.install({ candidateId: py!.candidateId })).resolves.toMatchObject({
      name: 'py-notes',
    });
    await expect(
      module.install({ candidateId: web!.candidateId, agentIds: ['agent-1'] }),
    ).resolves.toMatchObject({ name: 'web-notes' });
    expect(fakes.rows.size).toBe(3);
  });

  it.each([false, true])('protects staging through publish or discard (%s)', async (fail) => {
    const fakes = createFakes();
    let busy = false;
    fakes.withStorageWrite = async (write) => {
      busy = true;
      try {
        return await write();
      } finally {
        busy = false;
      }
    };
    const { stage, publish, discardStaging } = fakes.storage;
    const transaction = jest.spyOn(fakes.db, 'withWriteTx');
    fakes.storage.stage = async (files) => {
      expect(busy).toBe(true);
      expect(transaction).not.toHaveBeenCalled();
      const handle = await stage(files);
      expect(busy).toBe(true);
      return handle;
    };
    fakes.storage.publish = async (handle, ref) => {
      expect(busy).toBe(true);
      if (fail) throw new Error('publish failed');
      await publish(handle, ref);
      expect(busy).toBe(true);
    };
    fakes.storage.discardStaging = (handle) => {
      expect(busy).toBe(true);
      discardStaging(handle);
    };
    const module = createModule(fakes, [reviewed]);
    const [notes] = await module.resolve('https://github.com/owner/repo');
    const install = module.install({ candidateId: notes!.candidateId });
    if (fail) await expect(install).rejects.toThrow('publish failed');
    else await expect(install).resolves.toMatchObject({ name: 'notes' });
    expect(fakes.staged.size).toBe(0);
    expect(busy).toBe(false);
  });

  it('keeps the installation when a record commit fails and cleans staging', async () => {
    const fakes = createFakes();
    const module = createModule(fakes, [reviewed]);
    fakes.db.withWriteTx = async () => {
      throw new Error('commit failed');
    };
    const [notes] = await module.resolve('https://github.com/owner/repo');
    await expect(module.install({ candidateId: notes!.candidateId })).rejects.toThrow(
      'commit failed',
    );
    expect(fakes.rows.size).toBe(0);
    expect(fakes.staged.size).toBe(0);
  });

  it('updates despite execution limitations, preserves the last valid package, and uninstalls', async () => {
    const fakes = createFakes();
    const packages = [reviewed];
    const module = createModule(fakes, packages);
    const [notes] = await module.resolve('https://github.com/owner/repo');
    const installed = await module.install({ candidateId: notes!.candidateId });

    expect(await module.update(installed.id)).toMatchObject({ outcome: 'unchanged' });

    packages[0] = {
      ...reviewed,
      files: { ...reviewed.files, 'references/t.md': '# T2' },
    };
    const updated = await module.update(installed.id);
    expect(updated).toMatchObject({
      outcome: 'updated',
      skill: { id: installed.id, source: 'marketplace' },
    });
    expect(updated.skill.contentHash).not.toBe(installed.contentHash);
    expect(fakes.published).toHaveLength(2);

    packages[0] = {
      name: 'notes',
      files: { 'SKILL.md': '---\nname: notes\ndescription: Take notes\n---\nRun python.' },
    };
    const pythonUpdate = await module.update(installed.id);
    expect(pythonUpdate.outcome).toBe('updated');
    expect(fakes.published).toHaveLength(3);

    packages[0] = {
      ...reviewed,
      files: { 'SKILL.md': '---\nname: notes\n---\nMissing description.' },
    };
    const invalidUpdate = await module.update(installed.id);
    expect(invalidUpdate).toMatchObject({
      outcome: 'rejected',
      skill: { contentHash: pythonUpdate.skill.contentHash },
    });
    if (invalidUpdate.outcome !== 'rejected') throw new Error('Expected a rejected update');
    await expect(
      module.inspect(invalidUpdate.inspection.candidate.candidateId),
    ).resolves.toMatchObject({
      issues: [{ code: 'description-invalid' }],
    });
    expect(fakes.published).toHaveLength(3);

    await module.uninstall(installed.id);
    expect(fakes.rows.size).toBe(0);
    expect(fakes.published).toHaveLength(3); // Active turns retain immutable revisions.
    await module.reconcileStorage();
    expect(fakes.storage.reconcile).toHaveBeenCalledWith([]);
  });

  it.each([
    ['cherry-office', 'cherry-html'],
    ['cherry-html', 'cherry-office'],
  ])('keeps a personal %s and still installs %s', async (name, other) => {
    const fakes = createFakes();
    const module = createModule(fakes, []);
    const saved = await module.create({
      name,
      description: 'My workflow',
      instructions: 'Keep my instructions.',
    });
    await module.reconcileStorage();
    expect(fakes.rows.size).toBe(3);
    expect(fakes.rows.get(saved.id)).toEqual(saved);
    expect(await module.instructionReader.read(saved)).toBe('Keep my instructions.');
    expect(fakes.rows.get(other)).toMatchObject({ source: 'builtin' });
    expect(fakes.bound).toEqual([]);
  });

  it('installs all app Skills offline, without bindings, and restores missing packages', async () => {
    const fakes = createFakes();
    const module = createModule(fakes, []);
    await module.reconcileStorage();
    expect(fakes.published).toHaveLength(3);
    const skill = fakes.rows.get('cherry-office')!;
    const html = fakes.rows.get('cherry-html')!;
    const miniApp = fakes.rows.get('cherry-miniapp')!;
    expect(miniApp).toMatchObject({
      name: 'cherry-miniapp',
      source: 'builtin',
      author: 'Cherry Studio',
      sourceUrl: null,
      invocation: { modelInvocable: true, userInvocable: true },
    });
    expect(await module.instructionReader.read(miniApp)).toContain('mini_app_pack');
    expect(html).toMatchObject({
      name: 'cherry-html',
      source: 'builtin',
      author: 'Cherry Studio',
      sourceUrl: null,
      invocation: { modelInvocable: true, userInvocable: true },
    });
    expect(await module.instructionReader.read(html)).toContain('references/interactive.md');
    expect(skill).toMatchObject({
      name: 'cherry-office',
      source: 'builtin',
      author: 'Cherry Studio',
      sourceUrl: null,
      invocation: { modelInvocable: true, userInvocable: true },
    });
    expect(await module.instructionReader.read(skill)).toContain('read_skill_file');
    expect(fakes.bound).toEqual([]);
    const first = [...fakes.published];
    await module.reconcileStorage();
    expect(fakes.published).toEqual(first);
    fakes.storage.hasRevision = () => false;
    await module.reconcileStorage();
    expect(fakes.published).toEqual([...first, ...first]);
    expect(fakes.staged.size).toBe(0);
  });

  it('only offers once across concurrent Agents and restarts without binding either Agent', async () => {
    const sqlite = new DatabaseSync(':memory:');
    const { dbService } = createTestDb(sqlite);
    await installTestHost({
      DbService: dbService,
      PreferenceService: { get: jest.fn(async () => null) } as unknown as PreferenceService,
    });
    try {
      const skills = new AgentGlobalSkillService();
      const { storage, withStorageWrite } = createFakes();
      const open = async () => {
        const preferences = new PreferenceService(dbService);
        await preferences._doInit();
        const suggestions: SkillsModuleDependencies['suggestions'] = {
          read: () => preferences.readCached('app.skills.suggestions_seen'),
          write: (names) =>
            preferences.set('app.skills.suggestions_seen', names, { optimistic: false }),
        };
        return {
          module: createModule(
            { skills, storage, withStorageWrite, db: dbService, suggestions },
            [],
          ),
          suggestions,
        };
      };
      const { module, suggestions } = await open();
      await module.reconcileStorage();
      const a = await agentService.create({ name: 'A' });
      const b = await agentService.create({ name: 'B' });
      const first = (await module.getBuiltInOffer(a.id, 'cherry-office'))!;
      const second = (await module.getBuiltInOffer(b.id, 'cherry-office'))!;
      expect(suggestions.read()).toEqual([]);
      const { signal } = new AbortController();
      const results = await Promise.all([first.claim(signal), second.claim(signal)]);
      expect(results.filter(Boolean)).toHaveLength(1);
      expect(suggestions.read()).toEqual(['cherry-office']);
      expect(await second.claim(signal)).toBe(false);
      const { module: reopened, suggestions: saved } = await open();
      expect(saved.read()).toEqual(['cherry-office']);
      expect(await reopened.getBuiltInOffer(a.id, 'cherry-office')).toBeNull();
      expect(await reopened.getBuiltInOffer(b.id, 'cherry-office')).toBeNull();
      const html = (await reopened.getBuiltInOffer(b.id, 'cherry-html'))!;
      expect(html.id).not.toBe(first.id);
      expect(await html.claim(signal)).toBe(true);
      expect(saved.read()).toEqual(['cherry-office', 'cherry-html']);
      expect(await reopened.getBuiltInOffer(a.id, 'cherry-html')).toBeNull();
      expect((await skills.listBindings(a.id)).items).toEqual([]);
      expect((await skills.listBindings(b.id)).items).toEqual([]);
      await skills.replaceBindings(a.id, { updates: [{ skillId: first.id, isEnabled: true }] });
      expect(await skills.listUsableForAgent(a.id)).toHaveLength(1);
      expect(await skills.listUsableForAgent(b.id)).toHaveLength(0);
      expect(await html.enable(signal)).toBe(true);
      expect(await skills.listUsableForAgent(b.id)).toMatchObject([{ skill: { id: html.id } }]);
      expect(await skills.listUsableForAgent(a.id)).toMatchObject([{ skill: { id: first.id } }]);
    } finally {
      await uninstallTestHost();
      sqlite.close();
    }
  });

  it('rechecks consent in the serialized binding write and preserves other Agent choices', async () => {
    const sqlite = new DatabaseSync(':memory:');
    const { dbService } = createTestDb(sqlite);
    await installTestHost({
      DbService: dbService,
      PreferenceService: { get: jest.fn(async () => null) } as unknown as PreferenceService,
    });
    try {
      const skills = new AgentGlobalSkillService();
      const { storage, withStorageWrite } = createFakes();
      const module = createModule({ skills, storage, withStorageWrite, db: dbService }, []);
      await module.reconcileStorage();
      const a = await agentService.create({ name: 'A' });
      const b = await agentService.create({ name: 'B' });
      const first = (await module.getBuiltInOffer(a.id, 'cherry-office'))!;
      const second = (await module.getBuiltInOffer(a.id, 'cherry-office'))!;
      const stale = (await module.getBuiltInOffer(b.id, 'cherry-office'))!;
      const changed = jest.fn();
      module.subscribeChanges(changed);
      const cancelled = new AbortController();
      cancelled.abort();
      await expect(first.enable(cancelled.signal)).rejects.toThrow();
      expect((await skills.listBindings(a.id)).items).toHaveLength(0);
      expect(changed).not.toHaveBeenCalled();

      const { signal } = new AbortController();
      const length = await first.instructionLength();
      expect(await skills.listUsableForAgent(a.id)).toEqual([]);
      const body = await module.instructionReader.read(await skills.getById(first.id));
      const instructions = `Package environment requirements (not verified): ${CHERRY_SKILL_COMPATIBILITY}\n\n${body}`;
      expect(length).toBe([...instructions].length);
      const results = await Promise.all([first.enable(signal), second.enable(signal)]);
      expect(results.filter(Boolean)).toHaveLength(1);
      expect((await skills.listUsableForAgent(a.id)).map(({ skill }) => skill.id)).toEqual([
        first.id,
      ]);
      expect(await module.getBuiltInOffer(a.id, 'cherry-office')).toBeNull();
      expect((await skills.listBindings(b.id)).items).toHaveLength(0);

      sqlite
        .prepare("UPDATE agent_global_skill SET content_hash = 'changed' WHERE id = ?")
        .run(stale.id);
      expect(await stale.instructionLength()).toBeNull();
      expect(await stale.enable(signal)).toBe(false);
      sqlite
        .prepare('UPDATE agent_global_skill SET content_hash = ? WHERE id = ?')
        .run(stale.contentHash, stale.id);
      const current = (await module.getBuiltInOffer(b.id, 'cherry-office'))!;
      await skills.replaceBindings(b.id, { updates: [{ skillId: current.id, isEnabled: false }] });
      expect(await current.enable(signal)).toBe(false);
      expect((await skills.listBindings(b.id)).items[0].isEnabled).toBe(false);
      expect(changed).toHaveBeenCalledTimes(1);
      await skills.replaceBindings(b.id, { updates: [{ skillId: current.id, isEnabled: null }] });
      storage.hasRevision = () => false;
      expect(await module.getBuiltInOffer(b.id, 'cherry-office')).toBeNull();
    } finally {
      await uninstallTestHost();
      sqlite.close();
    }
  });

  it('records what a package asks of the app at installation and again on update', async () => {
    const fakes = createFakes();
    let files: Record<string, string> = {
      'SKILL.md':
        '---\nname: notes\ndescription: Take notes\ncompatibility: Requires Python\n---\nRead references/outline.md, then run scripts/fill.py.',
      'scripts/fill.py': 'print(1)',
      'references/outline.md': 'Use headings.',
    };
    const candidate: SkillSourceCandidate = {
      candidateId: 'github:notes',
      name: 'notes',
      description: 'Take notes',
      author: null,
      version: null,
      tags: [],
      source: {
        registry: 'github',
        locator: 'github:owner/repo/notes',
        url: 'https://github.com/owner/repo/blob/main/notes/SKILL.md',
        revision: 'commit',
      },
    };
    const module = createSkillsModule({
      suggestions: suggestionHistory(),
      readAuthor: async () => 'Current user',
      marketplace: { ...marketplace, resolveUrl: async () => [candidate] },
      db: fakes.db,
      skills: fakes.skills,
      storage: fakes.storage,
      withStorageWrite: fakes.withStorageWrite,
      sources: {
        github: {
          registry: 'github',
          acquire: async () => ({
            ok: true,
            expectedName: 'notes',
            files: new Map(
              Object.entries(files).map(([path, text]) => [path, new TextEncoder().encode(text)]),
            ),
          }),
          resolve: async () => candidate,
          resolveUrl: async () => candidate,
        },
      },
      agentExists: async () => true,
    });
    const [resolved] = await module.resolve(candidate.source.url!);
    // Prose mentioning Python is not read; the script file is a fact of the package.
    expect(await module.inspect(resolved!.candidateId)).toMatchObject({
      limitations: { scripts: ['scripts/fill.py'], unavailableTools: [] },
    });
    const installed = await module.install({
      candidateId: resolved!.candidateId,
      agentIds: ['agent-1'],
    });
    expect(installed.manifest.map(({ path }) => path)).toEqual([
      'SKILL.md',
      'references/outline.md',
      'scripts/fill.py',
    ]);
    expect(installed.profile).toEqual({ declaredTools: [] });
    expect(fakes.bound).toEqual([`agent-1:${installed.id}`]);
    expect((await module.update(installed.id)).outcome).toBe('unchanged');
    files = {
      'SKILL.md':
        '---\nname: notes\ndescription: Take notes\nallowed-tools: Bash Read\n---\nRun `python scripts/fill.py`.',
      'scripts/fill.py': 'print(1)',
    };
    expect(await module.update(installed.id)).toMatchObject({
      outcome: 'updated',
      skill: {
        profile: { declaredTools: ['Bash', 'Read'] },
        manifest: [{ path: 'SKILL.md' }, { path: 'scripts/fill.py' }],
      },
    });
    expect((await fakes.skills.getById(installed.id)).contentHash).not.toBe(installed.contentHash);
  });
});
