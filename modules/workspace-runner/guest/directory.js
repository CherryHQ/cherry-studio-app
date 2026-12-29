// A 9p export of one authorized Cherry folder. No guest path is ever used as a native path.
const CHUNK = 128 * 1024;

function fail(code) {
  throw Object.assign(new Error(code), { code });
}

function checkRange(offset, count) {
  if (
    offset < 0 ||
    count < 0 ||
    !Number.isSafeInteger(offset) ||
    !Number.isSafeInteger(count) ||
    !Number.isSafeInteger(offset + count)
  )
    fail('EINVAL');
}

export function mountDirectory({ entries, writable }, handles, signal) {
  const nodes = new Map();
  const original = new Map();
  let next = entries.length;
  let failed = false;

  function requireWrite() {
    signal.throwIfAborted();
    if (!writable) fail('EROFS');
  }
  function get(path) {
    const node = nodes.get(path);
    if (!node) fail('ENOENT');
    return node;
  }
  function parent(path) {
    const pos = path.lastIndexOf('/');
    if (pos < 0 || path[0] !== '/') fail('EINVAL');
    const name = path.slice(pos + 1);
    if (!name || name === '.' || name === '..' || /[\\\0]/.test(name)) fail('EINVAL');
    const dir = get(path.slice(0, pos) || '/');
    if (dir.type !== 'dir') fail('ENOTDIR');
    return { dir, name };
  }
  function put(path, node) {
    if (nodes.has(path)) fail('EEXIST');
    const { dir, name } = parent(path);
    dir.children.set(name, node);
    nodes.set(path, node);
  }
  function directory(slot) {
    return { type: 'dir', mode: 0o755, slot, children: new Map() };
  }
  nodes.set('/', directory(-1));
  entries.forEach(({ path, size, revision }, slot) => {
    const node =
      size === undefined ? directory(slot) : { type: 'file', mode: 0o644, slot, mtimeMs: revision };
    put('/' + path, node);
    original.set('/' + path, node);
  });

  // A library revision identifies the source. Only its open handle knows the byte range
  // the guest can actually read. Cache that length for this mount, separately from edits.
  function sourceSize(node) {
    return (node.sourceSize ??= io(() => {
      const size = handles.sourceSize(node.slot);
      return Number.isSafeInteger(size) && size >= 0 && size;
    }));
  }
  function sizeOf(node) {
    return node.size ?? sourceSize(node);
  }
  function attr(node) {
    const { type, slot, mode, mtimeMs } = node;
    const size = type === 'file' ? sizeOf(node) : 0;
    return { type, ino: slot + 2, size, mode, mtimeMs, version: 0 };
  }
  // A failed native operation poisons publication even if a program ignores EIO and exits zero.
  function io(fn) {
    signal.throwIfAborted();
    try {
      const value = fn();
      if (value == null || value === false) fail('EIO');
      return value;
    } catch {
      failed = true;
      signal.throwIfAborted();
      fail('EIO');
    }
  }
  function read(name, offset, length) {
    if (!length) return new Uint8Array();
    return io(() => {
      const bytes = new Uint8Array(handles.read(name, offset, length));
      return bytes.length === length && bytes;
    });
  }
  function stage(node, offset, bytes) {
    const data =
      bytes.byteOffset || bytes.length !== bytes.buffer.byteLength ? bytes.slice() : bytes;
    io(() => handles.stage(node.slot, offset, data.buffer));
  }
  function resize(node, size) {
    requireWrite();
    checkRange(size, 0);
    io(() => handles.resize(node.slot, size));
    if (!node.dirty && node.slot < entries.length) {
      // First partial edit: copy the retained prefix in bounded ranges. O_TRUNC reads nothing.
      const keep = size && Math.min(sourceSize(node), size);
      for (let offset = 0; offset < keep; offset += CHUNK)
        stage(node, offset, read('source:' + node.slot, offset, Math.min(CHUNK, keep - offset)));
    }
    node.dirty = true;
    node.size = size;
    node.mtimeMs = Date.now();
  }
  function setattr(node, attrs) {
    requireWrite();
    if (attrs.size !== undefined) {
      if (node.type !== 'file') fail('EISDIR');
      resize(node, attrs.size);
    }
    if (attrs.mode !== undefined) node.mode = attrs.mode & 0o777;
    if (attrs.mtimeMs !== undefined) node.mtimeMs = attrs.mtimeMs;
  }
  function open(node, flags) {
    if (node.type !== 'file') fail('EISDIR');
    if (flags.write || flags.truncate) requireWrite();
    if (flags.truncate) resize(node, 0);
    return {
      getattr: () => attr(node),
      setattr: (attrs) => setattr(node, attrs),
      read(offset, length) {
        checkRange(offset, length);
        return read(
          (node.dirty ? 'staged:' : 'source:') + node.slot,
          offset,
          Math.max(0, Math.min(length, sizeOf(node) - offset)),
        );
      },
      write(offset, bytes) {
        requireWrite();
        if (!flags.write) fail('EBADF');
        if (flags.append) offset = sizeOf(node);
        checkRange(offset, bytes.length);
        if (!bytes.length) return 0;
        if (!node.dirty) resize(node, sizeOf(node));
        stage(node, offset, bytes);
        node.size = Math.max(node.size, offset + bytes.length);
        node.mtimeMs = Date.now();
        return bytes.length;
      },
    };
  }
  function unlink(path) {
    const { dir, name } = parent(path);
    dir.children.delete(name);
    nodes.delete(path);
  }

  const fs = {
    getattr: (path) => attr(get(path)),
    setattr: (path, attrs) => setattr(get(path), attrs),
    readdir(path) {
      const node = get(path);
      if (!node.children) fail('ENOTDIR');
      return [...node.children].map(([name, child]) => ({
        name,
        type: child.type,
        ino: child.slot + 2,
      }));
    },
    open: (path, flags) => open(get(path), flags),
    create(path, mode) {
      requireWrite();
      const node = { type: 'file', mode, slot: next++, size: 0 };
      put(path, node);
      resize(node, 0);
      return open(node, { write: true });
    },
    mkdir(path) {
      requireWrite();
      if (original.has(path)) fail('EEXIST');
      put(path, directory(next++));
    },
    remove(path, dir) {
      requireWrite();
      const node = get(path);
      // BusyBox cp unlinks before recreating its destination. Only detach a file
      // from this command's view. The immutable source stays openable for comparison.
      if (path === '/' || (original.has(path) && node.type === 'dir')) fail('EPERM');
      if (dir !== (node.type === 'dir')) fail(dir ? 'ENOTDIR' : 'EISDIR');
      if (node.children?.size) fail('ENOTEMPTY');
      unlink(path);
    },
    rename(from, to) {
      requireWrite();
      const node = get(from);
      if (from === to) return;
      // Editors replace a destination with a new sibling. Deleting managed originals
      // or moving their history requires the explicit Cherry library tools.
      if (original.has(from) || node.type !== 'file') fail('EPERM');
      parent(to);
      if (nodes.get(to)?.type === 'dir') fail('EISDIR');
      if (nodes.has(to)) unlink(to);
      unlink(from);
      put(to, node);
    },
  };

  function unchanged(path, node) {
    const base = original.get(path);
    if (!base || sourceSize(base) !== node.size) return false;
    for (let offset = 0; offset < node.size; offset += CHUNK) {
      const length = Math.min(CHUNK, node.size - offset);
      const a = read('source:' + base.slot, offset, length);
      const b = read('staged:' + node.slot, offset, length);
      for (let i = 0; i < length; i++) if (a[i] !== b[i]) return false;
    }
    return true;
  }
  function changes() {
    if (failed) fail('EIO');
    // Publication creates versions. It must never silently accept a deletion.
    for (const path of original.keys()) if (!nodes.has(path)) fail('EPERM');
    const result = [];
    for (const [key, node] of nodes) {
      if (key === '/') continue;
      const path = key.slice(1);
      if (node.type === 'dir' && !original.has(key)) result.push({ path });
      if (node.dirty && !unchanged(key, node))
        result.push({ path, slot: node.slot, size: node.size });
    }
    return result;
  }
  return { fs, changes };
}
