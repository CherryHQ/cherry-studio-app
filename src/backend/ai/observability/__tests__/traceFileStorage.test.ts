import { Directory, File } from 'expo-file-system';
import { readDirectoryAsync } from 'expo-file-system/legacy';

import { LOCAL_PROFILE, setActiveProfile } from '@/shared/data/activeProfile';

import { TRACE_RETENTION, traceFileStorage } from '../traceFileStorage';

jest.mock('expo-crypto', () => {
  let sequence = 0;
  return {
    randomUUID: () => `00000000-0000-4000-8000-${(++sequence).toString().padStart(12, '0')}`,
  };
});

jest.mock('expo-file-system', () => {
  const directories = new Set<string>();
  const files = new Map<string, string>();
  const readBytes = jest.fn();
  const writeBytes = jest.fn();
  const join = (parts: (string | { uri: string })[]) =>
    parts.map((part) => (typeof part === 'string' ? part : part.uri).replace(/\/+$/, '')).join('/');
  class MockDirectory {
    readonly uri: string;
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = `${join(parts)}/`;
    }
    get exists() {
      return directories.has(this.uri);
    }
    create() {
      // iOS can reject a new descendant when an existing parent uses different casing.
      for (const existing of directories) {
        if (
          this.uri.toLowerCase().startsWith(existing.toLowerCase()) &&
          !this.uri.startsWith(existing)
        )
          throw new Error('Parent directory uses different letter case');
      }
      directories.add(this.uri);
    }
    list() {
      return [...files.keys()]
        .filter((uri) => uri.startsWith(this.uri))
        .map((uri) => new MockFile(uri));
    }
    delete() {
      directories.delete(this.uri);
      for (const uri of files.keys()) if (uri.startsWith(this.uri)) files.delete(uri);
    }
  }
  class MockFile {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = join(parts);
    }
    get exists() {
      return files.has(this.uri);
    }
    get name() {
      return this.uri.split('/').at(-1)!;
    }
    get size() {
      return new TextEncoder().encode(files.get(this.uri) ?? '').byteLength;
    }
    create() {
      files.set(this.uri, '');
    }
    writeSync() {
      throw new Error('Unexpected synchronous trace write');
    }
    async write(content: string | Uint8Array) {
      files.set(
        this.uri,
        typeof content === 'string' ? content : new TextDecoder().decode(content),
      );
    }
    open() {
      const uri = this.uri;
      if (!files.has(uri)) throw new Error(`Missing trace file: ${uri}`);
      return {
        offset: 0,
        get size() {
          return new TextEncoder().encode(files.get(uri) ?? '').byteLength;
        },
        readBytesSync() {
          throw new Error('Unexpected synchronous trace read');
        },
        async readBytes(length: number) {
          readBytes(length);
          const bytes = new TextEncoder()
            .encode(files.get(uri) ?? '')
            .slice(this.offset, this.offset + length);
          this.offset += bytes.length;
          return bytes;
        },
        writeBytesSync() {
          throw new Error('Unexpected synchronous trace append');
        },
        async writeBytes(bytes: Uint8Array) {
          writeBytes(bytes);
          const previous = new TextEncoder().encode(files.get(uri) ?? '');
          const next = new Uint8Array(Math.max(previous.length, this.offset + bytes.length));
          next.set(previous);
          next.set(bytes, this.offset);
          files.set(uri, new TextDecoder().decode(next));
          this.offset += bytes.length;
        },
        close() {},
      };
    }
    delete() {
      files.delete(this.uri);
    }
    move(destination: MockFile) {
      files.set(destination.uri, files.get(this.uri)!);
      files.delete(this.uri);
      // Expo updates the source object's URI, so cleanup must not delete the committed file.
      this.uri = destination.uri;
    }
    copy(destination: MockFile) {
      files.set(destination.uri, files.get(this.uri)!);
    }
  }
  return {
    FileMode: { ReadWrite: 'rw' },
    Directory: MockDirectory,
    File: MockFile,
    Paths: { document: 'file:///documents', cache: 'file:///cache' },
    testState: { directories, files, readBytes, writeBytes },
  };
});

jest.mock('expo-file-system/legacy', () => {
  const { testState } = jest.requireMock<{
    testState: { directories: Set<string>; files: Map<string, string> };
  }>('expo-file-system');
  return {
    readDirectoryAsync: jest.fn(async (uri: string) =>
      [...testState.files.keys(), ...testState.directories]
        .filter((path) => path.startsWith(uri) && path !== uri)
        .map((path) => path.slice(uri.length).replace(/\/$/, ''))
        .filter((name) => !name.includes('/')),
    ),
    async getInfoAsync(uri: string) {
      if (testState.directories.has(uri) || testState.directories.has(`${uri}/`))
        return { exists: true, isDirectory: true };
      const content = testState.files.get(uri);
      return content === undefined
        ? { exists: false }
        : { exists: true, isDirectory: false, size: new TextEncoder().encode(content).byteLength };
    },
    async deleteAsync(uri: string) {
      testState.files.delete(uri);
    },
  };
});

const { testState } = jest.requireMock<{
  testState: {
    directories: Set<string>;
    files: Map<string, string>;
    readBytes: jest.Mock;
    writeBytes: jest.Mock;
  };
}>('expo-file-system');
const directory = 'file:///documents/Runtime/trace/v1/';
const dayMs = 24 * 60 * 60 * 1000;
let now = 2_000_000_000_000;
const diagnostics = { droppedRecords: 0, writeFailures: 0 };
const name = (timestamp: number, index = 1) =>
  `${timestamp}-00000000-0000-4000-8000-${index.toString().padStart(12, '0')}.jsonl`;

function addProfile(index: number): string {
  const root = 'file:///documents/profiles/';
  const profile = `${root}10000000-0000-4000-8000-${index.toString().padStart(12, '0')}/`;
  const trace = `${profile}Runtime/trace/v1/`;
  for (const path of [root, profile, trace]) testState.directories.add(path);
  return trace;
}

beforeEach(() => {
  jest.clearAllMocks();
  now += dayMs * 2;
  setActiveProfile(LOCAL_PROFILE);
  testState.directories.clear();
  testState.files.clear();
});
afterEach(() => jest.restoreAllMocks());

describe('traceFileStorage', () => {
  it('appends and prunes retained history without synchronous directory scans or file stats', async () => {
    testState.directories.add(directory);
    const current = `${directory}${name(now)}`;
    const expired = `${directory}${name(now - TRACE_RETENTION.maxAgeMs - 1)}`;
    testState.files.set(current, '{"revision":1}\n');
    testState.files.set(expired, 'expired');
    const list = jest.spyOn(Directory.prototype, 'list').mockImplementation(() => {
      throw new Error('Synchronous history traversal blocks chat interactions');
    });
    const size = jest.spyOn(File.prototype, 'size', 'get').mockImplementation(() => {
      throw new Error('Synchronous history metadata blocks chat interactions');
    });
    try {
      await traceFileStorage.writeBatch(['{"revision":2}'], now + 1);
      await traceFileStorage.prune(now + 1);
      expect([...testState.files.entries()]).toEqual([
        [current, '{"revision":1}\n{"revision":2}\n'],
      ]);
    } finally {
      list.mockRestore();
      size.mockRestore();
    }
  });

  it('keeps the committed JSONL batch after the native move mutates the source URI', async () => {
    const write = jest.spyOn(File.prototype, 'write');
    const writeSync = jest.spyOn(File.prototype, 'writeSync');
    await expect(
      traceFileStorage.writeBatch(['{"revision":1}', '{"revision":2}'], now),
    ).resolves.toEqual({ rotated: true });
    expect(write).toHaveBeenCalledTimes(1);
    expect(writeSync).not.toHaveBeenCalled();
    expect([...testState.files.values()]).toEqual(['{"revision":1}\n{"revision":2}\n']);
    expect([...testState.files.keys()][0]).toMatch(/\.jsonl$/);
  });

  it('reuses a verified active file without rescanning or rereading its tail', async () => {
    await traceFileStorage.writeBatch(['first'], now);
    await traceFileStorage.writeBatch(['second'], now + 1);
    await traceFileStorage.writeBatch(['third'], now + 2);

    expect(readDirectoryAsync).toHaveBeenCalledTimes(1);
    expect(testState.readBytes).not.toHaveBeenCalled();
    expect(testState.writeBytes).toHaveBeenCalledTimes(2);
    expect([...testState.files.values()]).toEqual(['first\nsecond\nthird\n']);
  });

  it('retains more than 512 small flushes without creating one file per batch', async () => {
    for (let index = 0; index < 600; index += 1) {
      await traceFileStorage.writeBatch([JSON.stringify({ index })], now + index);
      await traceFileStorage.prune(now + index);
    }
    expect(testState.files.size).toBe(1);
    const lines = [...testState.files.values()][0].trim().split('\n');
    expect(lines).toHaveLength(600);
    expect(JSON.parse(lines[0])).toEqual({ index: 0 });
    expect(JSON.parse(lines[599])).toEqual({ index: 599 });
  });

  it('rolls at the byte limit and UTC day boundary without changing the previous file', async () => {
    const initial = 'x'.repeat(1024 * 1024 - 20);
    await traceFileStorage.writeBatch([initial], now);
    const [previous] = testState.files.keys();
    const line = '{"revision":2}';
    await traceFileStorage.writeBatch([line], now + 1);
    expect(readDirectoryAsync).toHaveBeenCalledTimes(1);
    await expect(traceFileStorage.writeBatch([line], now + 2)).resolves.toEqual({ rotated: true });
    expect(readDirectoryAsync).toHaveBeenCalledTimes(2);
    expect(testState.files.size).toBe(2);
    expect(testState.files.get(previous!)).toBe(`${initial}\n${line}\n`);
    await expect(traceFileStorage.writeBatch(['{"revision":3}'], now + dayMs)).resolves.toEqual({
      rotated: true,
    });
    expect(readDirectoryAsync).toHaveBeenCalledTimes(3);
    expect(testState.files.size).toBe(3);
  });

  it('separates an interrupted tail from the next valid record', async () => {
    testState.directories.add(directory);
    const path = `${directory}${name(now)}`;
    testState.files.set(path, '{"revision":1}\n{"interrupted":');
    await traceFileStorage.writeBatch(['{"revision":2}'], now + 1);
    expect(testState.files.get(path)).toBe('{"revision":1}\n{"interrupted":\n{"revision":2}\n');
    await traceFileStorage.writeBatch(['{"revision":3}'], now + 2);
    expect(testState.readBytes.mock.calls).toEqual([[1]]);
  });

  it('rescans and verifies the tail after an append fails', async () => {
    await traceFileStorage.writeBatch(['first'], now);
    testState.writeBytes.mockImplementationOnce(() => {
      throw new Error('append failed');
    });
    await expect(traceFileStorage.writeBatch(['failed'], now + 1)).rejects.toThrow('append failed');
    await traceFileStorage.writeBatch(['third'], now + 2);
    expect(readDirectoryAsync).toHaveBeenCalledTimes(2);
    expect(testState.readBytes.mock.calls).toEqual([[1]]);
    expect([...testState.files.values()]).toEqual(['first\nthird\n']);
  });

  it('invalidates cached metadata when pruning removes the active file', async () => {
    await traceFileStorage.writeBatch(['old'], now);
    await traceFileStorage.prune(now + TRACE_RETENTION.maxAgeMs + 1);
    expect(testState.files.size).toBe(0);
    await expect(traceFileStorage.writeBatch(['new'], now + 1)).resolves.toEqual({ rotated: true });
    expect([...testState.files.values()]).toEqual(['new\n']);
  });

  it('prunes owned temporary and expired batches across inactive profiles and limits total files', async () => {
    testState.directories.add(directory);
    const inactive = addProfile(1);
    testState.files.set(`${inactive}${name(now - TRACE_RETENTION.maxAgeMs - 1)}`, 'expired');
    testState.files.set(`${inactive}${name(now)}.tmp`, 'incomplete');
    testState.files.set(`${directory}unrelated.txt`, 'keep');
    for (let index = 0; index <= TRACE_RETENTION.maxFiles; index += 1) {
      testState.files.set(
        `${index % 2 ? inactive : directory}${name(now - index, index)}`,
        'current',
      );
    }
    await traceFileStorage.prune(now);
    expect(testState.files.size).toBe(TRACE_RETENTION.maxFiles + 1);
    expect([...testState.files.values()]).not.toContain('expired');
    expect([...testState.files.values()]).not.toContain('incomplete');
    expect(testState.files.get(`${directory}unrelated.txt`)).toBe('keep');
    expect(
      testState.files.has(
        `${directory}${name(now - TRACE_RETENTION.maxFiles, TRACE_RETENTION.maxFiles)}`,
      ),
    ).toBe(false);
  });

  it('keeps the newest files within the byte limit', async () => {
    testState.directories.add(directory);
    testState.files.set(`${directory}${name(now)}`, 'a'.repeat(TRACE_RETENTION.maxBytes));
    testState.files.set(`${directory}${name(now - 1)}`, 'older');
    await traceFileStorage.prune(now);
    expect([...testState.files.keys()]).toEqual([`${directory}${name(now)}`]);
  });

  it('shares the byte budget across profiles without touching profile data or unknown directories', async () => {
    testState.directories.add(directory);
    const first = addProfile(1);
    const second = addProfile(2);
    const firstFile = `${first}${name(now - 1)}`;
    const secondFile = `${second}${name(now)}`;
    testState.files.set(firstFile, 'a'.repeat(TRACE_RETENTION.maxBytes / 2));
    testState.files.set(secondFile, 'b'.repeat(TRACE_RETENTION.maxBytes / 2));
    testState.files.set(`${directory}${name(now - 2)}`, 'over installation budget');
    const unrelated = [
      'file:///documents/profiles/10000000-0000-4000-8000-000000000001/database/cherry.db',
      `file:///documents/profiles/unknown/Runtime/trace/v1/${name(now - TRACE_RETENTION.maxAgeMs - 1)}`,
    ];
    testState.directories.add('file:///documents/profiles/unknown/');
    for (const file of unrelated) testState.files.set(file, 'keep');
    await traceFileStorage.prune(now);
    expect([...testState.files.keys()].sort()).toEqual(
      [firstFile, secondFile, ...unrelated].sort(),
    );
  });

  it('exports only the active profile even though retention visits every profile', async () => {
    testState.directories.add(directory);
    const inactive = addProfile(1);
    const localFile = `${directory}${name(now)}`;
    const inactiveFile = `${inactive}${name(now - 1)}`;
    testState.files.set(localFile, 'local record');
    testState.files.set(inactiveFile, 'inactive record');
    const snapshot = await traceFileStorage.snapshot(now, diagnostics);
    expect(snapshot.metadata.retention).toMatchObject({
      scope: 'installation',
      maxBytes: 20 * 1024 * 1024,
    });
    const copies = snapshot.files.filter((file) => file.name.endsWith('.jsonl'));
    expect(copies.map((file) => testState.files.get(file.uri))).toEqual(['local record']);
    expect(testState.files.get(inactiveFile)).toBe('inactive record');
    snapshot.dispose();
  });

  it('returns independent copies plus a manifest that remain stable after source retention', async () => {
    await traceFileStorage.writeBatch(['{"revision":1}'], now);
    const write = jest.spyOn(File.prototype, 'write');
    const snapshot = await traceFileStorage.snapshot(now, diagnostics);
    const batch = snapshot.files.find((file) => file.name.endsWith('.jsonl'))!;
    const manifest = snapshot.files.find((file) => file.name === 'manifest.json')!;
    expect(JSON.parse(testState.files.get(manifest.uri)!)).toMatchObject({
      schemaVersion: 1,
      capture: 'metadata',
      diagnostics,
      files: [{ name: batch.name, size: batch.size }],
    });
    expect(write).toHaveBeenCalledTimes(1);
    await traceFileStorage.writeBatch(['{"revision":2}'], now + 1);
    expect(testState.files.get(batch.uri)).toBe('{"revision":1}\n');
    await traceFileStorage.prune(now + TRACE_RETENTION.maxAgeMs + 1);
    expect(testState.files.get(batch.uri)).toBe('{"revision":1}\n');
    snapshot.dispose();
    snapshot.dispose();
    expect(testState.files.size).toBe(0);
  });

  it('shares the diagnostic cache parent without a case conflict or removing an upload archive', async () => {
    testState.directories.add('file:///cache/Diagnostics/');
    const archive = 'file:///cache/Diagnostics/upload/archive.zip';
    testState.files.set(archive, 'upload archive');

    const snapshot = await traceFileStorage.snapshot(now, diagnostics);
    const manifest = snapshot.files.find((file) => file.name === 'manifest.json')!;
    expect(JSON.parse(testState.files.get(manifest.uri)!)).toMatchObject({
      capture: 'metadata',
      diagnostics,
      files: [],
    });
    snapshot.dispose();
    expect([...testState.files.entries()]).toEqual([[archive, 'upload archive']]);
  });
});
