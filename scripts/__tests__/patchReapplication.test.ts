import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';

// EAS reinstalls after prebuild, and a non-trivial pnpm install re-applies patches in place. A
// patched file whose every hunk still matches the patched source then receives the change twice
// (duplicate imports, Kotlin "Conflicting overloads"). Each patched file needs at least one hunk
// whose original lines disappear once applied.
type Hunk = { original: string[]; changes: boolean };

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
          changes: lines.some((line) => line.startsWith('+') || line.startsWith('-')),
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

const workspace = readFileSync('pnpm-workspace.yaml', 'utf8');
const patches = [...workspace.matchAll(/^ {2}['"]?(.+?)['"]?: (patches\/\S+\.patch)$/gm)].map(
  ([, spec, path]) => ({ spec, path }),
);
const virtualStore = 'node_modules/.pnpm';
const installations = readdirSync(virtualStore, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => join(virtualStore, entry.name, 'node_modules'));

function installedRoots(name: string, version: string): string[] {
  // The virtual store may hash both the patch suffix and the peer variant.
  const roots = new Set<string>();
  for (const installation of installations) {
    const root = join(installation, name);
    const manifest = join(root, 'package.json');
    if (!existsSync(manifest)) continue;
    const installed = JSON.parse(readFileSync(manifest, 'utf8'));
    if (installed.name === name && installed.version === version) roots.add(realpathSync(root));
  }
  return [...roots];
}

test.each(patches)('$path cannot apply twice to its installed package', ({ spec, path }) => {
  const at = spec.lastIndexOf('@');
  const roots = installedRoots(spec.slice(0, at), spec.slice(at + 1));
  expect(roots.length).toBeGreaterThan(0);

  const files = patchedFiles(readFileSync(path, 'utf8'));
  const reapplicable = [];
  for (const root of roots) {
    for (const [file, hunks] of files) {
      const target = join(root, file);
      if (!existsSync(target) || !hunks.some((hunk) => hunk.changes)) continue;
      const source = readFileSync(target, 'utf8').split('\n');
      if (hunks.every((hunk) => contains(source, hunk.original))) reapplicable.push(target);
    }
  }

  expect(reapplicable).toEqual([]);
});

test('every ByteDance image patch hunk replaces its original block in both SDK entry points', () => {
  const name = '@ai-sdk/bytedance';
  const patch = patches.find(({ spec }) => spec.startsWith(`${name}@`));
  if (!patch) throw new Error('Missing ByteDance image patch');
  const files = patchedFiles(readFileSync(patch.path, 'utf8'));
  const roots = installedRoots(name, patch.spec.slice(name.length + 1));
  expect(roots.length).toBeGreaterThan(0);
  for (const file of ['dist/index.js', 'dist/index.mjs']) {
    const hunks = files.get(file) ?? [];
    expect(hunks.length).toBeGreaterThan(0);
    for (const root of roots) {
      const source = readFileSync(join(root, file), 'utf8').split('\n');
      for (const hunk of hunks) expect(contains(source, hunk.original)).toBe(false);
    }
  }
});
