import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import { parseSync, Visitor } from 'oxc-parser';

import {
  BUILT_IN_SKILL_NAMES,
  BUILT_IN_SKILLS,
} from '../../../packages/mobile-skills/src/catalog.ts';
import {
  MAIN_TAB_ROUTES,
  NAV_ROUTE_MANIFEST,
  MORE_MODULE_IDS,
  WIDE_RAIL_DESTINATIONS,
} from '../../../src/frontend/appShell/navigationShell/manifest/index.ts';
import { BUILT_IN_TOOL_TITLE_KEYS } from '../../../src/shared/data/builtInTools/titles.ts';
import { validateDiagnosticLoggingFiles } from './diagnosticLogging.ts';

const ROOT = process.cwd();

function readText(repoPath: string): string {
  return readFileSync(join(ROOT, repoPath), 'utf8');
}

function assertUnique(values: readonly string[], label: string): void {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) duplicates.add(value);
    seen.add(value);
  }
  assert.equal(
    duplicates.size,
    0,
    `Duplicate entries in ${label}: ${[...duplicates].sort().join(', ')}`,
  );
}

function listFilesRecursively(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = join(dir, entry.name);
    return entry.isDirectory() ? listFilesRecursively(fullPath) : [fullPath];
  });
}

function moduleNames(root: string): string[] {
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('__'))
    .map((entry) => entry.name)
    .sort();
}

function checkDataApiGroups(): void {
  const schemas = 'src/shared/data/api/schemas';
  const handlers = 'src/backend/data/api/handlers';
  const groups = moduleNames(schemas);
  assert.deepEqual(
    moduleNames(handlers),
    groups,
    'Data API schemas and handlers must have matching module names',
  );
  const schemaEntry = schemas + '/index.ts';
  const registry = 'src/backend/data/api/registry/index.ts';
  const declared = parseSync(schemaEntry, readText(schemaEntry))
    .module.staticImports.map(({ moduleRequest }) => moduleRequest.value)
    .filter((path) => path.startsWith('./'))
    .map((path) => path.slice(2));
  const loaded: string[] = [];
  const prefix = '../handlers/';
  new Visitor({
    CallExpression({ callee, arguments: [path] }) {
      if (
        callee.type === 'Identifier' &&
        callee.name === 'require' &&
        path?.type === 'Literal' &&
        typeof path.value === 'string' &&
        path.value.startsWith(prefix)
      ) {
        loaded.push(path.value.slice(prefix.length));
      }
    },
  }).visit(parseSync(registry, readText(registry)).program);
  assert.deepEqual(declared.sort(), groups, 'Include each Data API group in the schema entry');
  assert.deepEqual(
    loaded.sort(),
    groups,
    'Load each Data API handler group exactly once in the registry',
  );
}

function checkWorkflowContracts(): void {
  const source = readText('src/shared/contracts/index.ts');
  const body = source.match(/export interface Backend\s*\{([^}]*)\}/)?.[1];
  assert(body, 'Missing Backend aggregate');
  const keys = Array.from(body.matchAll(/readonly\s+(\w+)\s*:/g), (match) => match[1]);
  assert(keys.length > 0, 'Missing Backend workflow keys');
  assertUnique(keys, 'Backend');
  assert.deepEqual(
    moduleNames('src/shared/contracts'),
    keys.sort(),
    'Backend keys must match contract directories',
  );
  const docs = readText('src/shared/contracts/README.md').split('## Current Modules')[1];
  const documented = Array.from(docs.matchAll(/^\| \x60(\w+)\x60 \|/gm), (match) => match[1]);
  assert.deepEqual(documented.sort(), keys.sort(), 'Document each Backend workflow exactly once');
  for (const key of keys) {
    assert(source.includes("from './" + key + "'"), 'Import the contract from ./' + key);
    readText('src/shared/contracts/' + key + '/index.ts');
  }
}

function checkBuiltInSkills(): void {
  assertUnique(BUILT_IN_SKILL_NAMES, 'BUILT_IN_SKILL_NAMES');
  assert.deepEqual(
    Object.keys(BUILT_IN_SKILLS).sort(),
    [...BUILT_IN_SKILL_NAMES].sort(),
    'BUILT_IN_SKILLS keys must match BUILT_IN_SKILL_NAMES 1:1',
  );

  const enCatalog = JSON.parse(readText('src/frontend/i18n/locales/en-us.json')) as Record<
    string,
    string
  >;
  for (const name of BUILT_IN_SKILL_NAMES) {
    const key = BUILT_IN_SKILLS[name].descriptionKey;
    assert(
      Object.hasOwn(enCatalog, key),
      `BUILT_IN_SKILLS["${name}"].descriptionKey "${key}" is missing from en-us.json`,
    );
  }

  const skillsRoot = join(ROOT, 'packages/mobile-skills/skills');
  const directories = readdirSync(skillsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  assert.deepEqual(
    directories,
    [...BUILT_IN_SKILL_NAMES].sort(),
    'packages/mobile-skills/skills/ directories must match BUILT_IN_SKILL_NAMES 1:1',
  );

  const filesSource = readText('packages/mobile-skills/src/files.ts');
  for (const skillName of BUILT_IN_SKILL_NAMES) {
    const skillDir = join(skillsRoot, skillName);
    const files = listFilesRecursively(skillDir)
      .map((fullPath) => relative(skillDir, fullPath).split(sep).join('/'))
      .sort();
    assert(files.includes('SKILL.md'), `Built-in skill "${skillName}" is missing SKILL.md`);
    for (const relPath of files) {
      const expectedRequire = `require('../skills/${skillName}/${relPath}')`;
      assert(
        filesSource.includes(expectedRequire),
        `packages/mobile-skills/src/files.ts is missing static ${expectedRequire}`,
      );
    }
  }
}

function parseStringConstants(source: string): Map<string, string> {
  const constants = new Map<string, string>();
  const re = /export const ([A-Z0-9_]+)\s*=\s*'([^']+)'/g;
  for (const match of source.matchAll(re)) {
    constants.set(match[1], match[2]);
  }
  return constants;
}

function resolveToken(token: string, constants: ReadonlyMap<string, string>): string {
  if (token.startsWith("'") && token.endsWith("'")) {
    return token.slice(1, -1);
  }
  const resolved = constants.get(token);
  assert(
    resolved !== undefined,
    `Unknown constant token "${token}" in builtInTools/catalog/index.ts`,
  );
  return resolved;
}

function parseRecordKeys(body: string, constants?: ReadonlyMap<string, string>): string[] {
  const keys: string[] = [];
  const re = /^\s{2}(?:\[([A-Z0-9_]+)\]|([a-z][a-z0-9_]*)):/gm;
  for (const match of body.matchAll(re)) {
    if (match[1]) {
      assert(constants, `Computed key [${match[1]}] requires constants map`);
      keys.push(resolveToken(match[1], constants));
    } else {
      keys.push(match[2]);
    }
  }
  return keys;
}

function checkBuiltInTools(): void {
  const namesSource = readText('src/shared/data/builtInTools/names.ts');
  const constants = parseStringConstants(namesSource);
  const toolSource = readText('src/shared/data/builtInTools/catalog/index.ts');

  const catalogStart = toolSource.indexOf('export const BUILT_IN_TOOL_CATALOG = {');
  assert(catalogStart >= 0, 'Could not locate BUILT_IN_TOOL_CATALOG');
  const catalogEnd = toolSource.indexOf('} as const satisfies Record<', catalogStart);
  assert(catalogEnd > catalogStart, 'Could not locate end of BUILT_IN_TOOL_CATALOG');
  const catalogBody = toolSource.slice(catalogStart, catalogEnd);

  const capabilityIds = parseRecordKeys(catalogBody, constants);
  assert(capabilityIds.length > 0, 'No capabilities found in BUILT_IN_TOOL_CATALOG');
  assertUnique(capabilityIds, 'BUILT_IN_TOOL_CATALOG');

  const titlesSource = readText('src/shared/data/builtInTools/titles.ts');
  const titlesStart = titlesSource.indexOf('export const BUILT_IN_TOOL_TITLE_KEYS = {');
  const titlesEnd = titlesSource.indexOf('} as const satisfies Record<', titlesStart);
  assert(titlesStart >= 0 && titlesEnd > titlesStart, 'Could not locate BUILT_IN_TOOL_TITLE_KEYS');
  const titlesBody = titlesSource.slice(titlesStart, titlesEnd);
  const titleKeys = new Set(parseRecordKeys(titlesBody));
  const missingTitles = capabilityIds.filter((id) => !titleKeys.has(id));
  assert.deepEqual(
    missingTitles,
    [],
    `BUILT_IN_TOOL_TITLE_KEYS is missing entries for: ${missingTitles.join(', ')}`,
  );

  const enCatalog = JSON.parse(readText('src/frontend/i18n/locales/en-us.json')) as Record<
    string,
    string
  >;
  const invalidTitleTranslations: string[] = [];
  for (const [toolName, translationKey] of Object.entries(BUILT_IN_TOOL_TITLE_KEYS)) {
    if (
      typeof translationKey !== 'string' ||
      translationKey.length === 0 ||
      !Object.hasOwn(enCatalog, translationKey) ||
      enCatalog[translationKey].length === 0
    ) {
      invalidTitleTranslations.push(`${toolName}: "${translationKey}"`);
    }
  }
  assert.deepEqual(
    invalidTitleTranslations,
    [],
    `BUILT_IN_TOOL_TITLE_KEYS has empty or missing en-us.json entries: ${invalidTitleTranslations.join(', ')}`,
  );

  const definitionsSource = readText(
    'src/frontend/components/Message/parts/tools/builtInTool/definitions.ts',
  );
  const iconsStart = definitionsSource.indexOf('export const builtInToolIconNames = {');
  const iconsEnd = definitionsSource.indexOf('} as const satisfies Record<', iconsStart);
  assert(iconsStart >= 0 && iconsEnd > iconsStart, 'Could not locate builtInToolIconNames');
  const iconKeys = new Set(parseRecordKeys(definitionsSource.slice(iconsStart, iconsEnd)));
  const missingIcons = capabilityIds.filter((id) => !iconKeys.has(id));
  assert.deepEqual(
    missingIcons,
    [],
    `builtInToolIconNames is missing entries for: ${missingIcons.join(', ')}`,
  );

  const registrySource = readText('src/backend/ai/agent/tools/registry/index.ts');
  const registeredIds: string[] = [];
  for (const match of registrySource.matchAll(/\bcapabilities:\s*\[([\s\S]*?)\]/g)) {
    const tokens = match[1]
      .split(',')
      .map((raw) => raw.replace(/\/\/.*$/gm, '').trim())
      .filter(Boolean);
    for (const token of tokens) {
      registeredIds.push(resolveToken(token, constants));
    }
  }
  assertUnique(registeredIds, 'BUILT_IN_TOOL_FAMILIES capabilities');
  const idSet = new Set(capabilityIds);
  const registeredSet = new Set(registeredIds);
  const missingRegistered = capabilityIds.filter((id) => !registeredSet.has(id));
  const extraRegistered = registeredIds.filter((id) => !idSet.has(id));
  assert.deepEqual(
    missingRegistered,
    [],
    `BUILT_IN_TOOL_FAMILIES is missing capabilities: ${missingRegistered.join(', ')}`,
  );
  assert.deepEqual(
    extraRegistered,
    [],
    `BUILT_IN_TOOL_FAMILIES contains undeclared capabilities: ${extraRegistered.join(', ')}`,
  );
}

function checkNavigationScreens(): void {
  const tabs = Object.entries(NAV_ROUTE_MANIFEST).filter(([id]) => id !== 'settings');
  const routes = tabs.map(([, spec]) => spec.stackRoute);
  assertUnique(routes, 'Main tab routes');
  assert.deepEqual(MAIN_TAB_ROUTES, routes, 'Main tabs must follow manifest order');
  const rail = tabs.map(([id]) => id).filter((id) => id !== 'more');
  assert.deepEqual(WIDE_RAIL_DESTINATIONS, rail);
  assert.deepEqual(
    MORE_MODULE_IDS,
    rail.filter((id) => id !== 'chat' && id !== 'agents'),
  );

  // Both platform navigators must register the complete ordered list directly.
  const directory = 'src/frontend/appShell/navigationShell/MainTabsNavigator';
  for (const [file, tag] of [
    ['MainTabsNavigator.tsx', 'Tabs'],
    ['MainTabsNavigator.ios.tsx', 'IosMainTabs'],
  ] as const) {
    const source = readText(`${directory}/${file}`);
    const children = source.match(new RegExp(`<${tag}\\s[^>]*>([\\s\\S]*?)</${tag}>`))?.[1];
    assert(children, `Missing ${tag} in ${file}`);
    const expected = `{MAIN_TAB_ROUTES.map((name) => (<${tag}.Screen key={name} name={name} />))}`;
    assert.equal(
      children.replace(/\s/g, ''),
      expected.replace(/\s/g, ''),
      `${file} must render MAIN_TAB_ROUTES in order without additional screens`,
    );
  }
}

function checkFeatureAvatarPrefixes(): void {
  const featuresRoot = join(ROOT, 'src/frontend/features');
  const rawPrefixRe = /['"`]agent-avatar-file:/;
  const offenders: string[] = [];
  for (const fullPath of listFilesRecursively(featuresRoot)) {
    const relPath = relative(ROOT, fullPath).split(sep).join('/');
    if (!/\.(ts|tsx)$/.test(relPath) || /\.(test|stories|d)\.(ts|tsx)$/.test(relPath)) continue;
    if (relPath.split('/').includes('__tests__')) continue;
    if (rawPrefixRe.test(readFileSync(fullPath, 'utf8'))) {
      offenders.push(relPath);
    }
  }
  assert.deepEqual(
    offenders,
    [],
    `Use isManagedAgentAvatar()/parseAgentAvatar() from @/shared/data/types/agentAvatar instead of raw avatar prefixes in: ${offenders.join(', ')}`,
  );
}

function checkStorageResources(): void {
  const source = readText('src/backend/data/storage/manifest/index.ts');

  const durableStart = source.indexOf('export const DURABLE_STORAGE_RESOURCES = {');
  const durableEnd = source.indexOf('export const CACHE_STORAGE_RESOURCES = {');
  assert(
    durableStart >= 0 && durableEnd > durableStart,
    'Could not locate DURABLE_STORAGE_RESOURCES',
  );
  const durableBody = source.slice(durableStart, durableEnd);

  const durablePaths: string[] = [];
  for (const match of durableBody.matchAll(
    /root:\s*'(storage|profile)',\s*segments:\s*\[([^\]]+)\]/g,
  )) {
    const segments = [...match[2].matchAll(/'([^']+)'/g)].map((part) => part[1]);
    durablePaths.push(`${match[1]}:${segments.join('/')}`);
  }
  assert(durablePaths.length > 0, 'No durable storage resources found');
  assertUnique(durablePaths, 'DURABLE_STORAGE_RESOURCES paths');

  const backupPrefixes = [...durableBody.matchAll(/prefix:\s*'([^']+)'/g)].map((match) => match[1]);
  assertUnique(backupPrefixes, 'DURABLE_STORAGE_RESOURCES backup prefixes');

  const cacheStart = durableEnd;
  const cacheEnd = source.indexOf('const durableEntries:', cacheStart);
  assert(cacheEnd > cacheStart, 'Could not locate end of CACHE_STORAGE_RESOURCES');
  const cacheBody = source.slice(cacheStart, cacheEnd);

  const cacheConstants = new Map<string, string>([
    ...parseStringConstants(readText('src/shared/contracts/diagnostics/index.ts')),
  ]);
  const cacheNames = [...cacheBody.matchAll(/name:\s*(?:'([^']+)'|([A-Z0-9_]+))/g)].map((match) => {
    if (match[1] !== undefined) return match[1];
    const resolved = cacheConstants.get(match[2]);
    assert(
      resolved !== undefined,
      `Unknown cache name constant "${match[2]}" in CACHE_STORAGE_RESOURCES`,
    );
    return resolved;
  });
  assert(cacheNames.length > 0, 'No cache storage resources found');
  assertUnique(cacheNames, 'CACHE_STORAGE_RESOURCES names');

  // Fixed directory names must have a policy. Generated root entries have a separate
  // pattern/lease contract and are not fixed directories.
  for (const file of listFilesRecursively('src')) {
    if (!/\.tsx?$/.test(file) || /[\\/]__(?:tests|mocks|fixtures)__[\\/]|\.test\.tsx?$/.test(file))
      continue;
    const code = readText(file);
    if (!code.includes('Directory') || !code.includes('Paths')) continue;
    new Visitor({
      NewExpression({ callee, arguments: [root, name] }) {
        if (
          callee.type === 'Identifier' &&
          callee.name === 'Directory' &&
          root?.type === 'MemberExpression' &&
          root.object.type === 'Identifier' &&
          root.object.name === 'Paths' &&
          root.property.type === 'Identifier' &&
          root.property.name === 'cache' &&
          name?.type === 'Literal' &&
          typeof name.value === 'string'
        ) {
          assert(
            cacheNames.includes(name.value),
            file + ' uses an unregistered cache directory: ' + name.value,
          );
        }
      },
    }).visit(parseSync(file, code).program);
  }
}

function parsePreferenceKeys(body: string): string[] {
  const keys: string[] = [];
  const re = /^\s{2}(?:'([^']+)'|\[([A-Z0-9_]+)\]):/gm;
  for (const match of body.matchAll(re)) {
    keys.push(match[1] ?? `[${match[2]}]`);
  }
  return keys;
}

function checkPreferenceLifecycle(): void {
  const source = readText('src/shared/data/preference/preferenceSchema.ts');

  const defaultsStart = source.indexOf('export const PreferenceDefaults = {');
  const defaultsEnd = source.indexOf('} satisfies PreferenceSchema;', defaultsStart);
  assert(defaultsStart >= 0 && defaultsEnd > defaultsStart, 'Could not locate PreferenceDefaults');
  const defaultKeys = parsePreferenceKeys(source.slice(defaultsStart, defaultsEnd));
  assert(defaultKeys.length > 0, 'No keys found in PreferenceDefaults');
  assertUnique(defaultKeys, 'PreferenceDefaults');

  const lifecycleStart = source.indexOf('export const PREFERENCE_LIFECYCLE = {');
  const lifecycleEnd = source.indexOf(
    '} as const satisfies Record<PreferenceKeyType, PreferenceLifecycle>;',
    lifecycleStart,
  );
  assert(
    lifecycleStart >= 0 && lifecycleEnd > lifecycleStart,
    'Could not locate PREFERENCE_LIFECYCLE',
  );
  const lifecycleKeys = parsePreferenceKeys(source.slice(lifecycleStart, lifecycleEnd));
  assertUnique(lifecycleKeys, 'PREFERENCE_LIFECYCLE');

  assert.deepEqual(
    [...lifecycleKeys].sort(),
    [...defaultKeys].sort(),
    'PREFERENCE_LIFECYCLE keys must match PreferenceDefaults keys 1:1',
  );
}

function checkDiagnosticLoggingAndReporting(): void {
  const files: { relPath: string; code: string }[] = [];
  for (const fullPath of listFilesRecursively(join(ROOT, 'src'))) {
    const relPath = relative(ROOT, fullPath).split(sep).join('/');
    if (!/\.(ts|tsx)$/.test(relPath) || /\.(test|stories|d)\.(ts|tsx)$/.test(relPath)) continue;
    if (relPath.split('/').some((part) => part.startsWith('__'))) continue;
    files.push({ relPath, code: readFileSync(fullPath, 'utf8') });
  }
  validateDiagnosticLoggingFiles(files);
}

checkWorkflowContracts();
checkDataApiGroups();
checkBuiltInSkills();
checkBuiltInTools();
checkNavigationScreens();
checkFeatureAvatarPrefixes();
checkStorageResources();
checkPreferenceLifecycle();
checkDiagnosticLoggingAndReporting();
console.log('Registry integrity checks passed.');
