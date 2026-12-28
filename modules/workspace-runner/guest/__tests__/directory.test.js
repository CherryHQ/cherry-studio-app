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
  expect(fs.getattr('/unread').size).toBe(99999999);
  expect(handles.read).not.toHaveBeenCalled();
  const reader = fs.open(path, { read: true });
  expect(reader.read(1, 2)).toEqual(Uint8Array.of(255, 128));
  expect(reader.read(9, 1)).toHaveLength(0);
  expect(handles.read).toHaveBeenCalledTimes(1);
  expect(handles.read).toHaveBeenCalledWith('source:1', 1, 2);
  expect(() => fs.open(path, { write: true })).toThrow('EROFS');
  expect(() => fs.mkdir('/dir')).toThrow('EROFS');
  expect(changes()).toEqual([]);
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
  expect(() => fs.remove(path, false)).toThrow('EPERM');
  expect(() => fs.rename(path, '/moved')).toThrow('EPERM');
  expect(() => fs.create('/../escape', 0o644)).toThrow();
  expect(fs.symlink).toBeUndefined();
});

test('a failed native write cannot publish partial data even if the command catches the I/O error', () => {
  const { fs, changes, handles } = setup();
  handles.stage = () => false;
  const writer = fs.open(path, { write: true, truncate: true });
  expect(handles.read).not.toHaveBeenCalled();
  expect(() => writer.write(0, Uint8Array.of(1))).toThrow('EIO');
  expect(() => changes()).toThrow('EIO');
});

test.each([0, 1])('publish only after unmount and successful exit (%i)', async (exitCode) => {
  const { mount, handles } = setup();
  const job = { kind: 'run', root: true, argv: ['id'], files: [], mount };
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
