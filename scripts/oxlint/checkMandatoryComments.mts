import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { parseSync } from 'oxc-parser';

const DEFAULT_REPO_ROOT = path.resolve(import.meta.dirname, '../..');
const LINE_BREAK_RE = /\r\n|[\r\n\u2028\u2029]/;
const SOURCE_EXT_RE = /\.(?:js|jsx|ts|tsx|mjs|cjs|mts|cts)$/;
const QUICK_PREFILTER_RE = /\b(?:TODO|FIXME)\b|(?:eslint|oxlint)-disable/;
const UNTRACKED_TODO_RE = /\b(TODO|FIXME)\b(?!\(#\d+\))/;
const DISABLE_HEADER_RE = /^(?:eslint|oxlint)-disable(?:-next-line|-line)?(?:\s|$)/;

const IGNORED_DIRS = new Set([
  '.agents',
  '.context',
  '.expo',
  '.git',
  '.vscode',
  'android',
  'assets',
  'dist',
  'ios',
  'node_modules',
  'patches',
  'web-build',
]);

const IGNORED_PREFIXES = [
  'packages/design-tokens/src/styles/',
  'packages/ui/src/icons-webp/general/',
  'packages/ui/src/icons-webp/models/',
  'packages/ui/src/icons-webp/providers/',
] as const;

const IGNORED_EXACT = new Set([
  '.rnstorybook/storybook.requires.ts',
  'packages/ui/src/icons/desktop-routing.ts',
  'src/types/uniwind-types.d.ts',
]);

const GLOBALLY_MANDATORY_RULES = new Set([
  'cherry/require-todo-issue-ref',
  'cherry/no-disable-mandatory-rules',
  'unicorn/no-abusive-eslint-disable',
]);

const CHERRY_UI_MANDATORY_RULES = new Set([
  'no-restricted-imports',
  'eslint/no-restricted-imports',
  '@typescript-eslint/no-restricted-imports',
]);

const CHERRY_UI_MANDATORY_PREFIXES = [
  'cherry-ui/',
  'cherry-motion/',
  'cherry-reanimated/',
  'cherry-haptics/',
] as const;

function toPosix(filePath: string): string {
  return filePath.split(path.sep).join('/');
}

function lineOf(source: string, offset: number): number {
  return source.slice(0, offset).split(LINE_BREAK_RE).length;
}

function isIgnoredRepoPath(relPath: string): boolean {
  if (IGNORED_EXACT.has(relPath)) return true;
  const firstSegment = relPath.split('/')[0];
  if (IGNORED_DIRS.has(firstSegment)) return true;
  return IGNORED_PREFIXES.some((prefix) => relPath.startsWith(prefix));
}

function isTestOrStoryPath(relPath: string): boolean {
  return (
    /(?:^|\/)__tests__\//.test(relPath) ||
    /\.test\.[^/]+$/.test(relPath) ||
    relPath.startsWith('packages/ui/stories/')
  );
}

function isCherryUiEnforcedPath(relPath: string): boolean {
  return (
    (relPath.startsWith('src/') || relPath.startsWith('packages/ui/src/')) &&
    !isTestOrStoryPath(relPath)
  );
}

function parseDisabledRules(commentValue: string): string[] | undefined {
  const trimmed = commentValue.trim();
  const header = trimmed.match(DISABLE_HEADER_RE);
  if (!header) return undefined;
  const withoutDescription = trimmed
    .slice(header[0].length)
    .replace(/(?:^|\s)--[\s\S]*$/, '')
    .trim();
  if (!withoutDescription) return [];
  return withoutDescription
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

/**
 * Scans comments directly via oxc-parser, outside Oxlint's inline disable engine,
 * preserving the non-suppressible guarantees previously provided by `eslint --no-inline-config`.
 */
export function checkMandatoryCommentsInSource(relPath: string, source: string): string[] {
  const normalized = toPosix(relPath).replace(/^\.\//, '');
  if (isIgnoredRepoPath(normalized)) return [];
  if (!QUICK_PREFILTER_RE.test(source)) return [];

  const parsed = parseSync(normalized, source);
  if (parsed.errors.length > 0) {
    const details = parsed.errors.map((error) => error.message).join('; ');
    return [`${normalized}: failed to parse: ${details}`];
  }

  const enforceUiDirectives = isCherryUiEnforcedPath(normalized);
  const violations: string[] = [];

  for (const comment of parsed.comments) {
    const line = lineOf(source, comment.start);
    const todoMatch = comment.value.match(UNTRACKED_TODO_RE);
    if (todoMatch) {
      violations.push(
        `${normalized}:${line}: ${todoMatch[1]} comments must reference a tracked GitHub issue, e.g. \`${todoMatch[1]}(#123): ...\`.`,
      );
    }

    const disabledRules = parseDisabledRules(comment.value);
    if (!disabledRules) continue;
    if (disabledRules.length === 0) {
      violations.push(
        `${normalized}:${line}: Blanket disable directives are forbidden; specify the exact rule to suppress.`,
      );
      continue;
    }

    for (const rule of disabledRules) {
      if (
        GLOBALLY_MANDATORY_RULES.has(rule) ||
        (enforceUiDirectives &&
          (CHERRY_UI_MANDATORY_RULES.has(rule) ||
            CHERRY_UI_MANDATORY_PREFIXES.some((prefix) => rule.startsWith(prefix))))
      ) {
        violations.push(
          `${normalized}:${line}: Rule "${rule}" cannot be suppressed via inline disable directives.`,
        );
      }
    }
  }

  return violations;
}

function collectRepoSourceFiles(rootDir: string): string[] {
  const files: string[] = [];
  const walk = (dir: string, relDir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!relDir && IGNORED_DIRS.has(entry.name)) continue;
        if (IGNORED_PREFIXES.some((prefix) => `${rel}/`.startsWith(prefix))) continue;
        walk(path.join(dir, entry.name), rel);
      } else if (entry.isFile() && SOURCE_EXT_RE.test(entry.name) && !isIgnoredRepoPath(rel)) {
        files.push(rel);
      }
    }
  };
  walk(rootDir, '');
  return files.sort();
}

export function runMandatoryCommentCheck(
  targets: readonly string[] = [],
  rootDir = DEFAULT_REPO_ROOT,
): string[] {
  const relFiles =
    targets.length > 0
      ? targets
          .map((target) => {
            const abs = path.isAbsolute(target) ? target : path.resolve(rootDir, target);
            return toPosix(path.relative(rootDir, abs));
          })
          .filter(
            (rel) =>
              !rel.startsWith('../') &&
              SOURCE_EXT_RE.test(rel) &&
              !isIgnoredRepoPath(rel) &&
              fs.existsSync(path.join(rootDir, rel)),
          )
      : collectRepoSourceFiles(rootDir);

  const violations: string[] = [];
  for (const rel of relFiles) {
    const source = fs.readFileSync(path.join(rootDir, rel), 'utf8');
    violations.push(...checkMandatoryCommentsInSource(rel, source));
  }
  return violations;
}

function isMain(): boolean {
  const entry = process.argv[1];
  return Boolean(entry && pathToFileURL(path.resolve(entry)).href === import.meta.url);
}

if (isMain()) {
  const targets = process.argv.slice(2);
  const rootDir = targets.length > 0 ? process.cwd() : DEFAULT_REPO_ROOT;
  const violations = runMandatoryCommentCheck(targets, rootDir);
  if (violations.length > 0) {
    process.stderr.write(`${violations.join('\n')}\n`);
    process.exitCode = 1;
  }
}
