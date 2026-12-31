import { mountDirectory } from '../directory.js';
import { executeProject } from '../project.js';

const signal = new AbortController().signal;
const path = '/素材/图.bin';
function setup(writable = true) {
  const entries = [
    { path: '素材' },
    { path: path.slice(1), size: 4, revision: 123 },
    { path: 'unread', size: 99999999, revision: 10 },
  ];
  const data = new Map([['source:1', Uint8Array.of(0, 255, 128, 3)]]);
  const resize = (slot, size) => {
    const key = 'staged:' + slot;
    const bytes = new Uint8Array(size);
    bytes.set(data.get(key)?.subarray(0, size) ?? []);
    data.set(key, bytes);
    return true;
  };
  const handles = {
    sourceSize: jest.fn((slot) => data.get('source:' + slot).length),
    read: jest.fn((key, start, length) => data.get(key).slice(start, start + length).buffer),
    resize,
    stage(slot, offset, buffer) {
      const key = 'staged:' + slot;
      resize(slot, Math.max(data.get(key)?.length ?? 0, offset + buffer.byteLength));
      data.get(key).set(new Uint8Array(buffer), offset);
      return true;
    },
  };
  const mount = { entries, writable };
  return { ...mountDirectory(mount, handles, signal), data, handles, mount };
}

test('a nested listing reads no content and a binary range uses only the selected handle', () => {
  const { fs, handles, changes } = setup(false);
  expect(fs.readdir('/素材')[0].name).toBe('图.bin');
  expect(handles.sourceSize).not.toHaveBeenCalled();
  expect(fs.getattr(path).size).toBe(4);
  expect(handles.read).not.toHaveBeenCalled();
  const reader = fs.open(path, { read: true });
  expect(reader.read(1, 2)).toEqual(Uint8Array.of(255, 128));
  expect(reader.read(9, 1)).toHaveLength(0);
  expect(handles.read).toHaveBeenCalledTimes(1);
  expect(handles.read).toHaveBeenCalledWith('source:1', 1, 2);
  expect(handles.sourceSize.mock.calls).toEqual([[1]]);
  expect(() => fs.open(path, { write: true })).toThrow('EROFS');
  expect(() => fs.mkdir('/dir')).toThrow('EROFS');
  expect(changes()).toEqual([]);
});

test('Git sees the command owner on the project root, mounted entries and new files', () => {
  const { fs } = setup();
  const owner = { uid: 0, gid: 0 };
  fs.mkdir('/.git');
  const config = fs.create('/.git/config', 0o644);
  for (const name of ['/', '/素材', path, '/.git', '/.git/config']) {
    expect(fs.getattr(name)).toMatchObject(owner);
  }
  expect(config.getattr()).toMatchObject(owner);
});

test.each([0, 99999])('the actual source length wins over a stale %i byte snapshot', (size) => {
  const { handles, mount } = setup();
  mount.entries[1].size = size;
  const { fs, changes } = mountDirectory(mount, handles, signal);
  const f = fs.open(path, { read: true, write: true, append: true });
  expect(f.read(0, 100)).toEqual(Uint8Array.of(0, 255, 128, 3));
  expect(fs.getattr(path).size).toBe(4);
  f.write(0, Uint8Array.of(4));
  expect(f.read(0, 100)).toEqual(Uint8Array.of(0, 255, 128, 3, 4));
  expect(changes()).toEqual([{ path: path.slice(1), slot: 1, size: 5 }]);
  expect(handles.sourceSize).toHaveBeenCalledTimes(1);
});

test('a new command reopens the current version, including a genuine empty file', () => {
  const { fs, mount, handles, data } = setup();
  expect(fs.getattr(path).size).toBe(4);
  data.set('source:1', new Uint8Array());
  const fresh = mountDirectory(mount, handles, signal);
  expect(fresh.fs.getattr(path).size).toBe(0);
  expect(fresh.fs.open(path, { read: true }).read(0, 5)).toHaveLength(0);
  expect(handles.read).not.toHaveBeenCalled();
  expect(fresh.changes()).toEqual([]);
});

test.each([0, 1])(
  'missing sources identify the failed operation and block publication even after exit %i',
  async (exitCode) => {
    const { mount, handles } = setup();
    handles.sourceSize.mockReturnValue(-2);
    const vm = {
      async mount(_, fs) {
        fs.create('/sibling', 0o644);
        expect(() => fs.getattr(path)).toThrow('EIO');
        return { unmount: jest.fn() };
      },
      exec: async () => ({ exitCode, stderr: 'cat: I/O error', stdout: '' }),
    };
    const job = { kind: 'run', argv: ['sh'], mount };
    expect(await executeProject(vm, job, signal, handles)).toMatchObject({
      exitCode: null,
      changes: [],
      stderr: expect.stringMatching(
        /cat: I\/O error\n.*locating the saved file.*No changes were saved/,
      ),
    });
  },
);

test('a caught attachment I/O failure cannot publish project edits or leak a native path', async () => {
  const { mount, handles } = setup();
  handles.sourceSize.mockImplementation(() => {
    throw new Error('/private/data/secret');
  });
  const vm = {
    async mount(at, fs) {
      if (at === '/attachments') expect(() => fs.getattr('/unread')).toThrow('EIO');
      else fs.create('/sibling', 0o644);
      return { unmount() {} };
    },
    exec: async () => ({ exitCode: 0, stderr: '', stdout: 'partial' }),
  };
  const job = { kind: 'run', argv: ['sh'], mount: { ...mount, attachmentStart: 2 } };
  const output = await executeProject(vm, job, signal, handles);
  expect(output).toMatchObject({ exitCode: null, changes: [], stdout: 'partial' });
  expect(output.stderr).toContain('opening the saved file');
  expect(output.stderr).not.toContain('secret');
});

test('partial edits preserve bytes, skip unchanged rewrites and never mutate a source', () => {
  const { fs, changes, data } = setup();
  const f = fs.open(path, { write: true });
  f.write(1, Uint8Array.of(9, 255, 128, 9).subarray(1, 3));
  expect(changes()).toEqual([]);
  f.setattr({ size: 3 });
  f.write(4, Uint8Array.of(0xff));
  expect(f.read(0, 5)).toEqual(Uint8Array.of(0, 255, 128, 0, 255));
  expect(changes()).toEqual([{ path: path.slice(1), slot: 1, size: 5 }]);
  expect(data.get('source:1')).toEqual(Uint8Array.of(0, 255, 128, 3));
});

test('an editor can atomically replace via a sibling without removing managed history', () => {
  const { fs, changes } = setup();
  fs.mkdir('/out');
  fs.create('/out/empty', 0o644);
  const before = fs.open(path, { read: true });
  fs.create('/temp', 0o644).write(0, Uint8Array.of(1));
  fs.rename('/temp', path);
  expect(before.read(1, 1)).toEqual(Uint8Array.of(255));
  expect(changes()).toEqual([
    { path: 'out' },
    { path: 'out/empty', slot: 4, size: 0 },
    { path: path.slice(1), slot: 5, size: 1 },
  ]);
  expect(() => fs.remove('/素材', true)).toThrow('ENOTEMPTY');
  expect(() => fs.create('/../escape', 0o644)).toThrow();
});

test('a moved then removed tree reports original paths in source order, including a replaced file', () => {
  const { fs, changes } = setup();
  fs.rename('/素材', '/tmp');
  fs.rename('/unread', '/tmp/图.bin');
  fs.remove('/tmp/图.bin', false);
  fs.remove('/tmp', true);
  expect(changes()).toEqual([
    { op: 'trash', path: '素材' },
    { op: 'trash', path: path.slice(1) },
    { op: 'trash', path: 'unread' },
  ]);
});

test('moves a directory tree without copying, persists mode and stores link text, not host paths', () => {
  const { fs, changes, handles, data } = setup();
  fs.rename('/素材', '/lib');
  fs.setattr('/lib/图.bin', { mode: 0o755 });
  fs.symlink('/tool', 'lib/图.bin');
  expect(fs.readlink('/tool')).toBe('lib/图.bin');
  expect(data.get('staged:3')).toEqual(new TextEncoder().encode('lib/图.bin'));
  expect(changes()).toEqual([
    { op: 'move', from: '素材', path: 'lib' },
    { op: 'move', from: path.slice(1), path: 'lib/图.bin' },
    { op: 'attributes', path: 'lib/图.bin', mode: 0o755 },
    { path: 'tool', slot: 3, size: 11 },
    { op: 'attributes', path: 'tool', mode: 0o777, target: 'lib/图.bin' },
  ]);
  expect(handles.read).not.toHaveBeenCalled();
  expect(() => setup(false).fs.symlink('/x', 'lib')).toThrow('EROFS');
  expect(() => fs.rename('/lib', '/lib/child')).toThrow('EINVAL');
});

test('unlink then recreate produces a version, keeps old readers and skips identical copies', () => {
  const { fs, changes } = setup();
  const before = fs.open(path, { read: true });
  fs.remove(path, false);
  expect(() => fs.getattr(path)).toThrow('ENOENT');
  const copy = fs.create(path, 0o644);
  copy.write(0, before.read(0, 4));
  expect(changes()).toEqual([]);
  copy.write(1, Uint8Array.of(1));
  expect(before.read(1, 1)).toEqual(Uint8Array.of(255));
  expect(changes()).toEqual([{ path: path.slice(1), slot: 3, size: 4 }]);
});

test('a deletion and a sibling write are returned for a single publication', async () => {
  const { mount, handles } = setup();
  const vm = {
    async mount(_, fs) {
      fs.create('/sibling', 0o644);
      fs.remove(path, false);
      return { unmount: jest.fn() };
    },
    exec: async () => ({ exitCode: 0, stdout: '', stderr: '' }),
  };
  const job = { kind: 'run', argv: ['sh'], mount };
  expect(await executeProject(vm, job, signal, handles)).toMatchObject({
    exitCode: 0,
    changes: [
      { op: 'trash', path: path.slice(1) },
      { path: 'sibling', slot: 3, size: 0 },
    ],
  });
});

test('a failed native write cannot publish partial data even if the command catches the I/O error', () => {
  const { fs, changes, handles } = setup();
  handles.stage = () => false;
  const writer = fs.open(path, { write: true, truncate: true });
  expect(handles.read).not.toHaveBeenCalled();
  expect(() => writer.write(0, Uint8Array.of(1))).toThrow('EIO');
  expect(() => changes()).toThrow('EIO');
});

test('a process holding the mount prevents publication and explains the failure without replay', async () => {
  const { mount, handles } = setup();
  const vm = {
    async mount(_, fs) {
      fs.create('/sibling', 0o644);
      return {
        unmount: async () => {
          throw Object.assign(new Error(), { code: 'EBUSY' });
        },
      };
    },
    exec: jest.fn(async () => ({ exitCode: 0, stderr: '', stdout: '' })),
  };
  const job = { kind: 'run', argv: ['sh'], mount };
  expect(await executeProject(vm, job, signal, handles)).toMatchObject({
    exitCode: null,
    changes: [],
    stderr: expect.stringContaining('foreground'),
  });
  expect(vm.exec).toHaveBeenCalledTimes(1);
});

test.each([0, 1])('publish only after unmount and successful exit (%i)', async (exitCode) => {
  const { mount, handles } = setup();
  const job = { kind: 'run', argv: ['id'], mount };
  const unmount = jest.fn();
  const vm = {
    async mount(at, fs, options) {
      expect([at, options.readOnly]).toEqual(['/workspace', false]);
      fs.create('/new', 0o644);
      return { unmount };
    },
    async exec(program, args, options) {
      expect(options).toMatchObject({
        user: 'root',
        cwd: '/workspace',
        env: { NODE_PATH: '/data/project/node_modules' },
      });
      return { exitCode };
    },
  };
  const result = await executeProject(vm, job, signal, handles);
  expect(unmount).toHaveBeenCalledTimes(1);
  expect(result.changes).toEqual(exitCode ? [] : [{ path: 'new', slot: 3, size: 0 }]);
});
