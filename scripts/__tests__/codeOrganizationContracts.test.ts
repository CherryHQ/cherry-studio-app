import fs from 'node:fs';
import path from 'node:path';

import { parseSync, type TSType } from 'oxc-parser';
import { ResolverFactory } from 'oxc-resolver';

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
    const resolver = new ResolverFactory({
      conditionNames: ['react-native', 'import', 'require', 'default'],
      extensions: [
        '.ios.ts',
        '.ios.tsx',
        '.android.ts',
        '.android.tsx',
        '.native.ts',
        '.native.tsx',
        '.ts',
        '.tsx',
        '.js',
        '.jsx',
        '.json',
      ],
      tsconfig: { configFile: path.join(root, 'tsconfig.json') },
    });
    const selfBarrelImports: string[] = [];

    for (const file of productionFiles(srcRoot, /\.tsx?$/)) {
      const source = fs.readFileSync(file, 'utf8');
      const { module } = parseSync(file, source);
      const specifiers = [
        ...module.staticImports.map((entry) => entry.moduleRequest.value),
        ...module.staticExports.flatMap((entry) =>
          entry.entries.flatMap((item) => (item.moduleRequest ? [item.moduleRequest.value] : [])),
        ),
      ];
      for (const specifier of new Set(specifiers)) {
        if (!/^(?:\.{1,2}(?:\/|$)|@\/)/.test(specifier)) continue;
        const target = resolver.sync(path.dirname(file), specifier).path;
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
      const source = fs.readFileSync(file, 'utf8');
      const { program } = parseSync(file, source);
      const exportedTypes = new Map<string, TSType>();
      const exportedVariables = [];

      for (const statement of program.body) {
        if (statement.type !== 'ExportNamedDeclaration' || !statement.declaration) continue;
        if (statement.declaration.type === 'TSTypeAliasDeclaration') {
          exportedTypes.set(statement.declaration.id.name, statement.declaration.typeAnnotation);
        } else if (statement.declaration.type === 'VariableDeclaration') {
          exportedVariables.push(statement.declaration);
        }
      }

      for (const statement of exportedVariables) {
        for (const { id, init } of statement.declarations) {
          if (
            id.type !== 'Identifier' ||
            !id.name.endsWith('Table') ||
            !init ||
            init.type !== 'CallExpression' ||
            init.callee.type !== 'Identifier' ||
            init.callee.name !== 'sqliteTable'
          ) {
            continue;
          }

          const stem = id.name[0].toUpperCase() + id.name.slice(1, -'Table'.length);
          for (const [typeName, property] of [
            [`${stem}Row`, '$inferSelect'],
            [`Insert${stem}Row`, '$inferInsert'],
          ]) {
            const type = exportedTypes.get(typeName);
            if (
              !type ||
              type.type !== 'TSTypeQuery' ||
              source.slice(type.exprName.start, type.exprName.end) !== `${id.name}.${property}`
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
