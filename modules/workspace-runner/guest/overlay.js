// unkernel OverlayStore. The native owner supplies a private append-only attempt and a
// committed length. A crash before publication leaves the old cursor and index intact.
const blockSize = 4096;
const batchSize = 128;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function read(file, offset, length) {
  const bytes = file.read(offset, length);
  if (bytes.byteLength !== length) throw new Error('Short image read');
  return bytes;
}

function indexOf(file, identity) {
  if (!file?.length) return { entries: [], gen: 0 };
  const end = file.length - 4;
  const footer = read(file, end, 4);
  const size = new DataView(footer.buffer, footer.byteOffset, 4).getUint32(0, true);
  if (!size || size > end) throw new Error('Invalid workspace footer');
  const index = JSON.parse(decoder.decode(read(file, end - size, size)));
  if (index.format !== 1 || index.identity !== identity)
    throw new Error('Different workspace image');
  for (const [key, offset] of index.entries) {
    if (
      !Number.isSafeInteger(key) ||
      key < 0 ||
      (offset !== null &&
        (!Number.isSafeInteger(offset) ||
          (offset !== -1 && (offset < 0 || offset > end - size - blockSize))))
    ) {
      throw new Error('Invalid workspace block');
    }
  }
  return index;
}

/** The published system is immutable. Each project records only the blocks it changes. */
export function createOverlay(system, project, systemDigest) {
  let base;
  let changes;
  let identity;
  let generation;
  let cursor = project.length;
  let dirty = !cursor;
  function footer(entries, write) {
    const index = encoder.encode(
      JSON.stringify({ format: 1, identity, systemDigest, gen: generation, entries: [...entries] }),
    );
    const size = new Uint8Array(4);
    new DataView(size.buffer).setUint32(0, index.length, true);
    write(index);
    write(size);
  }

  function append(bytes) {
    project.write(cursor, bytes);
    cursor += bytes.length;
  }

  return {
    async open(id) {
      identity = id;
      base = new Map(indexOf(system, id).entries);
      const local = indexOf(project, id);
      if (project.length && local.systemDigest !== systemDigest)
        throw new Error('Project requires the original system image');
      changes = new Map(local.entries);
      generation = local.gen;
      const keys = new Set();
      for (const [k, v] of base) if (v !== null) keys.add(k);
      for (const [k, v] of changes) {
        if (v === null) keys.delete(k);
        else keys.add(k);
      }
      return { keys, initialized: true, gen: generation };
    },
    async getBlocks(keys) {
      const pending = project.whenActive?.();
      if (pending) await pending;
      const result = new Map();
      for (let i = 0; i < keys.length;) {
        const key = keys[i];
        const local = changes.has(key);
        const source = local ? changes : base;
        const offset = source.get(key);
        if (offset == null || offset === -1) {
          if (offset === -1) result.set(key, new Uint8Array());
          i++;
          continue;
        }
        let count = 1;
        while (
          count < batchSize &&
          i + count < keys.length &&
          changes.has(keys[i + count]) === local &&
          source.get(keys[i + count]) === offset + count * blockSize
        )
          count++;
        const bytes = read(local ? project : system, offset, count * blockSize);
        for (let j = 0; j < count; j++) {
          result.set(keys[i++], bytes.subarray(j * blockSize, (j + 1) * blockSize));
        }
      }
      return result;
    },
    async save(puts, deletes, meta) {
      const pending = project.whenActive?.();
      if (pending) await pending;
      // Keep the existing block map visible until the entire batch has been written.
      // Cloning it on every flush scales with installed disk size instead of dirty bytes.
      const data = puts.filter(([, bytes]) => bytes.length).sort(([a], [b]) => a - b);
      const start = cursor;
      for (let i = 0; i < data.length; i += batchSize) {
        const group = data.slice(i, i + batchSize);
        const buffer = new Uint8Array(group.length * blockSize);
        for (const [j, [, bytes]] of group.entries()) {
          if (bytes.byteLength !== blockSize) throw new Error('Invalid workspace write');
          buffer.set(bytes, j * blockSize);
        }
        append(buffer);
      }
      for (const key of deletes) {
        // A deletion reverts to the sparse seed, including when the system changed this block.
        if (base.has(key)) changes.set(key, null);
        else changes.delete(key);
      }
      for (const [key, bytes] of puts) if (!bytes.length) changes.set(key, -1);
      for (const [j, [key]] of data.entries()) changes.set(key, start + j * blockSize);
      if (puts.length || deletes.length || (meta?.gen ?? generation) !== generation) dirty = true;
      generation = meta?.gen ?? generation;
    },
    async clear() {
      throw new Error('Refusing to reset the workspace');
    },
    // Close this checkpoint. The native owner publishes it only after a successful durable write.
    finish() {
      if (dirty) {
        footer(changes, append);
        dirty = false;
      }
      return cursor;
    },
    // Never overwrite a committed block. Repack only when at least half the journal
    // is obsolete, with enough slack to amortize small repeated syncs.
    compact(write) {
      if (cursor < 16 * 1024 * 1024) return;
      let live = 0;
      for (const offset of changes.values()) if (offset != null && offset >= 0) live += blockSize;
      if (live * 2 >= cursor) return;
      const ranges = [...changes]
        .filter(([, offset]) => offset != null && offset >= 0)
        .sort((a, b) => a[1] - b[1]);
      const packed = new Map(changes);
      let length = 0;
      function emit(bytes) {
        write(length, bytes);
        length += bytes.length;
      }
      for (let i = 0; i < ranges.length;) {
        const start = ranges[i][1];
        let count = 1;
        while (count < batchSize && ranges[i + count]?.[1] === start + count * blockSize) count++;
        for (let j = 0; j < count; j++) packed.set(ranges[i + j][0], length + j * blockSize);
        emit(read(project, start, count * blockSize));
        i += count;
      }
      footer(packed, emit);
      // The warm VM may resume only if native opens this exact published cursor.
      changes = packed;
      cursor = length;
      return length;
    },
  };
}
