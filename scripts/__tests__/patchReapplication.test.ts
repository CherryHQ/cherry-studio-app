import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { parse, parseAllDocuments } from 'yaml';

// EAS reinstalls after prebuild, and a non-trivial pnpm install re-applies patches in place. A
// patched file whose every hunk still matches the patched source then receives the change twice
// (duplicate imports, Kotlin "Conflicting overloads"). Each patched file needs at least one hunk
// whose original lines disappear once applied.
type Hunk = { original: string[]; adds: boolean };

function patchedFiles(patch: string): Map<string, Hunk[]> {
  const files = new Map<string, Hunk[]>();
  for (const section of patch.split(/^(?=diff --git )/m)) {
    const header = /^diff --git a\/\S+ b\/(\S+)/.exec(section);
    if (!header || section.includes('\n--- /dev/null')) continue;
    const hunks = section
      .split(/^(?=@@ )/m)
      .slice(1)
      .map((hunk) => {
        const lines = hunk.split('\n').slice(1);
        return {
          adds: lines.some((line) => line.startsWith('+')),
          original: lines
            .filter((line) => line.startsWith(' ') || line.startsWith('-'))
            .map((line) => line.slice(1)),
        };
      });
    files.set(header[1], hunks);
  }
  return files;
}

function contains(source: string[], block: string[]): boolean {
  return source.some((_, start) => block.every((line, offset) => source[start + offset] === line));
}

function virtualStoreEntry(snapshot: string, maxLength: number): string {
  // Match pnpm 12's virtual-store directory naming, including short names.
  const filename = snapshot
    .replace(/[\\/:*?"<>|]/g, '+')
    .replace(/\)$/, '')
    .replace(/\)\(|[()]/g, '_');
  if (filename.length <= maxLength && filename === filename.toLowerCase()) return filename;
  const hash = createHash('sha256').update(filename).digest('hex').slice(0, 32);
  return `${filename.slice(0, maxLength - hash.length - 1)}_${hash}`;
}

const workspace = parse(readFileSync('pnpm-workspace.yaml', 'utf8')) as {
  patchedDependencies: Record<string, string>;
  virtualStoreDirMaxLength: number;
};
const lockfile = parseAllDocuments(readFileSync('pnpm-lock.yaml', 'utf8')).at(-1)?.toJS() as {
  patchedDependencies: Record<string, string>;
  snapshots: Record<string, unknown>;
};
const patches = Object.entries(workspace.patchedDependencies).map(([spec, path]) => ({
  spec,
  path,
}));

test.each(patches)('$path cannot apply twice to its installed package', ({ spec, path }) => {
  const name = spec.slice(0, spec.lastIndexOf('@'));
  const prefix = `${spec}(patch_hash=${lockfile.patchedDependencies[spec]})`;
  const roots = Object.keys(lockfile.snapshots)
    .filter((snapshot) => snapshot.startsWith(prefix))
    .map((snapshot) =>
      join(
        'node_modules/.pnpm',
        virtualStoreEntry(snapshot, workspace.virtualStoreDirMaxLength),
        'node_modules',
        name,
      ),
    )
    .filter((root) => existsSync(join(root, 'package.json')));
  expect(roots.length).toBeGreaterThan(0);

  const reapplicable = [...patchedFiles(readFileSync(path, 'utf8'))]
    .filter(([file, hunks]) => {
      if (!hunks.some((hunk) => hunk.adds)) return false;
      return roots.some((root) => {
        const target = join(root, file);
        if (!existsSync(target)) return false;
        const source = readFileSync(target, 'utf8').split('\n');
        return hunks.every((hunk) => contains(source, hunk.original));
      });
    })
    .map(([file]) => file);

  expect(reapplicable).toEqual([]);
});
