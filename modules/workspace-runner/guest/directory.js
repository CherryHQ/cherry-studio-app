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

export function mountDirectory({ entries, writable, volumes = [] }, handles, signal, start = 0) {
  const nodes = new Map();
  // Live nodes carry their own source. Only removals and overwritten destinations need a tombstone.
  const removed = new Map();
  let next = start + entries.length;
  let failure;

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
  entries.forEach(({ path, size, revision, mode, target }, index) => {
    const slot = start + index;
    const node =
      size === undefined ? directory(slot) : { type: 'file', mode: 0o644, slot, mtimeMs: revision };
    if (mode !== undefined) node.mode = mode;
    if (target !== undefined) Object.assign(node, { type: 'symlink', target });
    node.source = '/' + path;
    node.initialMode = node.mode;
    put(node.source, node);
  });

  // Mount points are local to this invocation. Never shadow a managed directory.
  for (const name of volumes) {
    const path = '/' + name;
    const node = directory(next++);
    put(path, node);
    node.volume = true;
  }

  // A library revision identifies the source. Only its open handle knows the byte range
  // the guest can actually read. Cache that length for this mount, separately from edits.
  function sourceSize(node) {
    return (node.sourceSize ??= io('opening the saved file', () => {
      const size = handles.sourceSize(node.slot);
      if (size === -2) failure ??= 'locating the saved file';
      return Number.isSafeInteger(size) && size >= 0 && size;
    }));
  }
  function sizeOf(node) {
    return node.size ?? sourceSize(node);
  }
  function attr(node) {
    const { type, slot, mode, mtimeMs } = node;
    const size = type === 'dir' ? 0 : sizeOf(node);
    // 9P defaults to user 1000. Writable projects belong to the root session running Git.
    return {
      type,
      ino: slot + 2,
      size,
      mode,
      mtimeMs,
      version: 0,
      ...(writable && { uid: 0, gid: 0 }),
    };
  }
  // A failed native operation poisons publication even if a program ignores EIO and exits zero.
  function io(stage, fn) {
    signal.throwIfAborted();
    try {
      const value = fn();
      if (value == null || value === false) fail('EIO');
      return value;
    } catch {
      failure ??= stage;
      signal.throwIfAborted();
      checkIO();
    }
  }
  function read(name, offset, length) {
    if (!length) return new Uint8Array();
    return io(name.startsWith('source:') ? 'reading the saved file' : 'reading staged data', () => {
      const bytes = new Uint8Array(handles.read(name, offset, length));
      return bytes.length === length && bytes;
    });
  }
  function stage(node, offset, bytes) {
    const data =
      bytes.byteOffset || bytes.length !== bytes.buffer.byteLength ? bytes.slice() : bytes;
    io('writing staged data', () => handles.stage(node.slot, offset, data.buffer));
  }
  function resize(node, size) {
    requireWrite();
    checkRange(size, 0);
    io('resizing staged data', () => handles.resize(node.slot, size));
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
  function unlink(path, discarded) {
    const { dir, name } = parent(path);
    if (discarded?.source) removed.set(discarded.source, discarded);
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
      const node = { type: 'file', mode: mode & 0o777, slot: next++, size: 0 };
      put(path, node);
      resize(node, 0);
      return open(node, { write: true });
    },
    mkdir(path, mode = 0o755) {
      requireWrite();
      put(path, { ...directory(next++), mode: mode & 0o777 });
    },
    symlink(path, target) {
      requireWrite();
      const data = new TextEncoder().encode(target);
      const node = { type: 'symlink', mode: 0o777, target, slot: next++ };
      put(path, node);
      resize(node, data.length);
      stage(node, 0, data);
    },
    readlink(path) {
      const node = get(path);
      if (node.type !== 'symlink') fail('EINVAL');
      return node.target;
    },
    remove(path, dir) {
      requireWrite();
      const node = get(path);
      if (path === '/' || node.volume) fail('EBUSY');
      if (dir !== (node.type === 'dir')) fail(dir ? 'ENOTDIR' : 'EISDIR');
      if (node.children?.size) fail('ENOTEMPTY');
      unlink(path, node);
    },
    rename(from, to) {
      requireWrite();
      const node = get(from);
      if (from === to) return;
      const dest = nodes.get(to);
      if (from === '/' || to === '/' || node.volume || dest?.volume) fail('EBUSY');
      if (to.startsWith(from + '/')) fail('EINVAL');
      parent(to);
      if (dest) {
        if ((dest.type === 'dir') !== (node.type === 'dir'))
          fail(node.type === 'dir' ? 'ENOTDIR' : 'EISDIR');
        if (dest.children?.size) fail('ENOTEMPTY');
        unlink(to, dest);
      }
      unlink(from);
      put(to, node);
      if (node.children)
        for (const [key, child] of nodes) {
          if (key.startsWith(from + '/')) {
            nodes.delete(key);
            nodes.set(to + key.slice(from.length), child);
          }
        }
    },
  };

  function unchanged(base, node) {
    if (!base || base.type !== node.type || sourceSize(base) !== node.size) return false;
    for (let offset = 0; offset < node.size; offset += CHUNK) {
      const length = Math.min(CHUNK, node.size - offset);
      const a = read('source:' + base.slot, offset, length);
      const b = read('staged:' + node.slot, offset, length);
      for (let i = 0; i < length; i++) if (a[i] !== b[i]) return false;
    }
    return true;
  }
  function checkIO() {
    if (failure) throw Object.assign(new Error('EIO'), { code: 'EIO', stage: failure });
  }
  function changes() {
    checkIO();
    // Report final identities, never the temporary names used by editors or a swap.
    const result = [];
    // Keep the original parent-before-child order even when a program removes children first.
    for (const base of [...removed.values()].sort((a, b) => a.slot - b.slot)) {
      const key = base.source;
      const replacement = nodes.get(key);
      if (
        !replacement ||
        replacement.source ||
        (base.type === 'dir') !== (replacement.type === 'dir')
      )
        result.push({ op: 'trash', path: key.slice(1) });
    }
    for (const [key, node] of nodes) {
      if (key === '/' || node.volume) continue;
      if (key === node.source && !node.dirty && node.mode === node.initialMode) continue;
      const path = key.slice(1);
      const prior = removed.get(key);
      const base = node.source
        ? node
        : prior && (prior.type === 'dir') === (node.type === 'dir')
          ? prior
          : undefined;
      if (node.source && node.source !== key)
        result.push({ op: 'move', from: node.source.slice(1), path });
      if (node.type === 'dir' && !base) result.push({ path });
      const written = node.dirty && !unchanged(base, node);
      if (written) result.push({ path, slot: node.slot, size: node.size });
      const standard = node.type === 'dir' ? 0o755 : 0o644;
      if (
        node.mode !== (written ? standard : (base?.initialMode ?? standard)) ||
        (written && node.target !== undefined)
      ) {
        result.push({
          op: 'attributes',
          path,
          mode: node.mode,
          ...(node.target !== undefined ? { target: node.target } : {}),
        });
      }
    }
    return result;
  }
  return { fs, changes, checkIO };
}
