import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import {
  type Expression,
  parseSync,
  type Program,
  type Statement,
  type TSModuleDeclaration,
  type TSTypeName,
  Visitor,
} from 'oxc-parser';

import uiPackage from '../../package.json';

/**
 * Enforce only mechanically decidable UI boundaries. Whether a platform split is truly imposed is
 * a design-review decision documented in docs/references/ui-components.md.
 */
const repoRoot = path.resolve(import.meta.dirname, '../../../..');
const appSourceRoot = path.join(repoRoot, 'src');
const uiSourceRoot = path.join(repoRoot, 'packages/ui/src');

// Add a package here when it becomes a platform UI implementation dependency. Product source must
// then use a CherryUI wrapper or a narrow, documented semantic-gateway exemption.
const platformUiPackages = [
  '@expo/ui',
  '@shopify/react-native-skia',
  'expo-blur',
  'expo-glass-effect',
  'expo-linear-gradient',
  'heroui-native',
];

/**
 * App-shell and semantic-gateway imports that intentionally sit outside CherryUI.
 * Every exemption names the boundary it owns. Stale entries fail this check.
 */
const platformImportExemptions: Record<string, Record<string, string>> = {
  'src/backend/services/file/imageEditing/renderEditedImage.ts': {
    '@shopify/react-native-skia':
      'file editing gateway: renders and encodes the edited image at source resolution',
  },
  'src/backend/services/miniApps/miniAppIconRasterizer.ts': {
    '@shopify/react-native-skia':
      'mini-app packaging gateway: rasterizes static SVG icons into offscreen PNG bytes',
  },
  'src/frontend/appShell/fileExport/prepareImageExport.ts': {
    '@shopify/react-native-skia':
      'image export gateway: composites the export signature into an offscreen bitmap',
  },
  'src/frontend/appShell/sharing/preview/utils/stitchCapturedPngPages.ts': {
    '@shopify/react-native-skia':
      'share export gateway: stitches captured PNG tiles into one offscreen image',
  },
};

type ModuleReference = {
  dynamic?: boolean;
  line: number;
  specifier: string;
};

const expoGlassEffectOwners = new Set([
  'packages/ui/src/materials/glass-capability.ts',
  'packages/ui/src/components/surface/surface-frame/surface-frame.ios.tsx',
  'packages/ui/src/components/surface/surface-group-frame/surface-group-frame.ios.tsx',
]);

async function listTypeScriptFiles(root: string): Promise<string[]> {
  const entries = await readdir(root, { withFileTypes: true });
  const files: string[] = [];

  for (const entry of entries) {
    const absolutePath = path.join(root, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listTypeScriptFiles(absolutePath)));
    } else if (/\.tsx?$/.test(entry.name)) {
      files.push(absolutePath);
    }
  }

  return files;
}

function isTestFile(relativePath: string): boolean {
  return /(?:^|\/)__tests__\//.test(relativePath) || /\.test\.tsx?$/.test(relativePath);
}

function isPackageImport(specifier: string, packageName: string): boolean {
  return specifier === packageName || specifier.startsWith(`${packageName}/`);
}

function isInside(candidate: string, parent: string): boolean {
  const relativePath = path.relative(parent, candidate);
  return relativePath === '' || (!relativePath.startsWith('..') && !path.isAbsolute(relativePath));
}

function normalizeModuleStem(modulePath: string): string {
  return modulePath
    .replace(/\.(?:ts|tsx)$/, '')
    .replace(/\.(?:ios|android)$/, '')
    .replace(/\.types$/, '');
}

const LINE_BREAK_RE = /\r\n|[\r\n\u2028\u2029]/;

function lineOf(source: string, offset: number): number {
  return source.slice(0, offset).split(LINE_BREAK_RE).length;
}

function parseStrict(file: string, source: string): Program {
  const result = parseSync(file, source);
  if (result.errors.length > 0) {
    const details = result.errors.map((error) => error.message).join('; ');
    throw new Error(`[ui-boundaries] failed to parse ${file}: ${details}`);
  }
  return result.program;
}

function outermostModuleName(id: TSModuleDeclaration['id']): string | undefined {
  if (id.type === 'Identifier') return id.name;
  if (id.type === 'TSQualifiedName') {
    let current: TSTypeName = id;
    while (current.type === 'TSQualifiedName') current = current.left;
    return current.type === 'Identifier' ? current.name : undefined;
  }
  return undefined;
}

function hasRuntimeNamespaceValue(statements: readonly Statement[]): boolean {
  for (const statement of statements) {
    const inner =
      statement.type === 'ExportNamedDeclaration' && statement.exportKind !== 'type'
        ? statement.declaration
        : statement;
    if (!inner) continue;
    if (
      inner.type === 'TSInterfaceDeclaration' ||
      inner.type === 'TSTypeAliasDeclaration' ||
      (inner.type === 'ImportDeclaration' && inner.importKind === 'type') ||
      (inner.type === 'ExportNamedDeclaration' && inner.exportKind === 'type')
    ) {
      continue;
    }
    if (inner.type === 'TSModuleDeclaration') {
      if (
        !inner.declare &&
        inner.body?.type === 'TSModuleBlock' &&
        hasRuntimeNamespaceValue(inner.body.body)
      ) {
        return true;
      }
      continue;
    }
    if ('declare' in inner && inner.declare) continue;
    return true;
  }
  return false;
}

function staticStringLiteral(
  node: Expression | null | undefined,
): { start: number; value: string } | undefined {
  if (!node) return undefined;
  if (node.type === 'Literal' && typeof node.value === 'string') {
    return { start: node.start, value: node.value };
  }
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) {
    const value = node.quasis[0]?.value.cooked;
    if (typeof value === 'string') return { start: node.start, value };
  }
  return undefined;
}

function getModuleReferences(program: Program, source: string): ModuleReference[] {
  const references: ModuleReference[] = [];

  function addReference(start: number, specifier: string, dynamic = false) {
    references.push({ dynamic, line: lineOf(source, start), specifier });
  }

  new Visitor({
    ImportDeclaration(node) {
      addReference(node.source.start, node.source.value);
    },
    ExportNamedDeclaration(node) {
      if (node.source) addReference(node.source.start, node.source.value);
    },
    ExportAllDeclaration(node) {
      addReference(node.source.start, node.source.value);
    },
    TSImportEqualsDeclaration(node) {
      if (node.moduleReference.type === 'TSExternalModuleReference') {
        addReference(
          node.moduleReference.expression.start,
          node.moduleReference.expression.value,
          true,
        );
      }
    },
    ImportExpression(node) {
      const literal = staticStringLiteral(node.source);
      if (literal) addReference(literal.start, literal.value, true);
    },
    CallExpression(node) {
      if (node.callee.type !== 'Identifier' || node.callee.name !== 'require') return;
      const [argument] = node.arguments;
      if (!argument || argument.type === 'SpreadElement') return;
      const literal = staticStringLiteral(argument);
      if (literal) addReference(literal.start, literal.value, true);
    },
  }).visit(program);

  return references;
}

function getReexportReferences(program: Program, source: string): ModuleReference[] {
  const references: ModuleReference[] = [];

  for (const node of program.body) {
    if (
      (node.type === 'ExportNamedDeclaration' || node.type === 'ExportAllDeclaration') &&
      node.source
    ) {
      references.push({ line: lineOf(source, node.source.start), specifier: node.source.value });
    }
  }

  return references;
}

function getWildcardReexportLines(program: Program, source: string): number[] {
  const lines: number[] = [];

  for (const node of program.body) {
    if (node.type === 'ExportAllDeclaration' && !node.exported && node.exportKind !== 'type') {
      lines.push(lineOf(source, node.start));
    }
  }

  return lines;
}

const publicUiImports = new Map(
  Object.entries(uiPackage.exports).map(([key, target]) => [
    key.replace(/^\./, uiPackage.name),
    target['react-native'],
  ]),
);

// Generated answers accept semantic component data. Geometry, glyphs and native controls
// belong inside CherryUI, including the attachment and citation slots supplied by chat.
const cardAdapters =
  /^src\/frontend\/features\/chat\/components\/(?:GenerativeUI|ChatWorkspace\/context\/(?:CardMedia|ChatMessageBlocks))\//;
const cardComponents = new Set([
  'Analytics',
  'CardContent',
  'ContentList',
  'Drawing',
  'InteractionCard',
]);

function checkCardAdapter(program: Program, file: string, source: string, violations: string[]) {
  new Visitor({
    ImportDeclaration(node) {
      if (node.source.value !== '@cherrystudio/ui/components' || node.importKind === 'type') return;
      for (const specifier of node.specifiers) {
        if (
          specifier.type === 'ImportSpecifier' &&
          (specifier.importKind === 'type' ||
            (specifier.imported.type === 'Identifier' &&
              cardComponents.has(specifier.imported.name)))
        )
          continue;
        violations.push(
          `${file}:${lineOf(source, specifier.start)} compose card UI inside CherryUI`,
        );
      }
    },
    JSXAttribute(node) {
      if (
        node.name.type === 'JSXIdentifier' &&
        /^(?:align|className|color|emphasis|fit|gap|inset|justify|size|style|wrap)$/.test(
          node.name.name,
        )
      ) {
        violations.push(
          `${file}:${lineOf(source, node.start)} move ${node.name.name} into the CherryUI card component`,
        );
      }
    },
  }).visit(program);
}

async function checkAppImports(targets?: string[]) {
  const violations: string[] = [];
  const usedExemptions = new Set<string>();

  for (const file of targets ?? (await listTypeScriptFiles(appSourceRoot))) {
    const relativePath = path.relative(repoRoot, file).split(path.sep).join('/');
    if (isTestFile(relativePath)) continue;

    const source = await readFile(file, 'utf8');
    const program = parseStrict(file, source);
    const isCard = cardAdapters.test(relativePath);
    if (isCard) checkCardAdapter(program, relativePath, source, violations);
    for (const { line, specifier } of getModuleReferences(program, source)) {
      if (
        isCard &&
        (isPackageImport(specifier, 'react-native') ||
          isPackageImport(specifier, '@cherrystudio/app-icons') ||
          (isPackageImport(specifier, '@cherrystudio/ui') &&
            specifier !== '@cherrystudio/ui/components'))
      ) {
        violations.push(
          `${relativePath}:${line} imports ${specifier}; use CherryUI card components`,
        );
      }
      const exemptionReason = platformImportExemptions[relativePath]?.[specifier];
      if (exemptionReason) {
        usedExemptions.add(`${relativePath}:${specifier}`);
        continue;
      }

      if (platformUiPackages.some((packageName) => isPackageImport(specifier, packageName))) {
        violations.push(
          `${relativePath}:${line} imports ${specifier}; use a CherryUI component or register a semantic gateway exemption`,
        );
      }

      if (specifier === '@cherrystudio/ui') {
        violations.push(
          `${relativePath}:${line} imports the CherryUI root; use /components or another explicit package export`,
        );
      } else if (
        isPackageImport(specifier, '@cherrystudio/ui') &&
        !publicUiImports.has(specifier)
      ) {
        violations.push(
          `${relativePath}:${line} imports private CherryUI path ${specifier}; use a package export`,
        );
      }

      if (specifier.startsWith('.')) {
        const resolvedImport = path.resolve(path.dirname(file), specifier);
        if (isInside(resolvedImport, uiSourceRoot)) {
          violations.push(
            `${relativePath}:${line} reaches into packages/ui/src; use @cherrystudio/ui/components`,
          );
        }
      }
    }
  }

  if (violations.length > 0) {
    throw new Error(
      `[ui-boundaries] product source bypasses the public UI boundary:\n${violations.join('\n')}`,
    );
  }

  const staleExemptions = Object.entries(platformImportExemptions).flatMap(
    ([relativePath, imports]) => {
      if (targets && !targets.includes(path.join(repoRoot, relativePath))) return [];
      return Object.keys(imports)
        .filter((specifier) => !usedExemptions.has(`${relativePath}:${specifier}`))
        .map((specifier) => `${relativePath}: ${specifier}`);
    },
  );
  if (staleExemptions.length > 0) {
    throw new Error(
      `[ui-boundaries] platform import exemptions no longer match source:\n${staleExemptions.join('\n')}`,
    );
  }
}

async function checkPrivateAdapters(targets?: string[]) {
  // A fallback, platform implementation or shared type can affect the entire adapter family.
  const needsFamily = targets?.some((file) => /-(control|frame)$/.test(normalizeModuleStem(file)));
  const files = targets && !needsFamily ? targets : await listTypeScriptFiles(uiSourceRoot);
  const productionFiles = files.filter((file) => !isTestFile(path.relative(repoRoot, file)));
  const fileSet = new Set(productionFiles);
  const adapterFamilies = new Map<string, string[]>();
  const violations: string[] = [];

  for (const file of productionFiles) {
    const relativePath = path.relative(repoRoot, file).split(path.sep).join('/');
    const source = await readFile(file, 'utf8');
    const program = parseStrict(file, source);
    const isZeroSkiaScope = isInside(file, path.join(uiSourceRoot, 'components/voice-visualizer'));
    for (const { dynamic, line, specifier } of getModuleReferences(program, source)) {
      if (isPackageImport(specifier, 'heroui-native')) {
        violations.push(
          `${relativePath}:${line} imports ${specifier}; heroui-native has been retired in favor of CherryUI primitives`,
        );
      }
      if (
        isPackageImport(specifier, 'expo-glass-effect') &&
        (!expoGlassEffectOwners.has(relativePath) || dynamic)
      ) {
        violations.push(
          `${relativePath}:${line} imports ${specifier}; use supportsLiquidGlass, useGlassCapabilities, or Surface from '@cherrystudio/ui/materials'`,
        );
      }
      if (isZeroSkiaScope && isPackageImport(specifier, '@shopify/react-native-skia')) {
        violations.push(
          `${relativePath}:${line} imports ${specifier} inside a zero-Skia contract/base UI boundary`,
        );
      }
    }
    for (const line of getWildcardReexportLines(program, source)) {
      violations.push(
        `${relativePath}:${line} uses export *; list explicit named re-exports so Metro inlineRequires stays lazy`,
      );
    }
  }

  for (const file of productionFiles) {
    const match = file.match(/^(.*-(?:control|frame))\.(?:ios|android)\.(?:ts|tsx)$/);
    if (!match) continue;

    const familyStem = match[1];
    const members = adapterFamilies.get(familyStem) ?? [];
    members.push(file);
    adapterFamilies.set(familyStem, members);
  }

  const privateEntries = new Set<string>();
  for (const [familyStem, members] of adapterFamilies) {
    const directory = path.dirname(familyStem);
    if (path.basename(directory) === path.basename(familyStem)) {
      privateEntries.add(directory);
      privateEntries.add(path.join(directory, 'index'));
    }
    const hasFallback = fileSet.has(`${familyStem}.ts`) || fileSet.has(`${familyStem}.tsx`);
    const hasSharedTypes =
      fileSet.has(`${familyStem}.types.ts`) || fileSet.has(`${familyStem}.types.tsx`);
    const familyName = path.basename(familyStem);
    const memberList = members.map((file) => path.relative(repoRoot, file)).join(', ');

    if (!hasFallback) {
      violations.push(
        `${memberList} has no extensionless fallback; add ${familyName}.ts(x) for Web and tooling`,
      );
    }
    // Metro tries every .ts candidate (including the fallback) before looking for .ios.tsx.
    if (fileSet.has(`${familyStem}.ts`) && members.some((file) => file.endsWith('.tsx'))) {
      violations.push(
        `${familyName}.ts shadows platform .tsx adapters in Metro; keep only ${familyName}.tsx as the fallback`,
      );
    }
    if (!hasSharedTypes) {
      violations.push(`${memberList} has no shared adapter props; add ${familyName}.types.ts`);
    }
  }

  for (const file of productionFiles) {
    if (!/^index\.tsx?$/.test(path.basename(file))) continue;

    const relativePath = path.relative(repoRoot, file);
    const source = await readFile(file, 'utf8');
    const program = parseStrict(file, source);

    for (const { line, specifier } of getReexportReferences(program, source)) {
      if (!specifier.startsWith('.')) continue;

      const reexportStem = normalizeModuleStem(path.resolve(path.dirname(file), specifier));
      // Only the family's own entry selects its extensionless platform implementation.
      // Its parent component can use that entry, but must never publish it.
      const owner = path.dirname(file);
      if (privateEntries.has(owner) && specifier === './' + path.basename(owner)) continue;
      if (adapterFamilies.has(reexportStem) || privateEntries.has(reexportStem)) {
        violations.push(
          `${relativePath}:${line} re-exports private adapter module ${specifier}; export only the shared component contract`,
        );
      }
    }
  }

  if (violations.length > 0) {
    throw new Error(
      `[ui-boundaries] invalid private platform adapter family:\n${violations.join('\n')}`,
    );
  }
}

async function checkUiCapabilities() {
  const docPath = 'docs/references/ui-capabilities.md';
  const sections = (await readFile(path.join(repoRoot, docPath), 'utf8')).split(/^## /m);
  const violations: string[] = [];

  for (const [heading, subpath] of [
    ['Components', 'components'],
    ['Materials', 'materials'],
    ['Layout', 'layout'],
    ['Motion', 'motion'],
    ['Motion Preferences', 'motion-preferences'],
    ['Haptics', 'haptics'],
    ['Utilities', 'utils'],
  ]) {
    const section = sections.find((part) => part.split(/\r?\n/, 1)[0] === heading) ?? '';
    const specifier = `${uiPackage.name}/${subpath}`;
    const target = publicUiImports.get(specifier);
    if (!target) {
      violations.push(`${heading}: missing package export ${specifier}`);
      continue;
    }
    const link = `[\`${specifier}\`](../../packages/ui/${target.slice(2)})`;
    if (!section.includes(link)) violations.push(`${heading}: link to ${link}`);

    const file = path.join(repoRoot, 'packages/ui', target);
    const program = parseStrict(file, await readFile(file, 'utf8'));
    const exported = new Set<string>();

    for (const node of program.body) {
      if (node.type !== 'ExportNamedDeclaration' || node.exportKind === 'type') continue;
      for (const specifier of node.specifiers) {
        if (specifier.exportKind === 'type') continue;
        if (specifier.exported.type === 'Identifier') {
          exported.add(specifier.exported.name);
        } else if (specifier.exported.type === 'Literal') {
          exported.add(String(specifier.exported.value));
        }
      }

      const declaration = node.declaration;
      if (!declaration) continue;
      if (declaration.type === 'VariableDeclaration') {
        if (declaration.declare) continue;
        for (const declarator of declaration.declarations) {
          if (declarator.id.type === 'Identifier') exported.add(declarator.id.name);
        }
      } else if (
        (declaration.type === 'FunctionDeclaration' ||
          declaration.type === 'ClassDeclaration' ||
          declaration.type === 'TSEnumDeclaration') &&
        !declaration.declare &&
        declaration.id
      ) {
        exported.add(declaration.id.name);
      } else if (
        declaration.type === 'TSModuleDeclaration' &&
        !declaration.declare &&
        declaration.body?.type === 'TSModuleBlock' &&
        hasRuntimeNamespaceValue(declaration.body.body)
      ) {
        const name = outermostModuleName(declaration.id);
        if (name) exported.add(name);
      } else if (
        declaration.type === 'TSImportEqualsDeclaration' &&
        declaration.importKind !== 'type'
      ) {
        exported.add(declaration.id.name);
      }
    }

    const documented = new Set(
      Array.from(section.matchAll(/^\|[^|\r\n]*\|([^|\r\n]*)\|/gm), ([, cell]) =>
        Array.from(cell.matchAll(/`([^`]+)`/g), ([, name]) => name),
      ).flat(),
    );
    if (!documented.size) violations.push(`${heading}: missing usage table`);
    const stale = [...documented].filter((name) => !exported.has(name)).sort();
    if (stale.length) violations.push(`${heading}: remove ${stale.join(', ')}`);
  }

  if (violations.length) {
    throw new Error(
      `[ui-boundaries] update the entry links or Public exports in ${docPath}:\n${violations.join('\n')}`,
    );
  }
}

async function main() {
  const targets = process.argv.slice(2).map((file) => path.resolve(repoRoot, file));
  if (targets.length) {
    const app = targets.filter((file) => isInside(file, appSourceRoot));
    const ui = targets.filter((file) => isInside(file, uiSourceRoot));
    if (app.length + ui.length !== targets.length)
      throw new Error('Expected source paths in src or packages/ui/src');
    if (app.length) await checkAppImports(app);
    if (ui.length) await checkPrivateAdapters(ui);
  } else {
    await checkAppImports();
    await checkPrivateAdapters();
    await checkUiCapabilities();
  }
  process.stdout.write('UI platform boundaries are current.\n');
}

void main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
  process.exitCode = 1;
});
