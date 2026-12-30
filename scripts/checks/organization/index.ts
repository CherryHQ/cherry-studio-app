import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative, sep } from 'node:path';

import {
  EXPLICIT_CONTRACT_SOURCE_PATHS,
  EXPLICIT_NON_IMPORT_TEST_PATHS,
} from '../../changedChecks.ts';
import {
  cherryUiKeyboardLayoutPrimitives,
  cherryUiLayoutClipPrimitives,
} from '../../oxlint/motionExemptions.ts';
import { checkModuleEntries, checkValueCycles } from './modules.ts';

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
)('../../../jest.config.js');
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

const sourceRoots = ['src', 'packages/ui/src', 'packages/ai-runtime/src'];
const filesByPath = new Set(
  sourceRoots.flatMap((root) =>
    readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name))
      .map((entry) => join(entry.parentPath, entry.name).split(sep).join('/'))
      .filter(
        (file) =>
          !/\/(?:__tests__|__fixtures__|__mocks__|fixtures|stories)\/|\.(?:test|spec|d|generated|stories)\.tsx?$/.test(
            file,
          ),
      ),
  ),
);

checkValueCycles(filesByPath, (file) => readFileSync(file, 'utf8'));
console.log('Checked static value dependencies across ' + filesByPath.size + ' TypeScript files.');

const collections = [
  'src/frontend/features',
  'src/frontend/components',
  'src/frontend/appShell',
  'src/backend/services',
  'src/backend/data/services',
  'src/shared/contracts',
  'src/backend/data/api/handlers',
  'src/shared/data/api/schemas',
];

for (const root of collections) {
  const owners = checkModuleEntries(root, filesByPath);
  if (process.argv.includes('--list'))
    console.log(root + ' (' + owners.length + ')\n  ' + owners.join(', '));
}

const missingContractSources = EXPLICIT_CONTRACT_SOURCE_PATHS.filter((file) => !existsSync(file));
assert.deepEqual(
  missingContractSources,
  [],
  'Missing source files referenced in scripts/changedChecks.ts',
);

const missingContractTests = EXPLICIT_NON_IMPORT_TEST_PATHS.filter((file) => !existsSync(file));
assert.deepEqual(
  missingContractTests,
  [],
  'Missing test files referenced in scripts/changedChecks.ts',
);

const missingMotionExemptions = [
  ...new Set([...cherryUiLayoutClipPrimitives, ...cherryUiKeyboardLayoutPrimitives]),
].filter((file) => !existsSync(file));
assert.deepEqual(
  missingMotionExemptions,
  [],
  'Missing files referenced in scripts/oxlint/cherryUiConfig.mts motion exemptions',
);
