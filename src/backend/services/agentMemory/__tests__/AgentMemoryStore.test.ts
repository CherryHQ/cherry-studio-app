import { detectSensitiveMemoryContent } from '@/shared/utils/sensitiveMemoryContent';

import {
  AGENT_MEMORY_PRIMARY_FILE,
  AgentMemoryStore,
  type AgentMemoryFileSystem,
  parseMemoryEntries,
  renderAgentMemoryPromptSection,
  serializeMemoryEntries,
} from '..';

const AGENT_A = '10000000-0000-4000-8000-000000000001';
const AGENT_B = '10000000-0000-4000-8000-000000000002';

function createInMemoryFs(): {
  fs: AgentMemoryFileSystem;
  files: Map<string, string>;
} {
  const files = new Map<string, string>();
  const key = (path: readonly string[]) => path.join('/');
  const fs: AgentMemoryFileSystem = {
    exists: (path) => files.has(key(path)),
    readText: async (path) => {
      const value = files.get(key(path));
      if (value === undefined) throw new Error(`ENOENT: ${key(path)}`);
      return value;
    },
    writeText: async (path, content) => {
      files.set(key(path), content);
    },
    copy: async (from, to) => {
      const value = files.get(key(from));
      if (value === undefined) throw new Error(`ENOENT: ${key(from)}`);
      files.set(key(to), value);
    },
    move: async (from, to) => {
      const value = files.get(key(from));
      if (value === undefined) throw new Error(`ENOENT: ${key(from)}`);
      files.set(key(to), value);
      files.delete(key(from));
    },
    mkdir: () => {},
    remove: (path) => {
      const target = key(path);
      files.delete(target);
      const prefix = `${target}/`;
      for (const fileKey of [...files.keys()]) {
        if (fileKey.startsWith(prefix)) files.delete(fileKey);
      }
    },
  };
  return { fs, files };
}

describe('AgentMemoryStore', () => {
  it('isolates entries strictly per Agent across CRUD and clear operations', async () => {
    const { fs } = createInMemoryFs();
    let clock = 1_700_000_000_000;
    const store = new AgentMemoryStore(
      fs,
      () => ['memroot'],
      () => (clock += 1000),
    );

    const a1 = await store.createEntry(AGENT_A, {
      content: 'Prefer concise Chinese bullet lists.',
      source: { kind: 'session', sessionId: 'session-1', sessionTitle: 'Onboarding' },
    });
    const b1 = await store.createEntry(AGENT_B, {
      content: 'Respond in formal English.',
      source: { kind: 'session', sessionId: 'session-2', sessionTitle: 'Legal Review' },
    });

    const listA = await store.listEntries(AGENT_A);
    const listB = await store.listEntries(AGENT_B);
    expect(listA).toHaveLength(1);
    expect(listB).toHaveLength(1);
    expect(listA[0]?.id).toBe(a1.id);
    expect(listA[0]?.source).toEqual({
      kind: 'session',
      sessionId: 'session-1',
      sessionTitle: 'Onboarding',
    });
    expect(listB[0]?.id).toBe(b1.id);
    expect(await store.getEntry(AGENT_B, a1.id)).toBeNull();
    expect(await store.countEntries(AGENT_A)).toBe(1);

    const updated = await store.updateEntry(AGENT_A, a1.id, {
      content: 'Prefer concise Chinese tables.',
    });
    expect(updated.source).toEqual(a1.source);
    expect(updated.createdAt).toBe(a1.createdAt);
    expect(updated.updatedAt).toBeGreaterThan(a1.updatedAt);

    expect(await store.deleteEntry(AGENT_B, a1.id)).toEqual({ deleted: false });
    expect(await store.clearEntries(AGENT_A)).toEqual({ deletedCount: 1 });
    expect(await store.listEntries(AGENT_A)).toEqual([]);
    expect(await store.listEntries(AGENT_B)).toHaveLength(1);
  });

  it('rejects invalid or path-traversal Agent IDs', async () => {
    const { fs } = createInMemoryFs();
    const store = new AgentMemoryStore(fs, () => ['memroot']);

    for (const badId of ['', '../other', 'a/b', 'a\\b', 'not-a-uuid', `${AGENT_A}/..`]) {
      await expect(store.listEntries(badId)).rejects.toMatchObject({ code: 'invalid-agent-id' });
      await expect(store.createEntry(badId, { content: 'x' })).rejects.toMatchObject({
        code: 'invalid-agent-id',
      });
    }
  });

  it('round-trips marker-like content safely without breaking framing', () => {
    const entry = {
      id: 'entry-1',
      content:
        'Use <!-- /cherry-memory-entry --> literally\nand <!-- cherry-memory-entry:v1 {"fake":true} --> too.',
      source: { kind: 'session' as const, sessionId: 's-1', sessionTitle: 'Codec Test' },
      createdAt: 100,
      updatedAt: 200,
      sensitive: false,
    };
    const encoded = serializeMemoryEntries([entry]);
    const decoded = parseMemoryEntries(encoded);
    expect(decoded).toEqual([entry]);
  });

  it('round-trips session titles containing --> without truncating or losing entries', async () => {
    const title = 'Plan A --> Plan B ---> C';
    const entry = {
      id: 'entry-arrow',
      content: 'Always confirm deployment target.',
      source: { kind: 'session' as const, sessionId: 's-arrow', sessionTitle: title },
      createdAt: 100,
      updatedAt: 200,
      sensitive: false,
    };
    const encoded = serializeMemoryEntries([entry]);
    expect(encoded).not.toContain(title);
    expect(parseMemoryEntries(encoded)).toEqual([entry]);

    const { fs } = createInMemoryFs();
    const store = new AgentMemoryStore(fs, () => ['memroot']);
    const saved = await store.createEntry(AGENT_A, {
      content: 'Keep release notes crisp.',
      source: { kind: 'session', sessionId: 's-arrow-2', sessionTitle: title },
    });
    const second = await store.createEntry(AGENT_A, {
      content: 'Second entry forces full rewrite.',
      source: { kind: 'manual' },
    });

    const entries = await store.listEntries(AGENT_A);
    expect(entries.map((item) => item.id).sort()).toEqual([saved.id, second.id].sort());
    expect(entries.find((item) => item.id === saved.id)?.source).toEqual({
      kind: 'session',
      sessionId: 's-arrow-2',
      sessionTitle: title,
    });
  });

  it('stores all entries atomically in a single MEMORY.md file and removes it when emptied', async () => {
    const { fs, files } = createInMemoryFs();
    let clock = 1_700_000_000_000;
    const store = new AgentMemoryStore(
      fs,
      () => ['memroot'],
      () => (clock += 1000),
    );

    const e1 = await store.createEntry(AGENT_A, { content: `Entry one ${'a'.repeat(500)}` });
    const e2 = await store.createEntry(AGENT_A, { content: `Entry two ${'b'.repeat(500)}` });
    const e3 = await store.createEntry(AGENT_A, { content: `Entry three ${'c'.repeat(500)}` });

    expect([...files.keys()]).toEqual([`memroot/${AGENT_A}/${AGENT_MEMORY_PRIMARY_FILE}`]);
    expect(await store.countEntries(AGENT_A)).toBe(3);

    await store.deleteEntry(AGENT_A, e1.id);
    await store.deleteEntry(AGENT_A, e2.id);
    expect([...files.keys()]).toEqual([`memroot/${AGENT_A}/${AGENT_MEMORY_PRIMARY_FILE}`]);
    expect(await store.countEntries(AGENT_A)).toBe(1);

    await store.deleteEntry(AGENT_A, e3.id);
    expect([...files.keys()]).toEqual([]);
  });

  it('drains in-flight writes and stays writable after drain()', async () => {
    const { fs } = createInMemoryFs();
    const releaseWrite = Promise.withResolvers<void>();
    let blockNextWrite = true;
    const baseWriteText = fs.writeText;
    const gatedFs: AgentMemoryFileSystem = {
      ...fs,
      writeText: async (path, content) => {
        if (blockNextWrite) {
          blockNextWrite = false;
          await releaseWrite.promise;
        }
        await baseWriteText(path, content);
      },
    };
    const store = new AgentMemoryStore(gatedFs, () => ['memroot']);

    const firstWrite = store.createEntry(AGENT_A, { content: 'First entry before drain.' });
    await Promise.resolve();
    expect(store.busy).toBe(true);

    let drained = false;
    const drainPromise = store.drain().then(() => {
      drained = true;
    });
    await Promise.resolve();
    expect(drained).toBe(false);

    releaseWrite.resolve();
    const first = await firstWrite;
    await drainPromise;
    expect(drained).toBe(true);
    expect(store.busy).toBe(false);

    const createdAfterDrain = await store.createEntry(AGENT_A, {
      content: 'Second entry after drain.',
    });
    const updatedAfterDrain = await store.updateEntry(AGENT_A, first.id, {
      content: 'Updated first entry after drain.',
    });
    expect(updatedAfterDrain.content).toBe('Updated first entry after drain.');
    expect(await store.deleteEntry(AGENT_A, createdAfterDrain.id)).toEqual({ deleted: true });
    expect(await store.countEntries(AGENT_A)).toBe(1);
  });

  it('recovers from .previous when primary MEMORY.md is missing or corrupted', async () => {
    const { fs, files } = createInMemoryFs();
    const store = new AgentMemoryStore(fs, () => ['memroot']);
    const saved = await store.createEntry(AGENT_A, {
      content: 'Remember my preferred editor is Neovim.',
      source: { kind: 'manual' },
    });

    const primaryKey = `memroot/${AGENT_A}/${AGENT_MEMORY_PRIMARY_FILE}`;
    const backupKey = `${primaryKey}.previous`;
    files.set(backupKey, files.get(primaryKey)!);
    files.set(primaryKey, 'corrupted non-envelope data');

    const recovered = await store.listEntries(AGENT_A);
    expect(recovered).toEqual([saved]);

    files.delete(primaryKey);
    expect(await store.listEntries(AGENT_A)).toEqual([saved]);
  });

  it('notifies subscribers on mutation', async () => {
    const { fs } = createInMemoryFs();
    const store = new AgentMemoryStore(fs, () => ['memroot']);
    const notified: string[] = [];
    const unsubscribe = store.subscribe((agentId) => notified.push(agentId));

    const entry = await store.createEntry(AGENT_A, { content: 'Likes TypeScript strict mode.' });
    await store.updateEntry(AGENT_A, entry.id, {
      content: 'Likes TypeScript strict mode + Oxlint.',
    });
    await store.deleteEntry(AGENT_A, entry.id);
    unsubscribe();
    await store.createEntry(AGENT_A, { content: 'Ignored after unsubscribe.' });

    expect(notified).toEqual([AGENT_A, AGENT_A, AGENT_A]);
  });
});

describe('renderAgentMemoryPromptSection', () => {
  it('returns undefined when empty and formats entries with truncation notice when over budget', () => {
    expect(renderAgentMemoryPromptSection([])).toBeUndefined();

    const entries = Array.from({ length: 10 }, (_, idx) => ({
      id: `e-${idx}`,
      content: `Preference ${idx}: ${'x'.repeat(160)}`,
      source: { kind: 'session' as const, sessionId: `s-${idx}`, sessionTitle: `Chat ${idx}` },
      createdAt: 1_700_000_000_000 + idx * 1000,
      updatedAt: 1_700_000_000_000 + idx * 1000,
      sensitive: false,
    }));

    const rendered = renderAgentMemoryPromptSection(entries, { maxBytes: 700 });
    expect(rendered).toBeDefined();
    expect(rendered).toContain('## Agent Memory');
    expect(rendered).toContain('Preference 9');
    expect(rendered).toContain('omitted due to context budget');
  });
});

describe('detectSensitiveMemoryContent', () => {
  it('flags secrets, passwords, bank cards, national IDs, phones, and medical terms', () => {
    expect(detectSensitiveMemoryContent('My API key is sk-1234567890abcdefghij').isSensitive).toBe(
      true,
    );
    expect(detectSensitiveMemoryContent('登录密码是：MySecret!99').isSensitive).toBe(true);
    expect(detectSensitiveMemoryContent('Card: 4532 0151 1283 0366').isSensitive).toBe(true);
    expect(detectSensitiveMemoryContent('身份证号 110101199001011234').isSensitive).toBe(true);
    expect(detectSensitiveMemoryContent('手机号 13800138000').isSensitive).toBe(true);
    expect(detectSensitiveMemoryContent('病历显示有高血压').isSensitive).toBe(true);
  });

  it('does not flag ordinary preferences and conventions', () => {
    expect(
      detectSensitiveMemoryContent('Use concise bullet points and respond in Simplified Chinese.'),
    ).toEqual({ isSensitive: false, reasons: [] });
  });
});
