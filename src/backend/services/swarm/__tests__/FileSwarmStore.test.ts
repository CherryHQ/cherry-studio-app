import { Directory } from 'expo-file-system';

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
    fsState.moveCalls.length = 0;
  });

  test('writes snapshots atomically under <documents>/swarms and hydrates across restarts', async () => {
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

  test('prunes oldest finished swarms past maxRetainedFinished while preserving active runs', async () => {
    const store = new FileSwarmStore({ maxRetainedFinished: 2 });

    const active = createSwarmRun({
      id: 'swarm-active',
      parentSessionId: 'session-1',
      title: 'Live',
      goal: 'Still running',
      now: 500,
    });
    await store.saveRun(active);

    for (const [id, endedAt] of [
      ['swarm-done-1', 1000],
      ['swarm-done-2', 2000],
      ['swarm-done-3', 3000],
    ] as const) {
      const done = completeSwarmRun(
        createSwarmRun({
          id,
          parentSessionId: 'session-1',
          title: id,
          goal: 'Finish',
          now: endedAt - 100,
        }),
        { summary: `Completed ${id}`, now: endedAt },
      );
      await store.saveRun(done);
    }

    expect(await store.get('swarm-active')).not.toBeNull();
    expect(await store.get('swarm-done-1')).toBeNull();
    expect(await store.get('swarm-done-2')).not.toBeNull();
    expect(await store.get('swarm-done-3')).not.toBeNull();
    expect(fsState.files.has('file:///documents/swarms/swarm-done-1.json')).toBe(false);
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

  test('ignores corrupt, mismatched, oversized, and temp files during hydration and rejects unsafe IDs', async () => {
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

    const unsafe = createSwarmRun({
      id: '../escape',
      parentSessionId: 'session-1',
      title: 'Bad',
      goal: 'Bad',
      now: 1000,
    });
    await expect(store.saveRun(unsafe)).rejects.toThrow('Invalid swarm ID');
  });

  test('supports explicit memory-only mode and retains in-memory state if disk write fails', async () => {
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
    await diskStore.saveRun(run);
    expect(await diskStore.get('swarm-mem')).toEqual(run);
    expect(fsState.files.has('file:///documents/custom-swarms/swarm-mem.json.tmp')).toBe(false);
  });
});
