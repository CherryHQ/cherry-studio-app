import assert from 'node:assert/strict';
import { posix } from 'node:path';

import { parseSync } from 'oxc-parser';

function valueImports(file: string, source: string): string[] {
  const { module, errors } = parseSync(file, source);
  assert(!errors.length, 'Cannot inspect ' + file + ': ' + errors[0]?.message);
  const imports = module.staticImports
    .filter(({ entries }) => !entries.length || entries.some((entry) => !entry.isType))
    .map(({ moduleRequest }) => moduleRequest.value);
  for (const { entries } of module.staticExports) {
    for (const { moduleRequest, isType } of entries) {
      if (!isType && moduleRequest) imports.push(moduleRequest.value);
    }
  }
  return imports;
}

// Inspect the default TS graph. Platform selection follows separate Metro rules. Type imports,
// deferred imports and require() calls do not establish static initialization order.
export function checkValueCycles(files: ReadonlySet<string>, read: (file: string) => string) {
  const checked = new Set<string>();
  const active = new Set<string>();

  function visit(file: string) {
    if (checked.has(file)) return;
    if (active.has(file)) {
      const chain = [...active];
      throw new Error(
        'Static value import cycle: ' + [...chain.slice(chain.indexOf(file)), file].join(' -> '),
      );
    }
    active.add(file);
    for (const specifier of valueImports(file, read(file))) {
      if (
        !specifier.startsWith('.') &&
        !specifier.startsWith('@/') &&
        !specifier.startsWith('@ui/')
      )
        continue;
      const path = specifier.startsWith('@/')
        ? posix.join('src', specifier.slice(2))
        : specifier.startsWith('@ui/')
          ? posix.join('packages/ui/src', specifier.slice(4))
          : posix.join(posix.dirname(file), specifier);
      const stem = path.replace(/\.[jt]sx?$/, '');
      const target = [
        path,
        stem + '.ts',
        stem + '.tsx',
        stem + '/index.ts',
        stem + '/index.tsx',
      ].find((candidate) => files.has(candidate));
      if (target) visit(target);
    }
    active.delete(file);
    checked.add(file);
  }

  for (const file of files) visit(file);
}

export function checkModuleEntries(root: string, files: ReadonlySet<string>) {
  const owners = new Set<string>();
  for (const file of files) {
    if (!file.startsWith(root + '/')) continue;
    const [owner, child] = file.slice(root.length + 1).split('/');
    if (!child) {
      assert(
        ![
          'src/backend/services',
          'src/frontend/components',
          'src/frontend/features',
          'src/frontend/appShell',
        ].includes(root),
        file + ' needs its own module directory',
      );
      continue;
    }
    const path = root + '/' + owner;
    if (path === 'src/backend/data/services/utils' || owners.has(owner)) continue;
    const component = root === 'src/frontend/components';
    assert(
      (component ? /^[A-Z][A-Za-z0-9]*$/ : /^[a-z][A-Za-z0-9]*$/).test(owner),
      'Unexpected owner name: ' + path,
    );
    const entry = root === 'src/frontend/features' ? 'index.tsx' : 'index.ts';
    const acceptsView = component || root === 'src/frontend/appShell';
    assert(
      files.has(path + '/' + entry) || (acceptsView && files.has(path + '/index.tsx')),
      'Missing module entry: ' + path + '/' + entry,
    );
    owners.add(owner);
  }
  return [...owners].sort();
}
