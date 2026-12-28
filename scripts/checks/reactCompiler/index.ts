import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import { KNOWN_REACT_COMPILER_BAILOUTS, REACT_COMPILER_HOT_PATHS } from './hotPaths';

type CompilerEvent = {
  kind: string;
  detail?: { reason?: string | null };
};

type BabelTransformSync = (
  code: string,
  options: {
    filename: string;
    babelrc: boolean;
    configFile: boolean;
    parserOpts: { plugins: string[] };
    plugins: unknown[];
  },
) => unknown;

export type ReactCompilerFileReport = {
  file: string;
  success: number;
  skips: string[];
  errors: string[];
};

const repoRequire = createRequire(path.resolve(__dirname, '../../../package.json'));
const { transformSync } = repoRequire('@babel/core') as { transformSync: BabelTransformSync };
const expoRequire = createRequire(repoRequire.resolve('babel-preset-expo'));
const reactCompilerPlugin = expoRequire('babel-plugin-react-compiler') as unknown;

export function inspectReactCompilerSource(
  filePath: string,
  source: string,
): ReactCompilerFileReport {
  let success = 0;
  const skips: string[] = [];
  const errors: string[] = [];

  transformSync(source, {
    filename: path.resolve(filePath),
    babelrc: false,
    configFile: false,
    parserOpts: { plugins: ['typescript', 'jsx'] },
    plugins: [
      [
        reactCompilerPlugin,
        {
          target: '19',
          logger: {
            logEvent(_filename: string | null, event: CompilerEvent) {
              if (event.kind === 'CompileSuccess') {
                success += 1;
              } else if (event.kind === 'CompileSkip') {
                skips.push(event.detail?.reason || 'CompileSkip');
              } else if (event.kind === 'CompileError') {
                errors.push(event.detail?.reason || 'CompileError');
              }
            },
          },
        },
      ],
    ],
  });

  return { file: filePath, success, skips, errors };
}

export function checkReactCompilerHotPaths(rootDir: string): {
  reports: ReactCompilerFileReport[];
  violations: string[];
} {
  const reports: ReactCompilerFileReport[] = [];
  const violations: string[] = [];
  const hotPathSet = new Set<string>(REACT_COMPILER_HOT_PATHS);

  for (const file of Object.keys(KNOWN_REACT_COMPILER_BAILOUTS)) {
    if (!hotPathSet.has(file)) {
      violations.push(`${file}: listed in KNOWN_REACT_COMPILER_BAILOUTS but not in hot paths`);
    }
  }

  for (const relPath of REACT_COMPILER_HOT_PATHS) {
    const absPath = path.join(rootDir, relPath);
    const report = inspectReactCompilerSource(absPath, readFileSync(absPath, 'utf8'));
    reports.push({ ...report, file: relPath });

    if (report.success === 0) {
      violations.push(`${relPath}: expected at least 1 compiled function, got 0`);
    }
    if (report.skips.length > 0) {
      violations.push(`${relPath}: unexpected CompileSkip (${report.skips.join('; ')})`);
    }
    const allowedErrors = KNOWN_REACT_COMPILER_BAILOUTS[relPath] ?? 0;
    if (report.errors.length > allowedErrors) {
      violations.push(
        `${relPath}: ${report.errors.length} CompileError(s) exceed ratchet ${allowedErrors} (${report.errors.join('; ')})`,
      );
    } else if (report.errors.length < allowedErrors) {
      violations.push(
        `${relPath}: stale bailout ratchet (${report.errors.length} < ${allowedErrors}); lower KNOWN_REACT_COMPILER_BAILOUTS`,
      );
    }
  }

  return { reports, violations };
}
