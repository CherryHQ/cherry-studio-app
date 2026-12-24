import { Directory } from 'expo-file-system';

import { LOCAL_PROFILE, setActiveProfile } from '@/shared/data/activeProfile';
import {
  bindWorkerSession,
  completeSwarmRun,
  createSwarmRun,
  postSwarmMessage,
  spawnSwarmWorkers,
} from '@/shared/swarm';

import { FileSwarmStore } from '../FileSwarmStore';

type MoveCallRecord = { from: string; to: string; overwrite?: boolean };

type MockFsState = {
  directories: Set<string>;
  files: Map<string, string>;
  sizeOverrides: Map<string, number>;
  failNextWrite: boolean;
  failReplacement: boolean;
  moveCalls: MoveCallRecord[];
};

jest.mock('expo-file-system', () => {
  const directories = new Set<string>();
  const files = new Map<string, string>();
  const sizeOverrides = new Map<string, number>();
  const moveCalls: MoveCallRecord[] = [];
  const state = {
    directories,
    files,
    sizeOverrides,
    failNextWrite: false,
    failReplacement: false,
    moveCalls,
  };

  const joinUri = (parts: (string | { uri: string })[], isDirectory: boolean) => {
    const [first, ...rest] = parts.map((part) => (typeof part === 'string' ? part : part.uri));
    let uri = first?.replace(/\/+$/, '') ?? '';
    for (const part of rest) {
      uri += `/${part.replace(/^\/+|\/+$/g, '')}`;
    }
    return isDirectory ? `${uri}/` : uri;
  };

  class MockFile {
    uri: string;

    constructor(...parts: (string | { uri: string })[]) {
      this.uri = joinUri(parts, false);
    }

    get name(): string {
      const idx = this.uri.lastIndexOf('/');
      return idx === -1 ? this.uri : this.uri.slice(idx + 1);
    }

    get exists(): boolean {
      return files.has(this.uri);
    }

    get size(): number {
      const override = sizeOverrides.get(this.uri);
      if (override !== undefined) return override;
      const content = files.get(this.uri);
      return content ? new TextEncoder().encode(content).byteLength : 0;
    }

    create(options?: { overwrite?: boolean }): void {
      if (files.has(this.uri) && !options?.overwrite) {
        throw new Error(`File already exists: ${this.uri}`);
      }
      files.set(this.uri, '');
    }

    async write(content: string): Promise<void> {
      await Promise.resolve();
      if (state.failNextWrite) {
        state.failNextWrite = false;
        throw new Error('Simulated disk write error');
      }
      files.set(this.uri, content);
    }

    async text(): Promise<string> {
      await Promise.resolve();
      const content = files.get(this.uri);
      if (content === undefined) throw new Error(`Missing file: ${this.uri}`);
      return content;
    }

    async move(destination: MockFile, options?: { overwrite?: boolean }): Promise<void> {
      await Promise.resolve();
      const content = files.get(this.uri);
      if (content === undefined) throw new Error(`Cannot move missing file: ${this.uri}`);
      if (files.has(destination.uri) && !options?.overwrite) {
        throw new Error(`Destination exists: ${destination.uri}`);
      }
      moveCalls.push({ from: this.uri, to: destination.uri, overwrite: options?.overwrite });
      if (state.failReplacement && destination.uri.endsWith('.json')) {
        files.delete(destination.uri);
        throw new Error('Replacement failed');
      }
      files.set(destination.uri, content);
      files.delete(this.uri);
      this.uri = destination.uri;
    }

    delete(): void {
      files.delete(this.uri);
      sizeOverrides.delete(this.uri);
    }
  }

  class MockDirectory {
    readonly uri: string;

    constructor(...parts: (string | { uri: string })[]) {
      this.uri = joinUri(parts, true);
    }

    get exists(): boolean {
      return directories.has(this.uri);
    }

    create(): void {
      directories.add(this.uri);
    }

    list(): MockFile[] {
      const entries: MockFile[] = [];
      for (const fileUri of files.keys()) {
        if (!fileUri.startsWith(this.uri)) continue;
        const remainder = fileUri.slice(this.uri.length);
        if (!remainder.includes('/')) {
          entries.push(new MockFile(fileUri));
        }
      }
      return entries;
    }
  }

  return {
    Directory: MockDirectory,
    File: MockFile,
    Paths: { document: new MockDirectory('file:///documents') },
    testState: state,
  };
});

const { testState: fsState } = jest.requireMock<{ testState: MockFsState }>('expo-file-system');

describe('FileSwarmStore', () => {
  beforeEach(() => {
    fsState.directories.clear();
    fsState.files.clear();
    fsState.sizeOverrides.clear();
    fsState.failNextWrite = false;
    fsState.failReplacement = false;
    fsState.moveCalls.length = 0;
  });

  test('writes snapshots under the local profile and hydrates across restarts', async () => {
    const storeA = new FileSwarmStore();
    let run = createSwarmRun({
      id: 'swarm-alpha',
      parentSessionId: 'session-1',
      title: 'Research',
      goal: 'Compare approaches',
      now: 1000,
    });
    run = spawnSwarmWorkers(run, { name: 'researcher', brief: 'Gather facts', now: 1100 }).run;
    run = bindWorkerSession(run, 'researcher', { sessionId: 'worker-sess-1', now: 1120 });

    await storeA.saveRun(run);

    expect(fsState.moveCalls).toEqual([
      {
        from: 'file:///documents/swarms/swarm-alpha.json.tmp',
        to: 'file:///documents/swarms/swarm-alpha.json',
        overwrite: true,
      },
    ]);
    expect(fsState.files.has('file:///documents/swarms/swarm-alpha.json')).toBe(true);
    expect(fsState.files.has('file:///documents/swarms/swarm-alpha.json.tmp')).toBe(false);

    // Fresh store instance simulates cold restart hydration from disk.
    const storeB = new FileSwarmStore();
    const hydrated = await storeB.get('swarm-alpha');
    expect(hydrated).toEqual(run);
    expect(await storeB.listBySession('session-1')).toEqual([run]);
    expect(await storeB.listActive()).toEqual([run]);
    expect(await storeB.findWorkerContext('worker-sess-1')).toEqual({
      swarmId: 'swarm-alpha',
      parentSessionId: 'session-1',
      memberName: 'researcher',
    });
  });

  test('serializes concurrent saves per swarm without corrupting the latest state', async () => {
    const store = new FileSwarmStore();
    const v1 = createSwarmRun({
      id: 'swarm-serial',
      parentSessionId: 'session-1',
      title: 'Serial',
      goal: 'Initial',
      now: 1000,
    });
    const v2 = postSwarmMessage(v1, {
      author: 'coordinator',
      text: 'Update #1',
      now: 1200,
    }).run;

    await Promise.all([store.saveRun(v1), store.saveRun(v2)]);

    const reloaded = new FileSwarmStore();
    expect((await reloaded.get('swarm-serial'))?.nextSeq).toBe(2);
    expect((await reloaded.get('swarm-serial'))?.board).toHaveLength(1);
  });

  test('retains every conversation after 31 finished swarms', async () => {
    const store = new FileSwarmStore();

    const active = createSwarmRun({
      id: 'swarm-active',
      parentSessionId: 'session-1',
      title: 'Live',
      goal: 'Still running',
      now: 500,
    });
    await store.saveRun(active);

    for (let i = 1; i <= 31; i++) {
      const id = `swarm-done-${i}`;
      const endedAt = 1000 * i;
      const done = completeSwarmRun(
        createSwarmRun({
          id,
          parentSessionId: id,
          title: id,
          goal: 'Finish',
          now: endedAt - 100,
        }),
        { summary: `Completed ${id}`, now: endedAt },
      );
      await store.saveRun(done);
    }

    expect(await store.get('swarm-active')).not.toBeNull();
    expect(await store.get('swarm-done-1')).not.toBeNull();
    expect(await new FileSwarmStore().listBySession('swarm-done-1')).toHaveLength(1);
    expect(await store.get('swarm-done-2')).not.toBeNull();
    expect(await store.get('swarm-done-3')).not.toBeNull();
    expect(fsState.files.has('file:///documents/swarms/swarm-done-1.json')).toBe(true);
    expect(fsState.files.has('file:///documents/swarms/swarm-active.json')).toBe(true);
  });

  test('deletes all snapshots for a deleted parent session without affecting other sessions', async () => {
    const store = new FileSwarmStore();
    const s1 = createSwarmRun({
      id: 'swarm-s1',
      parentSessionId: 'session-1',
      title: 'S1',
      goal: 'G1',
      now: 1000,
    });
    const s2 = createSwarmRun({
      id: 'swarm-s2',
      parentSessionId: 'session-2',
      title: 'S2',
      goal: 'G2',
      now: 1000,
    });
    await store.saveRun(s1);
    await store.saveRun(s2);

    await store.deleteBySession('session-1');

    expect(await store.listBySession('session-1')).toEqual([]);
    expect(await store.listBySession('session-2')).toEqual([s2]);
    expect(fsState.files.has('file:///documents/swarms/swarm-s1.json')).toBe(false);
    expect(fsState.files.has('file:///documents/swarms/swarm-s2.json')).toBe(true);
  });

  test('distinguishes corrupt and oversized snapshots from missing files and ignores temporary files', async () => {
    fsState.directories.add('file:///documents/swarms/');
    fsState.files.set('file:///documents/swarms/corrupt.json', '{not valid json');
    fsState.files.set(
      'file:///documents/swarms/wrong-version.json',
      JSON.stringify({ schemaVersion: 99, run: {} }),
    );
    fsState.files.set('file:///documents/swarms/interrupted.json.tmp', '{"partial": true}');
    fsState.files.set(
      'file:///documents/swarms/oversized.json',
      JSON.stringify({ schemaVersion: 1, run: {} }),
    );
    fsState.sizeOverrides.set('file:///documents/swarms/oversized.json', 6 * 1024 * 1024);

    const store = new FileSwarmStore();
    expect(await store.listActive()).toEqual([]);
    for (const id of ['corrupt', 'wrong-version', 'oversized']) {
      await expect(store.get(id)).rejects.toThrow('Corrupt');
      await expect(
        store.saveRun(createSwarmRun({ id, parentSessionId: 'p', title: 'test', goal: 'test' })),
      ).rejects.toThrow('Corrupt');
    }
    expect(await store.get('interrupted')).toBeNull();

    const unsafe = createSwarmRun({
      id: '../escape',
      parentSessionId: 'session-1',
      title: 'Bad',
      goal: 'Bad',
      now: 1000,
    });
    await expect(store.saveRun(unsafe)).rejects.toThrow('Invalid swarm ID');
  });

  test('supports memory-only mode and surfaces write failures without publishing unsaved state', async () => {
    const memoryOnly = new FileSwarmStore({ rootDirectory: null });
    const run = createSwarmRun({
      id: 'swarm-mem',
      parentSessionId: 'session-1',
      title: 'Memory Only',
      goal: 'No disk writes',
      now: 1000,
    });
    await memoryOnly.saveRun(run);
    expect(await memoryOnly.get('swarm-mem')).toEqual(run);
    expect(fsState.files.size).toBe(0);

    const customRoot = new Directory('file:///documents/custom-swarms');
    const diskStore = new FileSwarmStore({ rootDirectory: customRoot });
    fsState.failNextWrite = true;
    await expect(diskStore.saveRun(run)).rejects.toThrow('Simulated disk write error');
    expect(await diskStore.get('swarm-mem')).toBeNull();
    expect(fsState.files.has('file:///documents/custom-swarms/swarm-mem.json.tmp')).toBe(false);
  });

  test('isolates identically named snapshots in local and enterprise profiles', async () => {
    const run = createSwarmRun({ id: 'sw', parentSessionId: 'p', title: 'local', goal: 'g' });
    await new FileSwarmStore().saveRun(run);
    setActiveProfile({
      id: 'corp',
      identity: { deployment: 'corp', subject: 'employee', authentication: 'password' },
      address: 'https://example.org',
    });
    try {
      const enterprise = new FileSwarmStore();
      expect(await enterprise.get(run.id)).toBeNull();
      await enterprise.saveRun({ ...run, title: 'enterprise' });
      expect(fsState.files.has('file:///documents/profiles/corp/swarms/sw.json')).toBe(true);
    } finally {
      setActiveProfile(LOCAL_PROFILE);
    }
    expect(await new FileSwarmStore().get(run.id)).toEqual(run);
  });

  test('retains the committed snapshot when replacement fails after rotation', async () => {
    const run = createSwarmRun({ id: 'sw', parentSessionId: 'p', title: 'first', goal: 'g' });
    const store = new FileSwarmStore();
    await store.saveRun(run);
    fsState.failReplacement = true;
    await expect(store.saveRun({ ...run, title: 'second' })).rejects.toThrow('Replacement failed');
    expect(await store.get(run.id)).toEqual(run);
    expect(await new FileSwarmStore().get(run.id)).toEqual(run);
  });

  test.each(['missing', 'invalid'])(
    'recovers from backup when the primary is %s',
    async (failure) => {
      const run = createSwarmRun({ id: 'sw', parentSessionId: 'p', title: 'v1', goal: 'g' });
      const store = new FileSwarmStore();
      await store.saveRun(run);
      await store.saveRun({ ...run, title: 'v2' });
      const path = 'file:///documents/swarms/sw.json';
      if (failure === 'missing') fsState.files.delete(path);
      else fsState.files.set(path, '{bad');
      const recovered = new FileSwarmStore();
      expect(await recovered.get('sw')).toEqual(run);
      await recovered.saveRun({ ...run, title: 'v3' });
      expect((await new FileSwarmStore().get('sw'))?.title).toBe('v3');
      await recovered.deleteBySession('p');
      expect(await new FileSwarmStore().get('sw')).toBeNull();
    },
  );

  test('rejects hydrated reserved worker identities', async () => {
    const run = createSwarmRun({ id: 'sw', parentSessionId: 'p', title: 'title', goal: 'g' });
    const spawned = spawnSwarmWorkers(run, { name: 'lead', brief: 'work' }).run;
    fsState.directories.add('file:///documents/swarms/');
    fsState.files.set(
      'file:///documents/swarms/sw.json',
      JSON.stringify({
        schemaVersion: 1,
        run: { ...spawned, members: [run.members[0], { ...spawned.members[1], name: 'user' }] },
      }),
    );
    await expect(new FileSwarmStore().get('sw')).rejects.toThrow('Corrupt');
  });

  test('trims oldest posts by serialized UTF-8 bytes, preserving the roster and cursor', async () => {
    let run = createSwarmRun({ id: 'sw', parentSessionId: 'p', title: 'title', goal: 'g' });
    run = spawnSwarmWorkers(run, { name: 'lead', brief: 'work' }).run;
    const text = '字'.repeat(16_000);
    for (let i = 0; i < 110; i++) run = postSwarmMessage(run, { author: 'user', text }).run;
    const store = new FileSwarmStore();
    await store.saveRun(run);
    const payload = fsState.files.get('file:///documents/swarms/sw.json')!;
    expect(new TextEncoder().encode(payload).byteLength).toBeLessThanOrEqual(5 * 1024 * 1024);
    const restored = await new FileSwarmStore().get('sw');
    expect(restored).toEqual(await store.get('sw'));
    expect(restored?.members).toEqual(run.members);
    expect(restored?.board[0]?.seq).toBeGreaterThan(1);
    expect(restored?.board.at(-1)?.seq).toBe(run.nextSeq - 1);
  });
});
