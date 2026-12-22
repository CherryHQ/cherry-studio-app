import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative, sep } from 'node:path';

const jestAliasExemptions = new Set([
  // This internal design-token script is only imported for its types.
  '@cherrystudio/design-tokens/contract',
  // Jest uses workspace package exports, including the UI's explicit subpath overrides.
  '@cherrystudio/app-icons',
  '@cherrystudio/app-icons/*',
  '@cherrystudio/ui',
  '@cherrystudio/ui/*',
]);

// Remove entries as modules leave universal so retired paths cannot be reintroduced.
const frozenUniversalFiles = new Set([
  'ai/paintingGenerateError.ts',
  'ai/reasoning.ts',
  'data/types/aiUsageRecord.ts',
  'data/types/model.ts',
  'data/types/provider.ts',
  'types/aiSdk.ts',
  'utils/model.ts',
  'utils/url.ts',
]);

const universal = 'packages/universal/src';
const files = readdirSync(universal, { recursive: true, withFileTypes: true })
  .filter(
    (entry) =>
      entry.isFile() &&
      /\.tsx?$/.test(entry.name) &&
      !/\.test\.tsx?$/.test(entry.name) &&
      !entry.parentPath.split(sep).includes('__tests__'),
  )
  .map((entry) => relative(universal, join(entry.parentPath, entry.name)).split(sep).join('/'));
assert.deepEqual(
  new Set(files),
  frozenUniversalFiles,
  'Unexpected or retired modules in packages/universal',
);

const { compilerOptions }: { compilerOptions: { paths: Record<string, string[]> } } = JSON.parse(
  readFileSync('tsconfig.json', 'utf8'),
);
const { moduleNameMapper }: { moduleNameMapper: Record<string, string | string[]> } = createRequire(
  import.meta.url,
)('../jest.config.js');
const mappings = Object.entries(moduleNameMapper);
for (const [alias, targets] of Object.entries(compilerOptions.paths)) {
  if (jestAliasExemptions.has(alias)) continue;
  const subpaths = alias.includes('*') ? ['alias-probe', 'another/nested-probe'] : [''];
  for (const subpath of subpaths) {
    const probe = alias.replace('*', subpath);
    // The first matching mapper wins, including a broad alias that shadows a specific one.
    const mapper = mappings.find(([pattern]) => new RegExp(pattern).test(probe));
    assert(mapper, `No Jest mapper matches ${probe}`);
    const [pattern, replacement] = mapper;
    const paths = Array.isArray(replacement) ? replacement : [replacement];
    assert.deepEqual(
      paths.map((target) => probe.replace(new RegExp(pattern), target)),
      targets.map((target) => `<rootDir>/${target.replace(/^\.\//, '').replace('*', subpath)}`),
      `Jest and TypeScript disagree on ${alias} (matched ${pattern})`,
    );
  }
}
console.log('Universal inventory and Jest aliases are current.');
