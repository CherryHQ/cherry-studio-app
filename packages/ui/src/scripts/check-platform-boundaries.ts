import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import {
  type Expression,
  type ParamPattern,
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
const uiStoriesRoot = path.join(repoRoot, 'packages/ui/stories');
const storybookRoot = path.join(repoRoot, '.rnstorybook');
const appIconsSourceRoot = path.join(repoRoot, 'packages/app-icons/src');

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

      if (specifier === '@ui' || specifier.startsWith('@ui/')) {
        violations.push(
          `${relativePath}:${line} imports package-internal UI alias ${specifier}; use a public @cherrystudio/ui/* export`,
        );
      } else if (specifier === '@cherrystudio/ui') {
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
          `${relativePath}:${line} imports ${specifier}; use supportsLiquidGlass or Surface from '@cherrystudio/ui/materials' (or package-internal useGlassCapabilities)`,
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
      if (!specifier.startsWith('.') && !specifier.startsWith('@ui/')) continue;

      const reexportStem = normalizeModuleStem(
        specifier.startsWith('@ui/')
          ? path.resolve(uiSourceRoot, specifier.slice(4))
          : path.resolve(path.dirname(file), specifier),
      );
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
 * Shrink-only allowlist of CherryUI modules whose exported `*Props` or inline component parameters
 * intentionally accept specific presentation props (`className`, `style`, `hitSlop`, etc.) for
 * package-internal composition. Keyed by `file -> typeOrComponent -> allowedProps` so new
 * presentation props on any type (even in an allowlisted file) fail, and stale entries fail.
 */
const internalCompositionPropAllowlist: Record<string, Record<string, readonly string[]>> = {
  'packages/ui/src/components/anchored-drawer/index.tsx': {
    AnchoredDrawerProps: ['className', 'contentClassName'],
  },
  'packages/ui/src/components/avatar/avatar.types.ts': {
    AvatarBadgeProps: ['className', 'extends ViewProps'],
    AvatarFallbackProps: ['Omit<ViewProps> missing className, style, hitSlop', 'className'],
    AvatarImageProps: ['style'],
    AvatarProps: ['Omit<ViewProps> missing className, style, hitSlop', 'className'],
  },
  'packages/ui/src/components/background-press/background-press.types.ts': {
    BackgroundPressAdapterProps: ['extends ViewProps'],
    BackgroundPressAreaProps: ['extends ViewProps'],
  },
  'packages/ui/src/components/background-press/index.tsx': {
    'BackgroundPressExclusion(inline)': ['extends ViewProps'],
  },
  'packages/ui/src/components/background-preview/index.tsx': {
    'PreviewCanvas(inline)': ['className'],
  },
  'packages/ui/src/components/bottom-sheet/keyboard-sheet-layout/index.tsx': {
    'KeyboardSheetLayout(inline)': ['style'],
  },
  'packages/ui/src/components/button/button-root/index.tsx': {
    ButtonProps: ['Omit<PressableProps> missing hitSlop'],
  },
  'packages/ui/src/components/chip/index.tsx': {
    ChipLabelProps: ['className', 'extends TextProps'],
    ChipSelectableProps: ['Omit<PressableProps> missing className, style, hitSlop', 'className'],
  },
  'packages/ui/src/components/composer/components/morph-menu/morph-menu.types.ts': {
    MorphMenuProps: ['style'],
  },
  'packages/ui/src/components/composer/composer.types.ts': {
    ComposerActionProps: ['className', 'style'],
    ComposerInputProps: ['style'],
  },
  'packages/ui/src/components/dialog/modal-overlay/index.tsx': {
    ModalOverlayProps: ['contentClassName'],
  },
  'packages/ui/src/components/disclosure/disclosure-chevron/index.tsx': {
    'DisclosureChevron(inline)': ['className'],
  },
  'packages/ui/src/components/disclosure/disclosure-content/index.tsx': {
    DisclosureContentProps: ['contentClassName', 'style'],
  },
  'packages/ui/src/components/drawer/branch-viewport/index.tsx': {
    'DrawerBranchScrollView(inline)': ['contentContainerStyle', 'style'],
  },
  'packages/ui/src/components/drawer/pressable/index.tsx': {
    'DrawerPressable(inline)': ['Omit<PressableProps> missing hitSlop'],
  },
  'packages/ui/src/components/first-use/controls/index.tsx': {
    'OnboardingField(inline)': ['Omit<TextInputProps> missing className, style'],
  },
  'packages/ui/src/components/input/input.types.ts': {
    InputPasswordProps: ['Omit<TextInputProps> missing className', 'style'],
    InputProps: ['Omit<TextInputProps> missing className', 'style'],
    InputTextProps: ['Omit<TextInputProps> missing className', 'style'],
  },
  'packages/ui/src/components/loading/spinner/spinner.types.ts': {
    SpinnerProps: ['Omit<ViewProps> missing className, style, hitSlop', 'className'],
  },
  'packages/ui/src/components/locked/locked-mark/index.tsx': {
    'LockedMark(inline)': ['className'],
  },
  'packages/ui/src/components/menu/anchored-trigger/index.tsx': {
    'AnchoredTrigger(inline)': ['hitSlop'],
  },
  'packages/ui/src/components/menu/context-menu/context-menu-exclusion/index.tsx': {
    'ContextMenuExclusion(inline)': ['extends ViewProps'],
  },
  'packages/ui/src/components/menu/menu-panel/index.tsx': {
    'MenuPanel(inline)': ['contentStyle', 'surfaceClassName'],
  },
  'packages/ui/src/components/menu/menu-surface/index.tsx': {
    'MenuSurface(inline)': ['className', 'contentStyle', 'style', 'tintClassName'],
  },
  'packages/ui/src/components/menu/menu.types.ts': {
    ContextMenuTriggerProps: ['Omit<ViewProps> missing className, hitSlop', 'style'],
  },
  'packages/ui/src/components/message-part/components/message-part-collapsible/index.tsx': {
    'MessagePartCollapsible(inline)': ['className'],
  },
  'packages/ui/src/components/morph-slot/index.tsx': {
    MorphSlotProps: ['className', 'style'],
  },
  'packages/ui/src/components/navigation-dock/tab-strip/index.tsx': {
    'NavDragStatusPill(inline)': ['containerClassName', 'style'],
  },
  'packages/ui/src/components/progressive-blur/progressive-blur.types.ts': {
    ProgressiveBlurEdgeContainerProps: ['className', 'style'],
    ProgressiveBlurProps: ['style'],
    ProgressiveBlurTargetProps: ['className', 'style'],
  },
  'packages/ui/src/components/radio-group/radio-group.types.ts': {
    RadioGroupItemProps: ['className', 'hitSlop', 'style'],
    RadioGroupProps: ['className', 'style'],
  },
  'packages/ui/src/components/rolling-number/index.tsx': {
    RollingNumberProps: ['className', 'style'],
  },
  'packages/ui/src/components/scroll-shadow/index.tsx': {
    ScrollShadowProps: ['className', 'style'],
  },
  'packages/ui/src/components/search-field/search-field.types.ts': {
    SearchFieldProps: ['style'],
  },
  'packages/ui/src/components/section/section.types.ts': {
    SectionProps: ['contentClassName'],
  },
  'packages/ui/src/components/select-field/index.tsx': {
    SelectFieldLabelProps: ['className', 'extends TextProps'],
    SelectFieldProps: ['Omit<PressableProps> missing className, style, hitSlop', 'className'],
    SelectFieldValueProps: ['className', 'extends ViewProps'],
    SelectFieldValueTextProps: ['className', 'extends TextProps'],
  },
  'packages/ui/src/components/selection-indicator/index.tsx': {
    SelectionIndicatorProps: ['Omit<ViewProps> missing className', 'className'],
  },
  'packages/ui/src/components/shimmer-text/index.tsx': {
    ShimmerTextProps: ['Omit<TextProps> missing className, style'],
  },
  'packages/ui/src/components/skeleton/index.tsx': {
    SkeletonProps: ['className', 'style'],
  },
  'packages/ui/src/components/sortable/sortable.types.ts': {
    SortableChromeProps: ['className'],
  },
  'packages/ui/src/components/surface/surface.types.ts': {
    SurfaceGroupProps: ['className', 'style'],
    SurfaceProps: ['className', 'style'],
  },
  'packages/ui/src/components/switch/switch-indicator/index.tsx': {
    'SwitchIndicator(inline)': ['style'],
  },
  'packages/ui/src/components/tactile-pressable/index.tsx': {
    TactilePressableProps: ['contentClassName', 'contentStyle', 'extends PressableProps'],
  },
  'packages/ui/src/components/text-animation/index.tsx': {
    TextAnimationProps: ['extends ViewProps'],
    TextAnimationRotatingProps: ['Omit<TextProps> missing style', 'className', 'textClassName'],
  },
  'packages/ui/src/components/toolbar/action/index.tsx': {
    'HeaderIconButton(inline)': ['className'],
  },
  'packages/ui/src/components/toolbar/toolbar.types.ts': {
    HeaderActionIconProps: ['className'],
  },
  'packages/ui/src/components/typography/glyph/index.tsx': {
    GlyphProps: ['className'],
  },
  'packages/ui/src/components/typography/index.tsx': {
    TypographyProps: ['className', 'extends TextProps'],
  },
  'packages/ui/src/layout/card-container/card-container.types.ts': {
    CardContainerProps: ['className', 'style'],
  },
  'packages/ui/src/layout/page-container/page-container.types.ts': {
    PageContainerProps: ['className', 'style'],
  },
  'packages/ui/src/layout/tab-deck/ios-tab-screen/index.tsx': {
    IosTabScreenProps: ['baseScreenStyle', 'scrimBaseStyle'],
  },
  'packages/ui/src/materials/blur-backdrop/blur-backdrop.types.ts': {
    BlurBackdropProps: ['className'],
  },
  'packages/ui/src/materials/edge-scrim/edge-scrim.types.ts': {
    EdgeScrimProps: ['className', 'style'],
  },
  'packages/ui/src/motion/presence/presence.types.ts': {
    PresenceProps: ['className', 'style'],
  },
};

const exportedPresentationPropRe =
  /^(?:className|style|[a-zA-Z]+(?:ClassName|Style)|hitSlop|entering|exiting|animatedProps)$/;
const semanticStylePropAllow = new Set(['effectStyle', 'markdownStyle', 'mosaicStyle']);
function isPresentationPropName(key: string): boolean {
  return (
    exportedPresentationPropRe.test(key) &&
    !/^on[A-Z]/.test(key) &&
    !semanticStylePropAllow.has(key)
  );
}
const rnBaseRequiredOmits: Record<string, readonly string[]> = {
  ViewProps: ['className', 'style', 'hitSlop'],
  PressableProps: ['className', 'style', 'hitSlop'],
  ScrollViewProps: ['className', 'style', 'hitSlop', 'contentContainerStyle'],
  TextProps: ['className', 'style'],
  TextInputProps: ['className', 'style'],
};
const rnComponentToBaseProps: Record<string, string> = {
  View: 'ViewProps',
  Pressable: 'PressableProps',
  ScrollView: 'ScrollViewProps',
  Text: 'TextProps',
  TextInput: 'TextInputProps',
};
const componentPropsHelpers = new Set([
  'ComponentProps',
  'ComponentPropsWithRef',
  'ComponentPropsWithoutRef',
]);
const wrapperTypeNames = new Set(['PropsWithChildren', 'Readonly', 'Partial', 'Required']);
const allowedGlobalCssSourceRoots = [uiSourceRoot, appIconsSourceRoot];

/** Strip CSS block comments without disturbing `/*` globs inside single- or double-quoted strings. */
function stripCssComments(source: string): string {
  let out = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (quote) {
      out += ch;
      if (ch === '\\' && i + 1 < source.length) {
        out += source[++i];
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      out += ch;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2);
      if (end === -1) break;
      i = end + 1;
      out += ' ';
      continue;
    }
    out += ch;
  }
  return out;
}

async function checkGlobalCssBoundary() {
  const cssRelPath = 'src/frontend/styles/global.css';
  const cssPath = path.join(repoRoot, cssRelPath);
  const cssSource = stripCssComments(await readFile(cssPath, 'utf8'));
  const violations: string[] = [];

  for (const match of cssSource.matchAll(/@source\s+(not\s+)?['"]([^'"]+)['"]\s*;/g)) {
    if (match[1]) continue;
    const rawTarget = match[2];
    const globIndex = rawTarget.search(/[*?[{]/);
    const staticPrefix = globIndex === -1 ? rawTarget : rawTarget.slice(0, globIndex);
    const resolved = path.resolve(path.dirname(cssPath), staticPrefix || '.');
    const insideAllowed = allowedGlobalCssSourceRoots.some((root) => isInside(resolved, root));
    const touchesApp = isInside(resolved, appSourceRoot) || isInside(appSourceRoot, resolved);
    if (!insideAllowed || touchesApp) {
      violations.push(
        `${cssRelPath}: @source "${rawTarget}" must stay inside packages/ui/src or packages/app-icons/src and never scan src/`,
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
  const consumerRoots = [appSourceRoot, uiStoriesRoot, storybookRoot];
  const consumerFiles = (
    await Promise.all(consumerRoots.map((root) => listTypeScriptFiles(root)))
  ).flat();
  const externalImports = new Map<string, Set<string>>();
  const recordUsage = (mod: string, name: string) => {
    let used = externalImports.get(mod);
    if (!used) {
      used = new Set();
      externalImports.set(mod, used);
    }
    used.add(name);
  };

  for (const file of consumerFiles) {
    const source = await readFile(file, 'utf8');
    if (!source.includes('@cherrystudio/ui') && !source.includes('@ui')) continue;
    const relPath = path.relative(repoRoot, file).split(path.sep).join('/');
    const program = parseStrict(file, source);
    const checkNoInternalAlias = (mod: string) => {
      if (mod === '@ui' || mod.startsWith('@ui/')) {
        violations.push(
          `${relPath}: avoid package-internal UI alias "${mod}" outside packages/ui/src; import from public @cherrystudio/ui/* entry points`,
        );
        return true;
      }
      return false;
    };

    new Visitor({
      ImportDeclaration(node) {
        const mod = node.source.value;
        if (checkNoInternalAlias(mod) || !mod.startsWith('@cherrystudio/ui')) return;
        for (const spec of node.specifiers) {
          if (spec.type === 'ImportSpecifier') {
            const name =
              spec.imported.type === 'Identifier'
                ? spec.imported.name
                : String(spec.imported.value);
            recordUsage(mod, name);
          } else if (spec.type === 'ImportNamespaceSpecifier') {
            violations.push(
              `${relPath}: avoid namespace import "* as ${spec.local.name}" from ${mod}; use named imports so public barrel usage stays verifiable`,
            );
          } else if (spec.type === 'ImportDefaultSpecifier') {
            recordUsage(mod, 'default');
          }
        }
      },
      ExportNamedDeclaration(node) {
        const mod = node.source?.value;
        if (!mod || checkNoInternalAlias(mod) || !mod.startsWith('@cherrystudio/ui')) return;
        for (const spec of node.specifiers) {
          const name =
            spec.local.type === 'Identifier' ? spec.local.name : String(spec.local.value);
          recordUsage(mod, name);
        }
      },
      ExportAllDeclaration(node) {
        const mod = node.source.value;
        if (checkNoInternalAlias(mod) || !mod.startsWith('@cherrystudio/ui')) return;
        violations.push(
          `${relPath}: avoid wildcard re-export from ${mod}; use named re-exports so public barrel usage stays verifiable`,
        );
      },
    }).visit(program);
  }

  const usedContractExemptions = new Set<string>();
  for (const [specifier, exported] of barrelExports) {
    const used = externalImports.get(specifier);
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

type LocalTypeDecl = TSInterfaceDeclaration | TSTypeAliasDeclaration;

function extractLiteralKeys(node: TSType | null | undefined, out = new Set<string>()): Set<string> {
  if (!node) return out;
  if (node.type === 'TSLiteralType' && node.literal.type === 'Literal') {
    if (typeof node.literal.value === 'string') out.add(node.literal.value);
  } else if (node.type === 'TSUnionType') {
    for (const part of node.types) extractLiteralKeys(part, out);
  } else if (node.type === 'TSParenthesizedType') {
    extractLiteralKeys(node.typeAnnotation, out);
  }
  return out;
}

function resolveRnBasePropsName(
  name: string,
  typeArgs: TSTypeParameterInstantiation | null | undefined,
): string | undefined {
  if (name in rnBaseRequiredOmits) return name;
  if (componentPropsHelpers.has(name) && typeArgs && typeArgs.params.length >= 1) {
    const target = typeArgs.params[0];
    if (target?.type === 'TSTypeQuery') {
      const exprName = target.exprName;
      const componentName =
        exprName.type === 'Identifier'
          ? exprName.name
          : exprName.type === 'TSQualifiedName' && exprName.right.type === 'Identifier'
            ? exprName.right.name
            : '';
      return rnComponentToBaseProps[componentName];
    }
  }
  return undefined;
}

function checkTypeRefForPresentation(
  nameNode: TSTypeName | Expression | null | undefined,
  typeArgs: TSTypeParameterInstantiation | null | undefined,
  hits: Set<string>,
  omitted: ReadonlySet<string>,
  localTypes: ReadonlyMap<string, LocalTypeDecl>,
  visitedTypes: Set<string>,
) {
  const name =
    nameNode?.type === 'Identifier'
      ? nameNode.name
      : nameNode?.type === 'TSQualifiedName' && nameNode.right.type === 'Identifier'
        ? nameNode.right.name
        : '';
  const rnBaseName = resolveRnBasePropsName(name, typeArgs);
  if (rnBaseName) {
    const requiredOmits = rnBaseRequiredOmits[rnBaseName];
    const missing = requiredOmits.filter((key) => !omitted.has(key));
    if (missing.length > 0) {
      hits.add(
        omitted.size === 0
          ? `extends ${rnBaseName}`
          : `Omit<${rnBaseName}> missing ${missing.join(', ')}`,
      );
    }
    return;
  }
  if (name === 'Omit' && typeArgs && typeArgs.params.length >= 2) {
    const nextOmitted = new Set(omitted);
    extractLiteralKeys(typeArgs.params[1], nextOmitted);
    inspectTypeExprForPresentation(typeArgs.params[0], hits, nextOmitted, localTypes, visitedTypes);
    return;
  }
  if (name === 'Pick' && typeArgs && typeArgs.params.length >= 2) {
    for (const key of extractLiteralKeys(typeArgs.params[1])) {
      if (!omitted.has(key) && isPresentationPropName(key)) {
        hits.add(key);
      }
    }
    return;
  }
  if (wrapperTypeNames.has(name) && typeArgs && typeArgs.params.length >= 1) {
    inspectTypeExprForPresentation(typeArgs.params[0], hits, omitted, localTypes, visitedTypes);
    return;
  }
  const localDecl = localTypes.get(name);
  if (localDecl && !visitedTypes.has(name)) {
    visitedTypes.add(name);
    inspectPropsDeclaration(localDecl, hits, omitted, localTypes, visitedTypes);
    visitedTypes.delete(name);
  }
}

function inspectTypeExprForPresentation(
  expr: TSType | null | undefined,
  hits: Set<string>,
  omitted: ReadonlySet<string>,
  localTypes: ReadonlyMap<string, LocalTypeDecl>,
  visitedTypes: Set<string>,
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
      if (!omitted.has(key) && isPresentationPropName(key)) {
        hits.add(key);
      }
    }
  } else if (expr.type === 'TSIntersectionType' || expr.type === 'TSUnionType') {
    for (const part of expr.types) {
      inspectTypeExprForPresentation(part, hits, omitted, localTypes, visitedTypes);
    }
  } else if (expr.type === 'TSParenthesizedType') {
    inspectTypeExprForPresentation(expr.typeAnnotation, hits, omitted, localTypes, visitedTypes);
  } else if (expr.type === 'TSTypeReference') {
    checkTypeRefForPresentation(
      expr.typeName,
      expr.typeArguments,
      hits,
      omitted,
      localTypes,
      visitedTypes,
    );
  }
}

function inspectPropsDeclaration(
  node: LocalTypeDecl,
  hits: Set<string>,
  omitted: ReadonlySet<string>,
  localTypes: ReadonlyMap<string, LocalTypeDecl>,
  visitedTypes: Set<string>,
) {
  if (node.type === 'TSInterfaceDeclaration') {
    for (const heritage of node.extends ?? []) {
      checkTypeRefForPresentation(
        heritage.expression,
        heritage.typeArguments,
        hits,
        omitted,
        localTypes,
        visitedTypes,
      );
    }
    for (const member of node.body.body) {
      if (member.type !== 'TSPropertySignature' || member.computed) continue;
      const key =
        member.key.type === 'Identifier'
          ? member.key.name
          : member.key.type === 'Literal'
            ? String(member.key.value)
            : '';
      if (!omitted.has(key) && isPresentationPropName(key)) {
        hits.add(key);
      }
    }
  } else {
    inspectTypeExprForPresentation(node.typeAnnotation, hits, omitted, localTypes, visitedTypes);
  }
}

function inspectInlineComponentParam(
  param: ParamPattern | undefined,
  hits: Set<string>,
  localTypes: ReadonlyMap<string, LocalTypeDecl>,
  exportedPropsNames: ReadonlySet<string>,
) {
  if (!param) return;
  const target = param.type === 'AssignmentPattern' ? param.left : param;
  const annotation = 'typeAnnotation' in target ? target.typeAnnotation : undefined;
  const typeAnnotation =
    annotation?.type === 'TSTypeAnnotation' ? annotation.typeAnnotation : undefined;
  if (!typeAnnotation) return;
  // Avoid double-reporting when a component parameter directly references an exported *Props type.
  if (
    typeAnnotation.type === 'TSTypeReference' &&
    typeAnnotation.typeName.type === 'Identifier' &&
    exportedPropsNames.has(typeAnnotation.typeName.name)
  ) {
    return;
  }
  inspectTypeExprForPresentation(typeAnnotation, hits, new Set(), localTypes, new Set());
}

async function collectPrivateAdapterScope(): Promise<{
  adapterStems: Set<string>;
  adapterDirs: Set<string>;
}> {
  const allUiFiles = (await listTypeScriptFiles(uiSourceRoot)).filter(
    (file) => !isTestFile(path.relative(repoRoot, file)),
  );
  const adapterStems = new Set<string>();
  const adapterDirs = new Set<string>();
  for (const file of allUiFiles) {
    const match = file.match(/^(.*-(?:control|frame))\.(?:ios|android)\.(?:ts|tsx)$/);
    if (!match) continue;
    const familyStem = match[1];
    adapterStems.add(familyStem);
    const directory = path.dirname(familyStem);
    if (path.basename(directory) === path.basename(familyStem)) {
      adapterDirs.add(directory);
    }
  }
  return { adapterStems, adapterDirs };
}

function isPrivateAdapterFile(
  file: string,
  adapterStems: ReadonlySet<string>,
  adapterDirs: ReadonlySet<string>,
): boolean {
  for (const dir of adapterDirs) {
    if (isInside(file, dir)) return true;
  }
  const normalized = file.replace(/\.(?:ios|android|types)\.tsx?$/, '').replace(/\.tsx?$/, '');
  return adapterStems.has(normalized);
}

async function checkPublicPresentationProps(targets?: string[]) {
  const scopeRoots = ['components', 'layout', 'materials', 'motion'].map((dir) =>
    path.join(uiSourceRoot, dir),
  );
  const files = targets
    ? targets.filter((file) => scopeRoots.some((root) => isInside(file, root)))
    : (await Promise.all(scopeRoots.map((root) => listTypeScriptFiles(root)))).flat();
  const { adapterStems, adapterDirs } = await collectPrivateAdapterScope();
  const violations: string[] = [];
  const usedAllowlist = new Set<string>();

  for (const file of files) {
    const relativePath = path.relative(repoRoot, file).split(path.sep).join('/');
    if (isTestFile(relativePath)) continue;
    // Skip only verified private platform adapter families (not public *-frame components like generation-frame).
    if (isPrivateAdapterFile(file, adapterStems, adapterDirs)) continue;

    const source = await readFile(file, 'utf8');
    const program = parseStrict(file, source);
    const hitsByTarget = new Map<string, Set<string>>();
    const recordHits = (targetName: string, hits: Set<string>) => {
      if (hits.size === 0) return;
      let existing = hitsByTarget.get(targetName);
      if (!existing) {
        existing = new Set();
        hitsByTarget.set(targetName, existing);
      }
      for (const hit of hits) existing.add(hit);
    };

    const localTypes = new Map<string, LocalTypeDecl>();
    const exportedPropsNames = new Set<string>();
    for (const stmt of program.body) {
      const decl = stmt.type === 'ExportNamedDeclaration' ? stmt.declaration : stmt;
      if (
        decl &&
        (decl.type === 'TSInterfaceDeclaration' || decl.type === 'TSTypeAliasDeclaration')
      ) {
        localTypes.set(decl.id.name, decl);
        if (stmt.type === 'ExportNamedDeclaration' && decl.id.name.endsWith('Props')) {
          exportedPropsNames.add(decl.id.name);
        }
      }
    }

    for (const stmt of program.body) {
      if (stmt.type !== 'ExportNamedDeclaration' || !stmt.declaration) continue;
      const decl = stmt.declaration;
      if (
        (decl.type === 'TSInterfaceDeclaration' || decl.type === 'TSTypeAliasDeclaration') &&
        decl.id.name.endsWith('Props')
      ) {
        const hits = new Set<string>();
        inspectPropsDeclaration(decl, hits, new Set(), localTypes, new Set([decl.id.name]));
        recordHits(decl.id.name, hits);
      } else if (decl.type === 'FunctionDeclaration' && decl.id && /^[A-Z]/.test(decl.id.name)) {
        const hits = new Set<string>();
        inspectInlineComponentParam(decl.params[0], hits, localTypes, exportedPropsNames);
        recordHits(`${decl.id.name}(inline)`, hits);
      } else if (decl.type === 'VariableDeclaration') {
        for (const declarator of decl.declarations) {
          if (declarator.id.type !== 'Identifier' || !/^[A-Z]/.test(declarator.id.name)) continue;
          const init = declarator.init;
          if (init?.type === 'ArrowFunctionExpression' || init?.type === 'FunctionExpression') {
            const hits = new Set<string>();
            inspectInlineComponentParam(init.params[0], hits, localTypes, exportedPropsNames);
            recordHits(`${declarator.id.name}(inline)`, hits);
          }
        }
      }
    }

    const fileAllowlist = internalCompositionPropAllowlist[relativePath];
    for (const [targetName, hits] of hitsByTarget) {
      const allowedProps = new Set(fileAllowlist?.[targetName] ?? []);
      const disallowed: string[] = [];
      for (const hit of [...hits].sort()) {
        if (allowedProps.has(hit)) {
          usedAllowlist.add(`${relativePath}::${targetName}::${hit}`);
        } else {
          disallowed.push(hit);
        }
      }
      if (disallowed.length > 0) {
        violations.push(
          `${relativePath} -> ${targetName} exposes presentation props (${disallowed.join(', ')}); expose semantic props instead of className/style/RN base props`,
        );
      }
    }
  }

  for (const [relativePath, targetsByFile] of Object.entries(internalCompositionPropAllowlist)) {
    const absPath = path.join(repoRoot, relativePath);
    if (targets && !files.includes(absPath)) continue;
    for (const [targetName, props] of Object.entries(targetsByFile)) {
      for (const prop of props) {
        if (!usedAllowlist.has(`${relativePath}::${targetName}::${prop}`)) {
          violations.push(
            `stale internalCompositionPropAllowlist entry ${relativePath} -> ${targetName}.${prop}; remove it now that the prop is no longer exposed`,
          );
        }
      }
    }
  }

  if (violations.length > 0) {
    throw new Error(
      `[ui-boundaries] exported CherryUI *Props expose presentation props:\n${violations.join('\n')}`,
    );
  }
}

const jestModuleMethods = new Set(['mock', 'doMock', 'unmock', 'requireActual', 'requireMock']);

async function checkInternalRelativeImports(targets?: string[]) {
  const files = targets
    ? targets.filter((file) => isInside(file, uiSourceRoot))
    : await listTypeScriptFiles(uiSourceRoot);
  const violations: string[] = [];

  for (const file of files) {
    const relativePath = path.relative(repoRoot, file).split(path.sep).join('/');
    const source = await readFile(file, 'utf8');
    if (!source.includes('../..')) continue;
    const program = parseStrict(file, source);
    const checkSpecifier = (line: number, specifier: string) => {
      if (specifier !== '../..' && !specifier.startsWith('../../')) return;
      const resolved = path.resolve(path.dirname(file), specifier);
      if (!isInside(resolved, uiSourceRoot) || resolved === uiSourceRoot) return;
      const target = path.relative(uiSourceRoot, resolved).split(path.sep).join('/');
      violations.push(
        `${relativePath}:${line} uses multi-level relative import "${specifier}"; use "@ui/${target}" instead`,
      );
    };

    for (const { line, specifier } of getModuleReferences(program, source)) {
      checkSpecifier(line, specifier);
    }

    new Visitor({
      CallExpression(node) {
        if (
          node.callee.type === 'MemberExpression' &&
          node.callee.object.type === 'Identifier' &&
          node.callee.object.name === 'jest' &&
          !node.callee.computed &&
          node.callee.property.type === 'Identifier' &&
          jestModuleMethods.has(node.callee.property.name)
        ) {
          const arg = node.arguments[0];
          const literal =
            arg && arg.type !== 'SpreadElement' ? staticStringLiteral(arg) : undefined;
          if (literal) checkSpecifier(lineOf(source, literal.start), literal.value);
        }
      },
    }).visit(program);
  }

  if (violations.length > 0) {
    throw new Error(
      `[ui-boundaries] multi-level relative imports inside packages/ui/src:\n${violations.join('\n')}`,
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
    const stories = targets.filter(
      (file) => isInside(file, uiStoriesRoot) || isInside(file, storybookRoot),
    );
    if (app.length + ui.length + stories.length !== targets.length) {
      throw new Error(
        'Expected source paths in src, packages/ui/src, packages/ui/stories, or .rnstorybook',
      );
    }
    const appTs = app.filter((file) => /\.tsx?$/.test(file));
    const storyTs = stories.filter((file) => /\.tsx?$/.test(file));
    if (appTs.length) await checkAppImports(appTs);
    if (app.some((file) => file.endsWith(path.join('src/frontend/styles/global.css')))) {
      await checkGlobalCssBoundary();
    }
    let barrelChanged = false;
    if (ui.length) {
      await checkPrivateAdapters(ui);
      await checkInternalRelativeImports(ui);
      await checkPublicPresentationProps(ui);
      const barrelPaths = new Set(
        checkedUsageBarrels
          .map((spec) => publicUiImports.get(spec))
          .filter((target): target is string => Boolean(target))
          .map((target) => path.join(repoRoot, 'packages/ui', target)),
      );
      barrelChanged = ui.some((file) => barrelPaths.has(file));
    }
    if (barrelChanged || appTs.length > 0 || storyTs.length > 0) {
      await checkPublicBarrelHygiene();
    }
    if (barrelChanged) {
      await checkUiCapabilities();
    }
  } else {
    await checkAppImports();
    await checkPrivateAdapters();
    await checkInternalRelativeImports();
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
