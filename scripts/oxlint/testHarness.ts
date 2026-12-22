import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export interface LintDiagnostic {
  ruleId: string;
  message: string;
  help?: string;
  severity: 'error' | 'warning';
  line: number;
  column: number;
}

export interface SingleRuleOptions {
  pluginName: string;
  pluginPath: string;
  ruleName: string;
}

const repoRoot = path.resolve(__dirname, '../..');
const rootConfigUrl = pathToFileURL(path.join(repoRoot, 'oxlint.config.mts')).href;

function resolveOxlintEntry(): string {
  const pkgJsonPath = require.resolve('oxlint/package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8')) as {
    bin?: string | Record<string, string>;
  };
  const relativeBin = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.oxlint;
  if (!relativeBin) {
    throw new Error(`Could not locate oxlint bin entry in ${pkgJsonPath}`);
  }
  return path.resolve(path.dirname(pkgJsonPath), relativeBin);
}

const oxlintEntry = resolveOxlintEntry();

function toPosix(filePath: string): string {
  return filePath.split(path.sep).join('/');
}

function normalizeCasePath(filePath: string): string {
  if (path.isAbsolute(filePath)) {
    const relative = path.relative(repoRoot, filePath);
    if (!relative.startsWith('..') && !path.isAbsolute(relative)) {
      return toPosix(relative);
    }
  }
  return toPosix(filePath.replace(/^\//, ''));
}

function normalizeRuleId(code: string | undefined): string {
  if (!code) return '';
  const match = code.match(/^([^(]+)\(([^)]+)\)$/);
  if (!match) return code;
  const [, plugin, rule] = match;
  return plugin === 'eslint' ? rule : `${plugin}/${rule}`;
}

export function runOxlintBatch(
  files: Record<string, string>,
  options?: {
    singleRule?: SingleRuleOptions;
  },
): Map<string, LintDiagnostic[]> {
  const tmpDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cherry-oxlint-test-')));
  try {
    const configPath = path.join(tmpDir, 'oxlint.config.mts');
    if (options?.singleRule) {
      const { pluginName, pluginPath, ruleName } = options.singleRule;
      fs.writeFileSync(
        configPath,
        `export default {
  plugins: [],
  categories: {
    correctness: 'off',
    suspicious: 'off',
    pedantic: 'off',
    perf: 'off',
    style: 'off',
    restriction: 'off',
    nursery: 'off',
  },
  jsPlugins: [{ name: ${JSON.stringify(pluginName)}, specifier: ${JSON.stringify(pluginPath)} }],
  rules: { ${JSON.stringify(`${pluginName}/${ruleName}`)}: 'error' },
};
`,
      );
    } else {
      fs.writeFileSync(
        configPath,
        `import { createOxlintConfig } from ${JSON.stringify(rootConfigUrl)};
export default createOxlintConfig({
  projectRoot: ${JSON.stringify(tmpDir)},
  resolveRoot: ${JSON.stringify(repoRoot)},
});
`,
      );
    }

    const targets: string[] = [];
    for (const [relativePath, source] of Object.entries(files)) {
      const normalized = normalizeCasePath(relativePath);
      const fullPath = path.join(tmpDir, normalized);
      fs.mkdirSync(path.dirname(fullPath), { recursive: true });
      fs.writeFileSync(fullPath, source);
      targets.push(fullPath);
    }

    const result = spawnSync(
      process.execPath,
      [oxlintEntry, '-c', configPath, '--format=json', ...targets],
      {
        cwd: tmpDir,
        encoding: 'utf8',
      },
    );

    if (result.error) throw result.error;
    if (result.signal) {
      throw new Error(`oxlint terminated by signal ${result.signal}: ${result.stderr}`);
    }
    if (result.status !== 0 && result.status !== 1) {
      throw new Error(
        `oxlint failed with unexpected exit code ${result.status}: ${result.stderr || result.stdout}`,
      );
    }
    if (!result.stdout.trim()) {
      throw new Error(`oxlint produced empty output (exit ${result.status}): ${result.stderr}`);
    }

    const parsed = JSON.parse(result.stdout) as {
      diagnostics?: Array<{
        code?: string;
        message?: string;
        help?: string;
        severity?: 'error' | 'warning';
        filename?: string;
        labels?: Array<{ span?: { line?: number; column?: number } }>;
      }>;
      number_of_files?: number;
    };

    if (!Array.isArray(parsed.diagnostics)) {
      throw new Error(`oxlint JSON output missing diagnostics array: ${result.stdout}`);
    }
    if (parsed.number_of_files !== targets.length) {
      throw new Error(
        `oxlint linted ${parsed.number_of_files ?? 'unknown'} file(s), expected ${targets.length}. Files may have been skipped by ignorePatterns.`,
      );
    }

    const grouped = new Map<string, LintDiagnostic[]>();
    for (const key of Object.keys(files)) {
      grouped.set(normalizeCasePath(key), []);
    }

    for (const diagnostic of parsed.diagnostics) {
      const filename = diagnostic.filename
        ? toPosix(path.relative(tmpDir, path.resolve(tmpDir, diagnostic.filename)))
        : '';
      const rawMessage = diagnostic.message ?? '';
      const ruleId = normalizeRuleId(diagnostic.code);
      if (!ruleId) {
        throw new Error(
          `oxlint reported a fatal/parse diagnostic in ${filename || '<unknown>'}: ${rawMessage}`,
        );
      }
      const list = grouped.get(filename);
      if (!list) {
        throw new Error(
          `oxlint diagnostic referenced unexpected file "${filename || '<empty>'}" (${ruleId}: ${rawMessage})`,
        );
      }
      const help = diagnostic.help;
      const combinedMessage = help ? `${rawMessage} ${help}`.trim() : rawMessage;
      list.push({
        ruleId,
        message: combinedMessage,
        ...(help ? { help } : {}),
        severity: diagnostic.severity ?? 'error',
        line: diagnostic.labels?.[0]?.span?.line ?? 0,
        column: diagnostic.labels?.[0]?.span?.column ?? 0,
      });
    }

    return grouped;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export function lintFilesInWaves(
  cases: ReadonlyArray<{ id: string; filePath: string; source: string }>,
  options?: {
    singleRule?: SingleRuleOptions;
  },
): Map<string, LintDiagnostic[]> {
  const results = new Map<string, LintDiagnostic[]>();
  const waves: Array<Array<{ id: string; filePath: string; source: string }>> = [];
  const usedPerWave: Array<Set<string>> = [];

  for (const item of cases) {
    const normalized = normalizeCasePath(item.filePath);
    let placed = false;
    for (let index = 0; index < waves.length; index += 1) {
      if (!usedPerWave[index].has(normalized)) {
        waves[index].push({ ...item, filePath: normalized });
        usedPerWave[index].add(normalized);
        placed = true;
        break;
      }
    }
    if (!placed) {
      waves.push([{ ...item, filePath: normalized }]);
      usedPerWave.push(new Set([normalized]));
    }
  }

  for (const wave of waves) {
    const batch: Record<string, string> = {};
    for (const item of wave) {
      batch[item.filePath] = item.source;
    }
    const waveResults = runOxlintBatch(batch, options);
    for (const item of wave) {
      results.set(item.id, waveResults.get(item.filePath) ?? []);
    }
  }

  return results;
}

export function lintSingleFile(filePath: string, source: string): LintDiagnostic[] {
  const normalized = normalizeCasePath(filePath);
  return runOxlintBatch({ [normalized]: source }).get(normalized) ?? [];
}

export type RuleTestValidCase = string | { code: string; filename?: string };
export type RuleTestErrorExpectation = string | { messageId: string };
export interface RuleTestInvalidCase {
  code: string;
  filename?: string;
  errors: RuleTestErrorExpectation[];
}

interface RuleWithMeta {
  meta?: {
    messages?: Record<string, string>;
  };
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchMessageTemplate(actual: string, template: string): void {
  if (!template.includes('{{')) {
    expect(actual).toBe(template);
    return;
  }
  const parts = template.split(/\{\{[^}]+\}\}/g).map(escapeRegExp);
  const pattern = new RegExp(`^${parts.join('[\\s\\S]+')}$`);
  expect(actual).toMatch(pattern);
}

export function createOxlintRuleTester(pluginName: string, pluginPath: string) {
  return {
    run(
      name: string,
      rule: RuleWithMeta,
      tests: {
        valid: RuleTestValidCase[];
        invalid: RuleTestInvalidCase[];
      },
    ) {
      const ruleName = name.includes('/') ? name.split('/').slice(1).join('/') : name;
      const fullRuleId = `${pluginName}/${ruleName}`;
      const messages = rule.meta?.messages ?? {};

      describe(name, () => {
        let results = new Map<string, LintDiagnostic[]>();

        const validEntries = tests.valid.map((entry, index) => {
          const code = typeof entry === 'string' ? entry : entry.code;
          const filePath =
            typeof entry === 'string' || !entry.filename ? `valid-${index}.tsx` : entry.filename;
          return { id: `valid:${index}`, code, filePath };
        });

        const invalidEntries = tests.invalid.map((entry, index) => ({
          id: `invalid:${index}`,
          code: entry.code,
          filePath: entry.filename ?? `invalid-${index}.tsx`,
          errors: entry.errors,
        }));

        beforeAll(() => {
          results = lintFilesInWaves(
            [...validEntries, ...invalidEntries].map(({ id, filePath, code }) => ({
              id,
              filePath,
              source: code,
            })),
            { singleRule: { pluginName, pluginPath, ruleName } },
          );
        });

        describe('valid', () => {
          it.each(validEntries)('$code', ({ id }) => {
            expect(results.get(id) ?? []).toEqual([]);
          });
        });

        describe('invalid', () => {
          it.each(invalidEntries)('$code', ({ id, errors }) => {
            const diagnostics = results.get(id) ?? [];
            expect(diagnostics).toHaveLength(errors.length);
            diagnostics.forEach((diagnostic, index) => {
              expect(diagnostic.ruleId).toBe(fullRuleId);
              const expected = errors[index];
              if (typeof expected === 'string') {
                expect(diagnostic.message).toBe(expected);
              } else {
                const template = messages[expected.messageId];
                if (!template) {
                  throw new Error(
                    `Unknown messageId "${expected.messageId}" for rule ${fullRuleId}`,
                  );
                }
                matchMessageTemplate(diagnostic.message, template);
              }
            });
          });
        });
      });
    },
  };
}
