import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import { BUILT_IN_SKILL_NAMES, BUILT_IN_SKILLS } from '../packages/mobile-skills/src/catalog.ts';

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
  assert(resolved !== undefined, `Unknown constant token "${token}" in builtInTool.ts`);
  return resolved;
}

function checkBuiltInTools(): void {
  const namesSource = readText('src/shared/data/types/builtInToolNames.ts');
  const constants = parseStringConstants(namesSource);
  const toolSource = readText('src/shared/data/types/builtInTool.ts');

  const idsBlockMatch = toolSource.match(
    /export const BUILT_IN_TOOL_CAPABILITY_IDS\s*=\s*\[([\s\S]*?)\]\s*as const;/,
  );
  assert(idsBlockMatch, 'Could not locate BUILT_IN_TOOL_CAPABILITY_IDS array');
  const capabilityIds = idsBlockMatch[1]
    .split(',')
    .map((raw) => raw.replace(/\/\/.*$/gm, '').trim())
    .filter(Boolean)
    .map((token) => resolveToken(token, constants));
  assertUnique(capabilityIds, 'BUILT_IN_TOOL_CAPABILITY_IDS');

  const descriptorsStart = toolSource.indexOf('export const BUILT_IN_TOOL_DESCRIPTORS');
  assert(descriptorsStart >= 0, 'Could not locate BUILT_IN_TOOL_DESCRIPTORS');
  const descriptorsEnd = toolSource.indexOf('const NON_DELEGATABLE_TOOL_IDS', descriptorsStart);
  assert(descriptorsEnd > descriptorsStart, 'Could not locate end of BUILT_IN_TOOL_DESCRIPTORS');
  const descriptorsBody = toolSource.slice(descriptorsStart, descriptorsEnd);

  const describedIds: string[] = [];
  const directRe = /\bdescribe\(\s*('[^']+'|[A-Z0-9_]+)\s*,/g;
  for (const match of descriptorsBody.matchAll(directRe)) {
    describedIds.push(resolveToken(match[1], constants));
  }
  const spreadMapRe = /\.\.\.\(\[([\s\S]*?)\]\s*as const\)\.map\(\(\w+\)\s*=>\s*describe\(/g;
  for (const match of descriptorsBody.matchAll(spreadMapRe)) {
    const items = match[1]
      .split(',')
      .map((raw) => raw.replace(/\/\/.*$/gm, '').trim())
      .filter(Boolean)
      .map((token) => resolveToken(token, constants));
    describedIds.push(...items);
  }
  assertUnique(describedIds, 'BUILT_IN_TOOL_DESCRIPTORS');

  const idSet = new Set(capabilityIds);
  const describedSet = new Set(describedIds);
  const missingDescriptors = capabilityIds.filter((id) => !describedSet.has(id));
  const extraDescriptors = describedIds.filter((id) => !idSet.has(id));
  assert.deepEqual(
    missingDescriptors,
    [],
    `BUILT_IN_TOOL_DESCRIPTORS is missing entries for: ${missingDescriptors.join(', ')}`,
  );
  assert.deepEqual(
    extraDescriptors,
    [],
    `BUILT_IN_TOOL_DESCRIPTORS contains undeclared capability IDs: ${extraDescriptors.join(', ')}`,
  );
}

function extractNavigatorScreens(repoPath: string, tagName: string): string[] {
  const source = readText(repoPath);
  const re = new RegExp(
    `<${tagName}\\.Screen\\s+name=\\{NAV_ROUTE_MANIFEST\\.([a-zA-Z0-9_]+)\\.stackRoute\\}`,
    'g',
  );
  const screens = [...source.matchAll(re)].map((match) => match[1]);
  assert(screens.length > 0, `No <${tagName}.Screen> entries found in ${repoPath}`);
  assertUnique(screens, repoPath);
  return screens;
}

function checkNavigationScreens(): void {
  const defaultScreens = extractNavigatorScreens(
    'src/frontend/appShell/navigationShell/MainTabsNavigator/MainTabsNavigator.tsx',
    'Tabs',
  );
  const iosScreens = extractNavigatorScreens(
    'src/frontend/appShell/navigationShell/MainTabsNavigator/MainTabsNavigator.ios.tsx',
    'IosMainTabs',
  );
  assert.deepEqual(
    iosScreens,
    defaultScreens,
    'MainTabsNavigator.ios.tsx screens and order must match MainTabsNavigator.tsx',
  );
}

function checkFeatureAvatarPrefixes(): void {
  const featuresRoot = join(ROOT, 'src/frontend/features');
  const rawPrefixRe = /['"`]agent-avatar-(?:file|motion):/;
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
  const source = readText('src/backend/data/storage/storageResources.ts');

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
    ...parseStringConstants(readText('src/shared/contracts/diagnostics.ts')),
    ...parseStringConstants(readText('packages/avatar-motion/src/schema/container.ts')),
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

  const avatarMotionMatch = cacheBody.match(/avatarMotionCache:\s*\{([\s\S]*?)\n  \},/);
  assert(avatarMotionMatch, 'avatarMotionCache must be registered in CACHE_STORAGE_RESOURCES');
  const avatarMotionBlock = avatarMotionMatch[1];
  assert(
    /resetOnProfileChange:\s*true/.test(avatarMotionBlock) &&
      /resetOnStorageRestore:\s*true/.test(avatarMotionBlock) &&
      /clear:\s*\{\s*kind:\s*'protected'\s*\}/.test(avatarMotionBlock),
    'avatarMotionCache must be protected and reset on profile change and storage restore',
  );
}

checkBuiltInSkills();
checkBuiltInTools();
checkNavigationScreens();
checkFeatureAvatarPrefixes();
checkStorageResources();
console.log('Registry integrity checks passed.');
