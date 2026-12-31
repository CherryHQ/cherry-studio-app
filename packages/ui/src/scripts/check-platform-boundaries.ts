import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import {
  type Expression,
  parseSync,
  type Program,
  type Statement,
  type TSInterfaceDeclaration,
  type TSModuleDeclaration,
  type TSType,
  type TSTypeAliasDeclaration,
  type TSTypeName,
  type TSTypeParameterInstantiation,
  Visitor,
} from 'oxc-parser';

import uiPackage from '../../package.json';
import { checkCardAdapter } from './check-card-adapter';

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
const cardData =
  /^src\/(?:frontend\/components\/Message\/interactive|shared\/(?:data\/types\/generativeUI|utils\/interactive))\//;

async function checkAppImports(targets?: string[]) {
  const violations: string[] = [];
  const usedExemptions = new Set<string>();

  for (const file of targets ?? (await listTypeScriptFiles(appSourceRoot))) {
    const relativePath = path.relative(repoRoot, file).split(path.sep).join('/');
    if (isTestFile(relativePath)) continue;

    const source = await readFile(file, 'utf8');
    const program = parseStrict(file, source);
    const isAdapter = cardAdapters.test(relativePath);
    const isCardData = cardData.test(relativePath);
    if (isAdapter) {
      checkCardAdapter(program, (start, message) => {
        violations.push(`${relativePath}:${lineOf(source, start)} ${message}`);
      });
    } else if (isCardData) {
      new Visitor({
        JSXOpeningElement(node) {
          violations.push(
            `${relativePath}:${lineOf(source, node.start)} keep card data free of JSX`,
          );
        },
      }).visit(program);
    }
    for (const { dynamic, line, specifier } of getModuleReferences(program, source)) {
      if (
        (isAdapter || isCardData) &&
        (isPackageImport(specifier, 'react-native') ||
          specifier.startsWith('react-native-') ||
          isPackageImport(specifier, 'uniwind') ||
          isPackageImport(specifier, '@expo/vector-icons') ||
          isPackageImport(specifier, '@cherrystudio/app-icons') ||
          (isPackageImport(specifier, '@cherrystudio/ui') &&
            (dynamic ||
              specifier !==
                (isAdapter ? '@cherrystudio/ui/components' : '@cherrystudio/ui/markdown'))))
      ) {
        violations.push(
          `${relativePath}:${line} imports ${specifier}; render through CherryUI card adapters`,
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

function collectRuntimeExports(program: Program): Set<string> {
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

  return exported;
}

const primaryPublicBarrels = [
  '@cherrystudio/ui/components',
  '@cherrystudio/ui/charts',
  '@cherrystudio/ui/materials',
  '@cherrystudio/ui/layout',
  '@cherrystudio/ui/motion',
  '@cherrystudio/ui/motion-preferences',
  '@cherrystudio/ui/haptics',
  '@cherrystudio/ui/utils',
  '@cherrystudio/ui/icons',
  '@cherrystudio/ui/markdown',
  '@cherrystudio/ui/image-annotations',
  '@cherrystudio/ui/background-activity',
] as const;

const checkedUsageBarrels = [...primaryPublicBarrels, '@cherrystudio/ui/shell'] as const;

/**
 * Public contract exports intentionally kept available even when no current `src/` caller imports
 * them directly. Stale entries (once an external consumer appears or the export is removed) fail.
 */
const contractOnlyPublicExports: Record<string, Record<string, string>> = {
  '@cherrystudio/ui/haptics': {
    getHapticsHardwareTier:
      'public hardware capability inspection contract (tested in haptics.test.ts)',
    isHapticsEnabled: 'public haptic preference inspection contract (tested in haptics.test.ts)',
  },
  '@cherrystudio/ui/motion-preferences': {
    useAmbientMotion: 'documented live motion-preference entry referenced by Oxlint rules',
    useLiveReducedMotion: 'documented live motion-preference entry referenced by Oxlint rules',
  },
};

/**
 * Shrink-only allowlist of CherryUI modules whose exported `*Props` intentionally accept
 * presentation props (`className`, `style`, `hitSlop`, etc.) for package-internal composition.
 * New CherryUI components must not add entries here; stale entries fail this check.
 */
const internalCompositionPropAllowlist: Record<string, string> = {
  'packages/ui/src/components/anchored-drawer/index.tsx': 'internal motion primitive',
  'packages/ui/src/components/avatar/avatar.types.ts': 'internal BrandAvatar composition',
  'packages/ui/src/components/background-press/background-press.types.ts':
    'internal selection press wrapper',
  'packages/ui/src/components/chip/index.tsx': 'internal file-collection chip composition',
  'packages/ui/src/components/composer/components/morph-menu/morph-menu.types.ts':
    'internal morph menu styling',
  'packages/ui/src/components/composer/composer.types.ts':
    'internal effort-picker/input composition',
  'packages/ui/src/components/dialog/modal-overlay/index.tsx': 'internal modal overlay container',
  'packages/ui/src/components/disclosure/disclosure-content/index.tsx':
    'internal attachment-tray composition',
  'packages/ui/src/components/input/input.types.ts':
    'internal form/agent-creation input composition',
  'packages/ui/src/components/loading/spinner/spinner.types.ts':
    'internal transcript/search spinner layout',
  'packages/ui/src/components/menu/menu.types.ts': 'internal context-menu trigger pressable',
  'packages/ui/src/components/morph-slot/index.tsx': 'internal recording-control slot sizing',
  'packages/ui/src/components/progressive-blur/progressive-blur.types.ts':
    'internal dock/drawer blur targets',
  'packages/ui/src/components/radio-group/radio-group.types.ts':
    'internal theme-choices grid layout',
  'packages/ui/src/components/rolling-number/index.tsx': 'Storybook showcase sizing',
  'packages/ui/src/components/scroll-shadow/index.tsx': 'internal gallery grid wrapper',
  'packages/ui/src/components/search-field/search-field.types.ts': 'internal search-panel layout',
  'packages/ui/src/components/section/section.types.ts':
    'internal long-text/audio-options content layout',
  'packages/ui/src/components/select-field/index.tsx': 'internal analytics report header layout',
  'packages/ui/src/components/selection-indicator/index.tsx': 'internal first-use/picker layout',
  'packages/ui/src/components/shimmer-text/index.tsx': 'internal shimmer text primitive',
  'packages/ui/src/components/skeleton/index.tsx': 'internal placeholder/indicator sizing',
  'packages/ui/src/components/sortable/sortable.types.ts': 'internal directory-list chrome layout',
  'packages/ui/src/components/surface/surface.types.ts':
    'internal chrome/glass primitive composition',
  'packages/ui/src/components/tactile-pressable/index.tsx':
    'internal tactile press primitive composition',
  'packages/ui/src/components/text-animation/index.tsx': 'internal effort-picker text layout',
  'packages/ui/src/components/toolbar/toolbar.types.ts': 'internal header action icon sizing',
  'packages/ui/src/components/typography/glyph/index.tsx':
    'internal brand-avatar/catalog glyph layout',
  'packages/ui/src/components/typography/index.tsx': 'internal typography composition',
  'packages/ui/src/layout/card-container/card-container.types.ts':
    'internal media-workspace card layout',
  'packages/ui/src/layout/page-container/page-container.types.ts':
    'internal page/report/catalog layout',
  'packages/ui/src/layout/tab-deck/ios-tab-screen/index.tsx':
    'internal tab-deck screen base styles',
  'packages/ui/src/materials/blur-backdrop/blur-backdrop.types.ts':
    'internal blur backdrop primitive',
  'packages/ui/src/materials/edge-scrim/edge-scrim.types.ts': 'internal edge scrim primitive',
  'packages/ui/src/motion/presence/presence.types.ts': 'internal presence transition primitive',
};

const exportedPresentationPropRe =
  /^(?:className|style|[a-zA-Z]+(?:ClassName|Style)|hitSlop|entering|exiting|animatedProps)$/;
const semanticStylePropAllow = new Set(['effectStyle', 'markdownStyle', 'mosaicStyle']);
const rnBasePropTypes = new Set([
  'ViewProps',
  'TextProps',
  'PressableProps',
  'TextInputProps',
  'ScrollViewProps',
]);

async function checkGlobalCssBoundary() {
  const cssRelPath = 'src/frontend/styles/global.css';
  const cssPath = path.join(repoRoot, cssRelPath);
  const cssSource = await readFile(cssPath, 'utf8');
  const violations: string[] = [];

  for (const match of cssSource.matchAll(/@source\s+['"]([^'"]+)['"]\s*;/g)) {
    const rawTarget = match[1];
    const resolved = path.resolve(path.dirname(cssPath), rawTarget);
    if (isInside(resolved, appSourceRoot)) {
      violations.push(
        `${cssRelPath}: @source "${rawTarget}" scans product source under src/; keep Tailwind class generation scoped to packages/ui and packages/app-icons`,
      );
    }
  }

  if (violations.length > 0) {
    throw new Error(
      `[ui-boundaries] invalid global.css source boundary:\n${violations.join('\n')}`,
    );
  }
}

async function checkPublicBarrelHygiene() {
  const violations: string[] = [];
  const primaryOwners = new Map<string, string>();
  const barrelExports = new Map<string, Set<string>>();

  for (const specifier of checkedUsageBarrels) {
    const target = publicUiImports.get(specifier);
    if (!target) {
      violations.push(`missing package export ${specifier} in packages/ui/package.json`);
      continue;
    }
    const file = path.join(repoRoot, 'packages/ui', target);
    const exported = collectRuntimeExports(parseStrict(file, await readFile(file, 'utf8')));
    barrelExports.set(specifier, exported);

    if ((primaryPublicBarrels as readonly string[]).includes(specifier)) {
      for (const symbol of exported) {
        const existing = primaryOwners.get(symbol);
        if (existing) {
          violations.push(
            `duplicate public export "${symbol}" in both ${existing} and ${specifier}; keep one canonical entry point`,
          );
        } else {
          primaryOwners.set(symbol, specifier);
        }
      }
    }
  }

  // Scan all external consumers (src/, Storybook stories, .rnstorybook/) for @cherrystudio/ui/* imports.
  const consumerRoots = [
    appSourceRoot,
    path.join(repoRoot, 'packages/ui/stories'),
    path.join(repoRoot, '.rnstorybook'),
  ];
  const consumerFiles = (
    await Promise.all(consumerRoots.map((root) => listTypeScriptFiles(root)))
  ).flat();
  const externalImports = new Map<string, Set<string>>();

  for (const file of consumerFiles) {
    const source = await readFile(file, 'utf8');
    if (!source.includes('@cherrystudio/ui')) continue;
    const program = parseStrict(file, source);
    new Visitor({
      ImportDeclaration(node) {
        const mod = node.source.value;
        if (!mod.startsWith('@cherrystudio/ui')) return;
        let used = externalImports.get(mod);
        if (!used) {
          used = new Set();
          externalImports.set(mod, used);
        }
        for (const spec of node.specifiers) {
          if (spec.type === 'ImportSpecifier') {
            const name =
              spec.imported.type === 'Identifier'
                ? spec.imported.name
                : String(spec.imported.value);
            used.add(name);
          } else {
            used.add('*');
          }
        }
      },
      ExportNamedDeclaration(node) {
        const mod = node.source?.value;
        if (!mod?.startsWith('@cherrystudio/ui')) return;
        let used = externalImports.get(mod);
        if (!used) {
          used = new Set();
          externalImports.set(mod, used);
        }
        for (const spec of node.specifiers) {
          const name =
            spec.local.type === 'Identifier' ? spec.local.name : String(spec.local.value);
          used.add(name);
        }
      },
    }).visit(program);
  }

  const usedContractExemptions = new Set<string>();
  for (const [specifier, exported] of barrelExports) {
    const used = externalImports.get(specifier);
    if (used?.has('*')) continue;
    for (const symbol of exported) {
      if (used?.has(symbol)) continue;
      if (contractOnlyPublicExports[specifier]?.[symbol]) {
        usedContractExemptions.add(`${specifier}:${symbol}`);
        continue;
      }
      violations.push(
        `unused public export "${symbol}" in ${specifier}; keep internal-only symbols unexported from public barrels or remove dead exports`,
      );
    }
  }

  for (const [specifier, entries] of Object.entries(contractOnlyPublicExports)) {
    for (const symbol of Object.keys(entries)) {
      if (!usedContractExemptions.has(`${specifier}:${symbol}`)) {
        violations.push(
          `stale contractOnlyPublicExports entry ${specifier}:${symbol}; remove it now that the symbol is externally used or gone`,
        );
      }
    }
  }

  if (violations.length > 0) {
    throw new Error(`[ui-boundaries] public barrel hygiene violations:\n${violations.join('\n')}`);
  }
}

function checkTypeRefForPresentation(
  nameNode: TSTypeName | Expression | null | undefined,
  typeArgs: TSTypeParameterInstantiation | null | undefined,
  source: string,
  hits: Set<string>,
) {
  const name = nameNode?.type === 'Identifier' ? nameNode.name : '';
  if (rnBasePropTypes.has(name)) {
    hits.add(`extends ${name}`);
    return;
  }
  if (name === 'Omit' && typeArgs && typeArgs.params.length >= 2) {
    const base = typeArgs.params[0];
    const baseName =
      base?.type === 'TSTypeReference' && base.typeName.type === 'Identifier'
        ? base.typeName.name
        : '';
    if (rnBasePropTypes.has(baseName)) {
      const omittedText = source.slice(typeArgs.params[1].start, typeArgs.params[1].end);
      const omitsClass = /['"]className['"]/.test(omittedText);
      const omitsStyle = /['"]style['"]/.test(omittedText);
      if (!omitsClass || !omitsStyle) {
        hits.add(`Omit<${baseName}, ...> without omitting className and style`);
      }
    }
  }
}

function inspectTypeExprForPresentation(
  expr: TSType | null | undefined,
  source: string,
  hits: Set<string>,
) {
  if (!expr) return;
  if (expr.type === 'TSTypeLiteral') {
    for (const member of expr.members) {
      if (member.type !== 'TSPropertySignature' || member.computed) continue;
      const key =
        member.key.type === 'Identifier'
          ? member.key.name
          : member.key.type === 'Literal'
            ? String(member.key.value)
            : '';
      if (exportedPresentationPropRe.test(key) && !semanticStylePropAllow.has(key)) {
        hits.add(key);
      }
    }
  } else if (expr.type === 'TSIntersectionType' || expr.type === 'TSUnionType') {
    for (const part of expr.types) inspectTypeExprForPresentation(part, source, hits);
  } else if (expr.type === 'TSParenthesizedType') {
    inspectTypeExprForPresentation(expr.typeAnnotation, source, hits);
  } else if (expr.type === 'TSTypeReference') {
    checkTypeRefForPresentation(expr.typeName, expr.typeArguments, source, hits);
  }
}

function inspectExportedPropsNode(
  node: TSInterfaceDeclaration | TSTypeAliasDeclaration,
  source: string,
  hits: Set<string>,
) {
  if (node.type === 'TSInterfaceDeclaration') {
    for (const heritage of node.extends ?? []) {
      checkTypeRefForPresentation(heritage.expression, heritage.typeArguments, source, hits);
    }
    for (const member of node.body.body) {
      if (member.type !== 'TSPropertySignature' || member.computed) continue;
      const key =
        member.key.type === 'Identifier'
          ? member.key.name
          : member.key.type === 'Literal'
            ? String(member.key.value)
            : '';
      if (exportedPresentationPropRe.test(key) && !semanticStylePropAllow.has(key)) {
        hits.add(key);
      }
    }
  } else {
    inspectTypeExprForPresentation(node.typeAnnotation, source, hits);
  }
}

async function checkPublicPresentationProps(targets?: string[]) {
  const scopeRoots = ['components', 'layout', 'materials', 'motion'].map((dir) =>
    path.join(uiSourceRoot, dir),
  );
  const files = targets
    ? targets.filter((file) => scopeRoots.some((root) => isInside(file, root)))
    : (await Promise.all(scopeRoots.map((root) => listTypeScriptFiles(root)))).flat();
  const violations: string[] = [];
  const usedAllowlist = new Set<string>();

  for (const file of files) {
    const relativePath = path.relative(repoRoot, file).split(path.sep).join('/');
    if (isTestFile(relativePath)) continue;
    // Private platform adapters (*-control / *-frame) are never public product contracts.
    if (
      /-(?:control|frame)(?:\.(?:ios|android|types))?\.tsx?$/.test(relativePath) ||
      /\/[^/]+-(?:control|frame)\//.test(relativePath)
    ) {
      continue;
    }

    const source = await readFile(file, 'utf8');
    const program = parseStrict(file, source);
    const hits = new Set<string>();

    for (const stmt of program.body) {
      if (stmt.type !== 'ExportNamedDeclaration' || !stmt.declaration) continue;
      const decl = stmt.declaration;
      if (
        (decl.type === 'TSInterfaceDeclaration' || decl.type === 'TSTypeAliasDeclaration') &&
        decl.id.name.endsWith('Props')
      ) {
        inspectExportedPropsNode(decl, source, hits);
      }
    }

    if (hits.size > 0) {
      if (relativePath in internalCompositionPropAllowlist) {
        usedAllowlist.add(relativePath);
      } else {
        violations.push(
          `${relativePath} exports *Props with presentation props (${[...hits].sort().join(', ')}); expose semantic props instead of className/style/RN base props`,
        );
      }
    }
  }

  for (const relativePath of Object.keys(internalCompositionPropAllowlist)) {
    const absPath = path.join(repoRoot, relativePath);
    if (targets && !files.includes(absPath)) continue;
    if (!usedAllowlist.has(relativePath)) {
      violations.push(
        `stale internalCompositionPropAllowlist entry ${relativePath}; remove it now that the file no longer exposes presentation props`,
      );
    }
  }

  if (violations.length > 0) {
    throw new Error(
      `[ui-boundaries] exported CherryUI *Props expose presentation props:\n${violations.join('\n')}`,
    );
  }
}

async function checkUiCapabilities() {
  const docPath = 'docs/references/ui-capabilities.md';
  const sections = (await readFile(path.join(repoRoot, docPath), 'utf8')).split(/^## /m);
  const violations: string[] = [];

  for (const [heading, subpath] of [
    ['Components', 'components'],
    ['Charts', 'charts'],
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
    const exported = collectRuntimeExports(parseStrict(file, await readFile(file, 'utf8')));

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
    const appTs = app.filter((file) => /\.tsx?$/.test(file));
    if (appTs.length) await checkAppImports(appTs);
    if (app.some((file) => file.endsWith(path.join('src/frontend/styles/global.css')))) {
      await checkGlobalCssBoundary();
    }
    if (ui.length) {
      await checkPrivateAdapters(ui);
      await checkPublicPresentationProps(ui);
      const barrelPaths = new Set(
        checkedUsageBarrels
          .map((spec) => publicUiImports.get(spec))
          .filter((target): target is string => Boolean(target))
          .map((target) => path.join(repoRoot, 'packages/ui', target)),
      );
      if (ui.some((file) => barrelPaths.has(file))) {
        await checkPublicBarrelHygiene();
        await checkUiCapabilities();
      }
    }
  } else {
    await checkAppImports();
    await checkPrivateAdapters();
    await checkGlobalCssBoundary();
    await checkPublicBarrelHygiene();
    await checkPublicPresentationProps();
    await checkUiCapabilities();
  }
  process.stdout.write('UI platform boundaries are current.\n');
}

void main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
  process.exitCode = 1;
});
