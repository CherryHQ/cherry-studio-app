import { FileOperationError } from '../errors';
import type { Cell, DataRow } from '../tables/query';
import { takeCodePoints } from '../text';

/** Preserve exact common runs. Patience anchors prevent a single insertion shifting all later lines. */
export function lineChanges(left: string, right: string, offset: number, limit: number) {
  const a = left.split(/\r?\n/),
    b = right.split(/\r?\n/);
  if (a.length + b.length > 200000)
    throw new FileOperationError('Comparison exceeds 200,000 lines.');
  function unique(lines: string[]) {
    const positions = new Map<string, number>();
    lines.forEach((line, i) => positions.set(line, positions.has(line) ? -1 : i));
    return positions;
  }
  const before = unique(a),
    after = unique(b);
  const tails: { a: number; b: number; prev: number }[] = [];
  const sequence: number[] = [];
  for (const [line, i] of before) {
    const j = after.get(line) ?? -1;
    if (i < 0 || j < 0) continue;
    let lo = 0,
      hi = sequence.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (tails[sequence[mid]!]!.b < j) lo = mid + 1;
      else hi = mid;
    }
    sequence[lo] = tails.push({ a: i, b: j, prev: sequence[lo - 1] ?? -1 }) - 1;
  }
  const anchors = [{ a: a.length, b: b.length }];
  for (let i = sequence.at(-1) ?? -1; i >= 0; i = tails[i]!.prev) anchors.push(tails[i]!);
  const changes: {
    leftLine: number;
    rightLine: number;
    removed: number;
    added: number;
    before: string;
    after: string;
    clipped: boolean;
  }[] = [];
  let total = 0,
    x = 0,
    y = 0;
  for (const anchor of anchors.toReversed()) {
    let endA = anchor.a,
      endB = anchor.b;
    while (x < endA && y < endB && a[x] === b[y]) {
      x++;
      y++;
    }
    while (x < endA && y < endB && a[endA - 1] === b[endB - 1]) {
      endA--;
      endB--;
    }
    if ((x < endA || y < endB) && total++ >= offset && changes.length < limit) {
      const oldText = takeCodePoints(a.slice(x, endA).join('\n'), 800);
      const newText = takeCodePoints(b.slice(y, endB).join('\n'), 800);
      changes.push({
        leftLine: x + 1,
        rightLine: y + 1,
        removed: endA - x,
        added: endB - y,
        before: oldText.value,
        after: newText.value,
        clipped: oldText.didTruncate || newText.didTruncate,
      });
    }
    x = anchor.a + 1;
    y = anchor.b + 1;
  }
  return {
    total,
    changes,
    nextOffset: offset + changes.length < total ? offset + changes.length : null,
  };
}

export function rowChanges(
  left: DataRow[],
  right: DataRow[],
  key: string,
  offset: number,
  limit: number,
) {
  function byKey(rows: DataRow[]) {
    const map = new Map<Cell, DataRow>();
    for (const row of rows) {
      const id = row[key];
      if (!Object.hasOwn(row, key) || id == null || id === '' || map.has(id))
        throw new FileOperationError('Each row needs a unique non-empty key.');
      map.set(id, row);
    }
    return map;
  }
  const a = byKey(left),
    b = byKey(right);
  const counts = { added: 0, removed: 0, changed: 0 };
  let total = 0;
  const changes: { key: Cell; kind: string; before: DataRow | null; after: DataRow | null }[] = [];
  for (const id of new Set([...a.keys(), ...b.keys()])) {
    const before = a.get(id) ?? null,
      after = b.get(id) ?? null;
    if (
      before &&
      after &&
      Object.keys(before).length === Object.keys(after).length &&
      Object.keys(before).every((k) => Object.hasOwn(after, k) && before[k] === after[k])
    )
      continue;
    const kind = !before ? 'added' : !after ? 'removed' : 'changed';
    counts[kind]++;
    if (total++ >= offset && changes.length < limit) changes.push({ key: id, kind, before, after });
  }
  if (JSON.stringify(changes).length > 48000)
    throw new FileOperationError('Comparison exceeds output budget. Lower limit.');
  return {
    counts,
    total,
    changes,
    nextOffset: offset + changes.length < total ? offset + changes.length : null,
  };
}
