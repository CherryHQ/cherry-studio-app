const cherryUiPlugin = require('./cherryUiPlugin.cjs');

const appSourceFiles = ['src/**/*.{ts,tsx}'];
const uiPackageFiles = ['packages/ui/src/**/*.{ts,tsx}'];
const uiIgnores = ['**/__tests__/**', '**/*.test.{ts,tsx}', 'packages/ui/stories/**'];

// Only these CherryUI primitives own measured layout clips or keyboard space.
// All other package and product files retain the animated layout guard.
const cherryUiLayoutClipPrimitives = [
  'packages/ui/src/components/answer-carousel/use-reader-clip.ts',
  'packages/ui/src/components/anchored-drawer/anchored-drawer.tsx',
  'packages/ui/src/components/bottom-sheet/bottom-sheet.tsx',
  'packages/ui/src/components/composer/components/composer-dock.tsx',
  'packages/ui/src/components/composer/components/composer-editor.tsx',
  'packages/ui/src/components/composer/components/morph-menu/morph-menu.tsx',
  'packages/ui/src/components/disclosure/disclosure-content.tsx',
  'packages/ui/src/components/docked-panel/use-panel-clip.ts',
  'packages/ui/src/components/drawer/use-branch-canvas.ts',
  'packages/ui/src/components/effort-picker/use-effort-clip.ts',
  'packages/ui/src/components/image-editor/image-crop-canvas.tsx',
  'packages/ui/src/components/media-workspace/use-workspace-viewport.ts',
  'packages/ui/src/components/menu/anchored-menu-surface.tsx',
  'packages/ui/src/layout/keyboard-spacer.tsx',
];

const productOnlyRules = new Set([
  'no-manual-press-scale',
  'no-arbitrary-spacing-radius',
  'no-static-inline-style',
  'no-input-color-overrides',
]);
const namespaces = {
  'cherry-motion': [
    'no-inline-motion-config',
    'require-reduce-motion',
    'no-layout-animated-style',
    'no-manual-press-scale',
  ],
  'cherry-reanimated': ['no-native-deps-array'],
  'cherry-haptics': ['no-press-in-trigger'],
  'cherry-ui': [
    'no-input-color-overrides',
    'no-arbitrary-spacing-radius',
    'no-arbitrary-pixel-size',
    'no-static-inline-style',
    'no-raw-black-white',
    'no-numeric-border-radius',
    'no-numeric-font-weight',
    'no-identical-ternary-style',
  ],
};

function uiRuleBlocks(files) {
  const isProduct = files.every((file) => file.startsWith('src/'));
  return [
    {
      name: 'cherry-ui-guardrails',
      files,
      ignores: uiIgnores,
      plugins: Object.fromEntries(Object.keys(namespaces).map((name) => [name, cherryUiPlugin])),
    },
    ...Object.entries(namespaces).flatMap(([namespace, names]) =>
      names
        .filter((name) => isProduct || !productOnlyRules.has(name))
        .map((name) => ({
          name: `${namespace}/${name}`,
          files:
            namespace === 'cherry-ui' &&
            !productOnlyRules.has(name) &&
            !['no-raw-black-white', 'no-arbitrary-pixel-size'].includes(name)
              ? files.map((glob) => [glob, '{src/app,src/frontend,packages/ui/src}/**'])
              : files,
          ignores:
            !isProduct && name === 'no-layout-animated-style'
              ? [...uiIgnores, ...cherryUiLayoutClipPrimitives]
              : uiIgnores,
          rules: { [`${namespace}/${name}`]: 'error' },
        })),
    ),
  ];
}

const touchableImports = ['TouchableOpacity', 'TouchableHighlight', 'TouchableWithoutFeedback'];
const sharedUiImportRestrictions = [
  {
    name: 'react-native',
    importNames: ['Animated', ...touchableImports],
    message:
      "Use Reanimated for animations. Standard actions use Button and custom press surfaces use TactilePressable from '@cherrystudio/ui/components'. Use Gesture Handler for custom gestures.",
  },
  {
    name: 'react-native-gesture-handler',
    importNames: touchableImports,
    message:
      "Use TactilePressable or Button from '@cherrystudio/ui/components', or react-native Pressable with Gesture Handler gestures.",
  },
];

const productUiReplacements = {
  SafeAreaView:
    "Use useSafeAreaInsets() from 'react-native-safe-area-context' with layout classes/styles instead of SafeAreaView.",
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

const productUiImportRestrictions = [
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
    message: "Use BlurBackdrop or ProgressiveBlur from '@cherrystudio/ui/materials'.",
  },
  {
    name: 'expo-linear-gradient',
    message: "Use EdgeScrim from '@cherrystudio/ui/materials'.",
  },
  {
    name: 'react-native-gesture-handler',
    importNames: ['Switch'],
    message: productUiReplacements.Switch,
  },
  {
    name: 'react-native-gesture-handler',
    importNames: ['TextInput'],
    message: productUiReplacements.TextInput,
  },
  {
    name: 'react-native-gesture-handler',
    importNames: ['FlatList'],
    message:
      "Use LegendList from '@legendapp/list/react-native' for paginated lists or FlashList from '@shopify/flash-list' for grids in CherryUI layouts.",
  },
  {
    name: 'react-native-gesture-handler',
    importNames: ['SectionList'],
    message:
      "Use SectionList from '@legendapp/list/section-list' for grouped data in CherryUI layouts.",
  },
];

const symbolImportRestrictions = [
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
    message: 'Use easing tokens from @cherrystudio/ui/motion.',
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
];

const productSymbolImportRestrictions = [
  {
    packageName: 'react-native-gesture-handler',
    importName: 'Pressable',
    includeTests: true,
    // Sidebar targets must yield to the drawer pan in the same gesture arena.
    exemptFiles: ['src/frontend/appShell/sidebar/components/SidebarPressable.tsx'],
    message:
      'Use Button or TactilePressable from @cherrystudio/ui/components. Inside the sidebar use SidebarPressable.',
  },
  {
    packageName: 'expo-image',
    importName: 'Image',
    // The preview decoder uses Image.loadAsync to validate image bytes without rendering.
    exemptFiles: ['src/backend/services/file/filePreviewStorage.ts'],
    message: productUiReplacements.Image,
  },
  {
    packageName: 'react-native',
    importName: 'FlatList',
    exemptFiles: [],
    message:
      "Use LegendList from '@legendapp/list/react-native' for lists or FlashList from '@shopify/flash-list' for grids.",
  },
  {
    packageName: 'react-native',
    importName: 'SectionList',
    exemptFiles: [],
    message:
      "Use SectionList from '@legendapp/list/section-list' or LegendList from '@legendapp/list/react-native' for sectioned/paginated lists.",
  },
];

function uiImportBlocks({ name, files, paths = [], patterns = [] }) {
  const isProduct = files.every((file) => file.startsWith('src/'));
  const productPaths = isProduct ? productUiImportRestrictions : [];
  const symbols = isProduct
    ? [...symbolImportRestrictions, ...productSymbolImportRestrictions]
    : symbolImportRestrictions;
  // Flat config replaces rule options. Every block carries its scope's full import policy.
  function block(matchingFiles, exemptFile, base = false) {
    const symbolPaths = symbols
      .filter(
        ({ exemptFiles, includeTests }) =>
          (!base || includeTests) && !exemptFiles.includes(exemptFile),
      )
      .map(({ packageName, importName, message }) => ({
        name: packageName,
        importNames: [importName],
        message,
      }));
    return {
      name: base ? name : `${name}/ui-imports`,
      files: matchingFiles,
      ignores: base ? [] : uiIgnores,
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
  }

  const exemptFiles = new Set(symbols.flatMap(({ exemptFiles }) => exemptFiles));
  return [
    // The base app policy also covers test files, which skip visual guardrails.
    ...(isProduct ? [block(files, undefined, true)] : []),
    block(files),
    ...Array.from(exemptFiles, (file) =>
      block(
        files.map((glob) => [glob, file]),
        file,
      ),
    ),
  ];
}

module.exports = {
  appSourceFiles,
  uiPackageFiles,
  uiRuleBlocks,
  uiImportBlocks,
};
