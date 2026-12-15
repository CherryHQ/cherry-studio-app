import fs from 'node:fs';
import path from 'node:path';

import ts from '@typescript/typescript6';

const root = path.resolve(__dirname, '../..');
const srcRoot = path.join(root, 'src');
const {
  compilerOptions,
}: {
  compilerOptions: { paths: Record<string, string[]> };
} = JSON.parse(fs.readFileSync(path.join(root, 'tsconfig.json'), 'utf8'));

function productionFiles(directory: string, extension: RegExp) {
  return fs
    .readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        extension.test(entry.name) &&
        !/\.test\.tsx?$/.test(entry.name) &&
        !entry.parentPath.split(path.sep).includes('__tests__'),
    )
    .map((entry) => path.join(entry.parentPath, entry.name))
    .sort();
}

const jestAliasExemptions = new Set([
  // This internal design-token script is only imported for its types.
  '@cherrystudio/design-tokens/contract',
  // Jest uses workspace package exports, including the UI's explicit subpath overrides.
  '@cherrystudio/app-icons',
  '@cherrystudio/app-icons/*',
  '@cherrystudio/ui',
  '@cherrystudio/ui/*',
]);

// This list records the remaining modules at the start of the freeze. Deletions are allowed.
const frozenUniversalFiles = new Set([
  'ai/builtinTools.ts',
  'ai/generateImageTool.ts',
  'ai/paintingGenerateError.ts',
  'ai/reasoning.ts',
  'ai/tools/mcpResult.ts',
  'ai/tools/mcpToolName.ts',
  'data/types/aiUsageRecord.ts',
  'data/types/assistant.ts',
  'data/types/index.ts',
  'data/types/mcpServer.ts',
  'data/types/message.ts',
  'data/types/model.ts',
  'data/types/provider.ts',
  'data/types/uiParts.ts',
  'types/aiSdk.ts',
  'utils/conversationTitle.ts',
  'utils/fnv1a.ts',
  'utils/keywordSearch.ts',
  'utils/model.ts',
  'utils/text.ts',
  'utils/url.ts',
]);

describe('code organization contracts', () => {
  it('uses direct imports inside a module instead of importing its own index.ts', () => {
    const { options } = ts.convertCompilerOptionsFromJson(compilerOptions, root);
    const resolutionCache = ts.createModuleResolutionCache(root, (file) => file, options);
    const selfBarrelImports: string[] = [];

    for (const file of productionFiles(srcRoot, /\.tsx?$/)) {
      const { importedFiles } = ts.preProcessFile(fs.readFileSync(file, 'utf8'), true, true);
      for (const { fileName: specifier } of importedFiles) {
        if (!/^(?:\.{1,2}(?:\/|$)|@\/)/.test(specifier)) continue;
        const { resolvedModule } = ts.resolveModuleName(
          specifier,
          file,
          options,
          ts.sys,
          resolutionCache,
        );
        const target = resolvedModule?.resolvedFileName;
        if (
          target &&
          path.basename(target) === 'index.ts' &&
          file.startsWith(path.dirname(target) + path.sep)
        ) {
          selfBarrelImports.push(`${path.relative(root, file)} -> ${specifier}`);
        }
      }
    }
    expect(selfBarrelImports).toEqual([]);
  });

  it('exports the inferred select and insert types from each Drizzle table module', () => {
    const schemaRoot = path.join(srcRoot, 'backend/data/db/schemas');
    const missingRowTypes: string[] = [];

    for (const file of productionFiles(schemaRoot, /\.ts$/)) {
      const source = ts.createSourceFile(
        file,
        fs.readFileSync(file, 'utf8'),
        ts.ScriptTarget.Latest,
      );
      const exportedStatements = source.statements.filter(
        (statement) =>
          ts.canHaveModifiers(statement) &&
          ts
            .getModifiers(statement)
            ?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword),
      );
      const exportedTypes = new Map(
        exportedStatements
          .filter(ts.isTypeAliasDeclaration)
          .map(({ name, type }) => [name.text, type]),
      );

      for (const statement of exportedStatements.filter(ts.isVariableStatement)) {
        for (const { name, initializer } of statement.declarationList.declarations) {
          if (
            !ts.isIdentifier(name) ||
            !name.text.endsWith('Table') ||
            !initializer ||
            !ts.isCallExpression(initializer) ||
            !ts.isIdentifier(initializer.expression) ||
            initializer.expression.text !== 'sqliteTable'
          ) {
            continue;
          }

          const stem = name.text[0].toUpperCase() + name.text.slice(1, -'Table'.length);
          for (const [typeName, property] of [
            [`${stem}Row`, '$inferSelect'],
            [`Insert${stem}Row`, '$inferInsert'],
          ]) {
            const type = exportedTypes.get(typeName);
            if (
              !type ||
              !ts.isTypeQueryNode(type) ||
              type.exprName.getText(source) !== `${name.text}.${property}`
            ) {
              missingRowTypes.push(`${path.relative(root, file)}: ${typeName}`);
            }
          }
        }
      }
    }
    expect(missingRowTypes).toEqual([]);
  });

  it.each(
    Object.entries(compilerOptions.paths).filter(([alias]) => !jestAliasExemptions.has(alias)),
  )('maps TypeScript alias %s to the same paths in Jest', (alias, targets) => {
    const { moduleNameMapper } = jest.requireActual<{
      moduleNameMapper: Record<string, string | string[]>;
    }>('../../jest.config.js');
    const subpaths = alias.includes('*') ? ['alias-probe', 'another/nested-probe'] : [''];
    for (const subpath of subpaths) {
      const probe = alias.replace('*', subpath);
      // Jest uses the first matching regex, so a broader alias must not shadow this one.
      const mapper = Object.entries(moduleNameMapper).find(([pattern]) =>
        new RegExp(pattern).test(probe),
      );
      if (!mapper) throw new Error(`No Jest mapper matches ${probe}`);
      const [pattern, replacement] = mapper;
      const regex = new RegExp(pattern);
      expect(
        (Array.isArray(replacement) ? replacement : [replacement]).map((target) =>
          probe.replace(regex, target),
        ),
      ).toEqual(
        targets.map((target) => `<rootDir>/${target.replace(/^\.\//, '').replace('*', subpath)}`),
      );
    }
  });

  it('freezes universal production TypeScript files while allowing removals', () => {
    const universalRoot = path.join(root, 'packages/universal/src');
    const files = fs.existsSync(universalRoot) ? productionFiles(universalRoot, /\.ts$/) : [];
    const additions = files
      .map((file) => path.relative(universalRoot, file).split(path.sep).join('/'))
      .filter((file) => !frozenUniversalFiles.has(file));
    expect(additions).toEqual([]);
  });
});
