import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import { KNOWN_REACT_COMPILER_BAILOUTS, REACT_COMPILER_HOT_PATHS } from './hotPaths';

type CompilerEvent = {
  kind: string;
  fnName?: string | null;
  fnLoc?: { start?: { line?: number } } | null;
  detail?: { reason?: string | null };
};

type AstNode = {
  type?: string;
  id?: { type?: string; name?: string } | null;
  value?: string;
  loc?: { start?: { line?: number } } | null;
};

type AstPath = {
  node: AstNode;
  parent?: AstNode;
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
  optOutDirectives: string[];
  failedFunctions: string[];
  errors: string[];
};

const OPT_OUT_DIRECTIVES = new Set(['use no memo', 'use no forget']);
const repoRequire = createRequire(path.resolve(__dirname, '../../../package.json'));
const { transformSync } = repoRequire('@babel/core') as { transformSync: BabelTransformSync };
const expoRequire = createRequire(repoRequire.resolve('babel-preset-expo'));
const reactCompilerPlugin = expoRequire('babel-plugin-react-compiler') as unknown;

function resolveFunctionName(astPath: AstPath): string | undefined {
  if (astPath.node.id?.type === 'Identifier' && astPath.node.id.name) {
    return astPath.node.id.name;
  }
  if (
    astPath.parent?.type === 'VariableDeclarator' &&
    astPath.parent.id?.type === 'Identifier' &&
    astPath.parent.id.name
  ) {
    return astPath.parent.id.name;
  }
  return undefined;
}

export function inspectReactCompilerSource(
  filePath: string,
  source: string,
): ReactCompilerFileReport {
  let success = 0;
  const skips: string[] = [];
  const optOutDirectives: string[] = [];
  const rawErrors: Array<{ fnName?: string | null; line?: number; reason: string }> = [];
  const functionNamesByLine = new Map<number, string>();

  const metadataPlugin = () => ({
    visitor: {
      DirectiveLiteral(astPath: AstPath) {
        const directive = astPath.node.value;
        if (directive && OPT_OUT_DIRECTIVES.has(directive)) {
          const line = astPath.node.loc?.start?.line;
          optOutDirectives.push(line ? `${directive}@L${line}` : directive);
        }
      },
      FunctionDeclaration(astPath: AstPath) {
        const line = astPath.node.loc?.start?.line;
        const name = resolveFunctionName(astPath);
        if (line && name) functionNamesByLine.set(line, name);
      },
      FunctionExpression(astPath: AstPath) {
        const line = astPath.node.loc?.start?.line;
        const name = resolveFunctionName(astPath);
        if (line && name) functionNamesByLine.set(line, name);
      },
      ArrowFunctionExpression(astPath: AstPath) {
        const line = astPath.node.loc?.start?.line;
        const name = resolveFunctionName(astPath);
        if (line && name) functionNamesByLine.set(line, name);
      },
    },
  });

  transformSync(source, {
    filename: path.resolve(filePath),
    babelrc: false,
    configFile: false,
    parserOpts: { plugins: ['typescript', 'jsx'] },
    plugins: [
      metadataPlugin,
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
                rawErrors.push({
                  fnName: event.fnName,
                  line: event.fnLoc?.start?.line,
                  reason: event.detail?.reason || 'CompileError',
                });
              }
            },
          },
        },
      ],
    ],
  });

  const failedFunctions = new Set<string>();
  const errors: string[] = [];
  for (const error of rawErrors) {
    const fnName =
      error.fnName ||
      (error.line ? functionNamesByLine.get(error.line) : undefined) ||
      `<anonymous>@L${error.line ?? 0}`;
    failedFunctions.add(fnName);
    errors.push(`${fnName}: ${error.reason}`);
  }

  return {
    file: filePath,
    success,
    skips,
    optOutDirectives,
    failedFunctions: [...failedFunctions].sort(),
    errors,
  };
}

export function checkReactCompilerConfig(appConfig: {
  expo?: { experiments?: { reactCompiler?: boolean } };
}): string[] {
  return appConfig.expo?.experiments?.reactCompiler === true
    ? []
    : ['app.json: expo.experiments.reactCompiler must stay true for hot-path compilation checks'];
}

export function checkReactCompilerHotPaths(rootDir: string): {
  reports: ReactCompilerFileReport[];
  violations: string[];
} {
  const reports: ReactCompilerFileReport[] = [];
  const appConfig = JSON.parse(readFileSync(path.join(rootDir, 'app.json'), 'utf8')) as {
    expo?: { experiments?: { reactCompiler?: boolean } };
  };
  const violations: string[] = [...checkReactCompilerConfig(appConfig)];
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

    if (report.optOutDirectives.length > 0) {
      violations.push(
        `${relPath}: explicit React Compiler opt-out directive (${report.optOutDirectives.join(', ')})`,
      );
    }
    if (report.success === 0) {
      violations.push(`${relPath}: expected at least 1 compiled function, got 0`);
    }
    if (report.skips.length > 0) {
      violations.push(`${relPath}: unexpected CompileSkip (${report.skips.join('; ')})`);
    }

    const allowed = new Set(KNOWN_REACT_COMPILER_BAILOUTS[relPath] ?? []);
    const unexpected = report.failedFunctions.filter((fn) => !allowed.has(fn));
    const resolved = [...allowed].filter((fn) => !report.failedFunctions.includes(fn));
    if (unexpected.length > 0) {
      violations.push(
        `${relPath}: unexpected CompileError in [${unexpected.join(', ')}] (${report.errors.join('; ')})`,
      );
    }
    if (resolved.length > 0) {
      violations.push(
        `${relPath}: stale bailout entry for [${resolved.join(', ')}]; remove from KNOWN_REACT_COMPILER_BAILOUTS`,
      );
    }
  }

  return { reports, violations };
}
