import path from 'node:path';

import type { OxlintOverride } from 'oxlint';

import {
  cherryUiKeyboardLayoutPrimitives,
  cherryUiLayoutClipPrimitives,
} from './motionExemptions.ts';

export const appSourceFiles = ['src/**/*.{ts,tsx}'];
export const uiPackageFiles = ['packages/ui/src/**/*.{ts,tsx}'];
const uiIgnores = ['**/__tests__/**', '**/*.test.{ts,tsx}', 'packages/ui/stories/**'];

const productOnlyRules = new Set([
  'no-presentation-props',
  'no-icon-presentation-props',
  'no-manual-press-scale',
  'no-arbitrary-spacing-radius',
  'no-static-inline-style',
  'no-input-color-overrides',
]);

const namespaces: Record<string, readonly string[]> = {
  'cherry-motion': [
    'no-inline-motion-config',
    'require-reduce-motion',
    'no-layout-animated-style',
    'no-keyboard-layout-animated-style',
    'no-manual-press-scale',
  ],
  'cherry-reanimated': ['no-native-deps-array'],
  'cherry-haptics': ['no-press-in-trigger'],
  'cherry-ui': [
    'no-presentation-props',
    'no-icon-presentation-props',
    'no-input-color-overrides',
    'no-arbitrary-spacing-radius',
    'no-arbitrary-pixel-size',
    'no-static-inline-style',
    'no-raw-black-white',
    'no-numeric-border-radius',
    'no-numeric-font-weight',
    'no-identical-ternary-style',
    'no-square-press-background',
    'no-flattenable-rounded-view',
  ],
};

export function uiRuleOverrides(files: string[]): OxlintOverride[] {
  const isProduct = files.every((file) => file.startsWith('src/'));
  const frontendOnlyFiles = isProduct
    ? ['src/app/**/*.{ts,tsx}', 'src/frontend/**/*.{ts,tsx}']
    : files;
  return Object.entries(namespaces).flatMap(([namespace, names]) =>
    names
      .filter((name) => isProduct || !productOnlyRules.has(name))
      .map((name): OxlintOverride => ({
        files:
          namespace === 'cherry-ui' &&
          !productOnlyRules.has(name) &&
          !['no-raw-black-white', 'no-arbitrary-pixel-size'].includes(name)
            ? frontendOnlyFiles
            : files,
        excludeFiles:
          !isProduct && name === 'no-layout-animated-style'
            ? [...uiIgnores, ...cherryUiLayoutClipPrimitives]
            : !isProduct && name === 'no-keyboard-layout-animated-style'
              ? [...uiIgnores, ...cherryUiKeyboardLayoutPrimitives]
              : uiIgnores,
        rules: { [`${namespace}/${name}`]: 'error' },
      })),
  );
}

type RestrictedImportPath = {
  name: string;
  importNames?: string[];
  allowTypeImports?: boolean;
  message: string;
};

type RestrictedImportPattern = {
  group?: string[];
  regex?: string;
  message: string;
};

const touchableImports = ['TouchableOpacity', 'TouchableHighlight', 'TouchableWithoutFeedback'];
const sharedUiImportRestrictions: RestrictedImportPath[] = [
  {
    name: 'react-native',
    importNames: ['Animated', ...touchableImports],
    message:
      "Use Button or TactilePressable from '@cherrystudio/ui/components'. Implement animations and gestures inside CherryUI.",
  },
  {
    name: 'react-native-gesture-handler',
    importNames: touchableImports,
    message:
      "Use TactilePressable or Button from '@cherrystudio/ui/components'. Keep custom gestures inside CherryUI.",
  },
];

const productUiReplacements: Record<string, string> = {
  View: "Compose ContentStack, Inline or a page layout from '@cherrystudio/ui/layout'.",
  Text: 'Use Typography or the label slot of the owning CherryUI component.',
  Pressable:
    "Use Button, TactilePressable or a gesture-aware action from '@cherrystudio/ui/components'.",
  ScrollView: 'Use a CherryUI page, list or scroll container.',
  FlatList: "Use Catalog, DirectoryList or Gallery from '@cherrystudio/ui/components'.",
  SectionList: "Use DirectoryList from '@cherrystudio/ui/components' for grouped data.",
  StyleSheet: 'Define presentation in packages/ui and pass semantic options to the component.',
  KeyboardAvoidingView:
    "Use KeyboardForm or a keyboard-aware layout from '@cherrystudio/ui/layout'.",
  ImageBackground: "Use a media surface with Image from '@cherrystudio/ui/components'.",
  RefreshControl: 'Use the refresh callback of the owning CherryUI list.',
  StatusBar: 'Use SurfaceStatusBar for the active page.',
  TouchableNativeFeedback: "Use Button or TactilePressable from '@cherrystudio/ui/components'.",
  SafeAreaView: 'Use the host safe-area measurements with a CherryUI layout.',
  Button: "Use Button from '@cherrystudio/ui/components'.",
  Image: "Use Image from '@cherrystudio/ui/components'.",
  Switch: "Use Switch or Section.SwitchItem from '@cherrystudio/ui/components'.",
  Alert: "Use useAlert() or Alert from '@cherrystudio/ui/components'.",
  ActivityIndicator: "Use Spinner from '@cherrystudio/ui/components'.",
  TextInput:
    "Use Input (with variant='bare' or multilineMode='autoGrow'|'fill' when needed) or SearchField from '@cherrystudio/ui/components'.",
  Modal:
    "Use navigation screens, Dialog, or BottomSheet from '@cherrystudio/ui/components' instead of raw react-native Modal.",
};

const productUiImportRestrictions: RestrictedImportPath[] = [
  ...[
    'uniwind',
    '@legendapp/list',
    'react-native-svg',
    'react-native-webview',
    'expo-status-bar',
    'react-native-worklets',
    'react-native-gesture-handler/ReanimatedSwipeable',
    '@legendapp/list/react-native',
    '@legendapp/list/section-list',
    '@shopify/flash-list',
  ].map((name) => ({
    name,
    allowTypeImports: true,
    message:
      'Use the corresponding CherryUI component. Native renderers and visual effects belong in packages/ui.',
  })),
  {
    name: '@cherrystudio/ui',
    message:
      'The CherryUI root entry is retired. Import from an explicit subpath such as @cherrystudio/ui/components, /layout, /materials, or /shell.',
  },
  {
    name: '@cherrystudio/ui/utils',
    importNames: [
      'cn',
      'useThemeColor',
      'createTypographyCSSVariables',
      'resolveTypographyScale',
      'splitTextBlocks',
    ],
    message:
      'Keep class composition, theme colors, and typography scales in packages/ui. Pass a semantic option or slot.',
  },
  {
    name: '@cherrystudio/ui/layout',
    importNames: [
      'layoutSpacing',
      'layoutWidths',
      'PAGE_GUTTER_CLASSES',
      'CARD_PADDING_CLASSES',
      'CONTENT_WIDTH_CLASSES',
      'SHEET_GEOMETRY',
      'SHEET_SURFACE_STYLE',
      'computeKeyboardLift',
      'KEYBOARD_CLEARANCE_GAP',
      'useFullScreenLayer',
      'useIsFullScreenLayerPresented',
      'MessageListLiveTailProvider',
    ],
    message:
      'Use semantic CherryUI layout containers (ContentStack, Inline, PageContainer, CardContainer) instead of low-level spacing/class maps in product code.',
  },
  {
    name: '@cherrystudio/ui/motion',
    importNames: [
      'duration',
      'easing',
      'spring',
      'ambientMotion',
      'gestureMotion',
      'glassMotion',
      'pressMotion',
      'shimmerTextMotion',
      'fadeEnter',
      'fadeFastEnter',
      'fadeExit',
      'rowLayoutTransition',
      'Presence',
      'useBreathingOpacity',
    ],
    message:
      'Low-level Reanimated motion tokens and presets belong in packages/ui. Use semantic CherryUI motion components (MorphSlot) or hooks.',
  },
  {
    name: '@cherrystudio/ui/materials',
    importNames: [
      'BlurBackdrop',
      'BlurTargetView',
      'EdgeScrim',
      'getSidebarSurface',
      'useGlassCapabilities',
      'useLiveReducedTransparency',
    ],
    message:
      'Low-level material primitives belong in packages/ui. Use Surface, ProgressiveBlur, EdgeGuard, or TranscriptEdges from @cherrystudio/ui/materials.',
  },
  {
    name: 'react-native-reanimated',
    allowTypeImports: true,
    message:
      "Use CherryUI motion components and hooks. Replace useReducedMotion with useLiveReducedMotion or useAmbientMotion from '@cherrystudio/ui/motion-preferences'.",
  },
  {
    name: 'react-native-gesture-handler',
    importNames: [
      'Gesture',
      'GestureDetector',
      'ScrollView',
      'Swipeable',
      'ReanimatedSwipeable',
      'DrawerLayout',
    ],
    allowTypeImports: true,
    message: 'Keep drag, scroll and swipe behavior with the owning CherryUI component.',
  },
  ...Object.entries(productUiReplacements).map(([name, message]) => ({
    name: 'react-native',
    importNames: [name],
    message,
  })),
  {
    name: 'react-native-safe-area-context',
    importNames: ['SafeAreaView'],
    message: productUiReplacements.SafeAreaView,
  },
  {
    name: 'expo-image',
    importNames: ['ImageProps', 'ImageSource'],
    message: "Import ImageProps and ImageSource from '@cherrystudio/ui/components'.",
  },
  {
    name: 'expo-blur',
    message:
      "Use Surface or ProgressiveBlur from '@cherrystudio/ui/materials', or keep BlurBackdrop inside packages/ui.",
  },
  {
    name: 'expo-linear-gradient',
    message:
      "Keep gradients and EdgeScrim inside packages/ui; use Surface, EdgeGuard, or TranscriptEdges from '@cherrystudio/ui/materials'.",
  },
  ...['Switch', 'TextInput', 'FlatList', 'SectionList'].map((name) => ({
    name: 'react-native-gesture-handler',
    importNames: [name],
    message: productUiReplacements[name],
  })),
];

type SymbolImportRestriction = {
  packageName: string;
  importName: string;
  includeTests?: boolean;
  exemptFiles: readonly string[];
  message: string;
};

const symbolImportRestrictions: SymbolImportRestriction[] = [
  {
    packageName: 'react-native',
    importName: 'PanResponder',
    exemptFiles: [],
    message: 'Use React Native Gesture Handler or Reanimated instead of PanResponder.',
  },
  {
    packageName: 'react-native-reanimated',
    importName: 'Easing',
    exemptFiles: ['packages/ui/src/motion/tokens.ts'],
    message:
      'Use easing tokens from packages/ui/src/motion/tokens inside packages/ui, or CherryUI motion components in product code.',
  },
  {
    packageName: 'react-native-reanimated',
    importName: 'runOnJS',
    exemptFiles: [],
    message: 'Use scheduleOnRN from react-native-worklets.',
  },
  {
    packageName: 'react-native-reanimated',
    importName: 'useReducedMotion',
    exemptFiles: ['packages/ui/src/motion-preferences.ts'],
    message:
      "Use useLiveReducedMotion or useAmbientMotion from '@cherrystudio/ui/motion-preferences'.",
  },
  {
    packageName: 'expo-glass-effect',
    importName: 'isLiquidGlassAvailable',
    exemptFiles: ['packages/ui/src/materials/glass-capability.ts'],
    message:
      "Use supportsLiquidGlass from '@cherrystudio/ui/materials' (or useGlassCapabilities inside packages/ui) instead of probing expo-glass-effect directly.",
  },
  {
    packageName: 'expo-glass-effect',
    importName: 'isGlassEffectAPIAvailable',
    exemptFiles: ['packages/ui/src/materials/glass-capability.ts'],
    message:
      "Use supportsLiquidGlass from '@cherrystudio/ui/materials' (or useGlassCapabilities inside packages/ui) instead of probing expo-glass-effect directly.",
  },
];

const productSymbolImportRestrictions: SymbolImportRestriction[] = [
  {
    packageName: 'react-native-gesture-handler',
    importName: 'Pressable',
    includeTests: true,
    exemptFiles: [],
    message:
      'Use Button or TactilePressable from @cherrystudio/ui/components. Inside the sidebar use Drawer.Button.',
  },
  {
    packageName: 'expo-image',
    importName: 'Image',
    // The preview decoder uses Image.loadAsync to validate image bytes without rendering.
    exemptFiles: ['src/backend/services/file/preview/index.ts'],
    message: productUiReplacements.Image,
  },
];

export function uiImportOverrides({
  files,
  paths = [],
  patterns = [],
}: {
  files: string[];
  paths?: RestrictedImportPath[];
  patterns?: RestrictedImportPattern[];
}): OxlintOverride[] {
  const isProduct = files.every((file) => file.startsWith('src/'));
  const scopePrefix = isProduct ? 'src/' : 'packages/ui/src/';
  const productPaths = isProduct ? productUiImportRestrictions : [];
  const symbols = isProduct
    ? // All Reanimated values are restricted in product code. Keep token-specific guidance inside UI.
      [
        ...symbolImportRestrictions.filter(
          ({ packageName }) => packageName !== 'react-native-reanimated',
        ),
        ...productSymbolImportRestrictions,
      ]
    : symbolImportRestrictions;

  // Later overrides replace matching rule options. Every override spells out its scope's full policy.
  function overrideBlock(
    matchingFiles: string[],
    exemptFile?: string,
    base = false,
  ): OxlintOverride {
    const symbolPaths: RestrictedImportPath[] = symbols
      .filter(
        ({ exemptFiles, includeTests }) =>
          (!base || includeTests) && (!exemptFile || !exemptFiles.includes(exemptFile)),
      )
      .map(({ packageName, importName, message }) => ({
        name: packageName,
        importNames: [importName],
        message,
      }));
    const entry: OxlintOverride = {
      files: matchingFiles,
      rules: {
        'no-restricted-imports': [
          'error',
          {
            paths: base
              ? [...paths, ...symbolPaths]
              : [...paths, ...sharedUiImportRestrictions, ...productPaths, ...symbolPaths],
            patterns,
          },
        ],
      },
    };
    if (!base) entry.excludeFiles = uiIgnores;
    return entry;
  }

  const exemptFiles = new Set(
    symbols
      .flatMap(({ exemptFiles }) => exemptFiles)
      .filter(
        (file) =>
          file.startsWith(scopePrefix) &&
          files.some((pattern) => path.posix.matchesGlob(file, pattern)),
      ),
  );
  return [
    // The base app policy also covers test files, which skip visual guardrails.
    ...(isProduct ? [overrideBlock(files, undefined, true)] : []),
    overrideBlock(files),
    ...Array.from(exemptFiles, (file) => overrideBlock([file], file)),
  ];
}
