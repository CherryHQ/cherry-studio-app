const cherryUiPlugin = require('./cherryUiPlugin.cjs');

const appSourceFiles = ['src/**/*.{ts,tsx}'];
const uiPackageFiles = ['packages/ui/src/**/*.{ts,tsx}'];
const uiIgnores = ['**/__tests__/**', '**/*.test.{ts,tsx}', 'packages/ui/stories/**'];

// Exact legacy paths and owned CherryUI layout clipping exceptions.
const legacyUiAllowlist = {
  directExpoHaptics: ['src/frontend/components/ModelPicker/components/ModelPickerFastScroller.tsx'],
  imports: {
    Easing: [
      'src/frontend/features/chat/components/ChatInput/effortSlider/utils/constants.ts',
      'src/frontend/features/drawings/templates/components/TemplateStage.tsx',
      'src/frontend/features/onboarding/components/LogoDraw/utils/constants.ts',
    ],
    PanResponder: ['packages/ui/src/components/image-editor/use-image-pan-responder.ts'],
    runOnJS: [
      'packages/ui/src/components/sortable/sortable-root.tsx',
      'src/frontend/features/onboarding/components/LogoDraw/hooks/useLogoDrawProgress.ts',
    ],
  },
  rules: {
    'no-inline-motion-config': [
      'packages/ui/src/components/bottom-tab-bar/bottom-tab-bar.ios.tsx',
      'packages/ui/src/components/composer/components/composer-editor.tsx',
      'src/frontend/appShell/navigationShell/NavTabStrip.tsx',
      'src/frontend/features/chat/voice/ChatInputPrimaryAction.tsx',
      'src/frontend/features/drawings/templates/components/TemplateStage.tsx',
      'src/frontend/hooks/useCanvasCamera.ts',
      'src/frontend/hooks/useImageZoom.ts',
    ],
    'no-layout-animated-style': [
      // Like DisclosureContent, AnchoredDrawer owns the measured layout clip in CherryUI.
      'packages/ui/src/components/anchored-drawer/anchored-drawer.tsx',
      'packages/ui/src/components/bottom-sheet/bottom-sheet.tsx',
      'packages/ui/src/components/composer/components/composer-dock.tsx',
      'packages/ui/src/components/composer/components/composer-editor.tsx',
      'packages/ui/src/components/composer/components/morph-menu/morph-menu.tsx',
      'packages/ui/src/components/disclosure/disclosure-content.tsx',
      'packages/ui/src/components/image-editor/image-crop-canvas.tsx',
      'packages/ui/src/components/menu/anchored-menu-surface.tsx',
      'src/frontend/appShell/sidebar/components/SidebarSessionBranch.tsx',
      'src/frontend/features/chat/components/ChatInput/components/ChatInputEffortOverlay.tsx',
      // The popover's height limit follows the moving dock and keyboard.
      'src/frontend/features/chat/components/ChatWorkspace/components/ChatArtifactsDrawer/ChatArtifactsDrawer.tsx',
      'src/frontend/features/chat/components/ChatWorkspace/components/ChatComposerClearance.tsx',
      'src/frontend/features/chat/components/ChatWorkspace/components/ChatTranscriptEdgeScrims.tsx',
      'src/frontend/features/chat/components/ChatWorkspace/components/ExpandedAnswer.tsx',
      'src/frontend/features/chat/components/ConversationInteractionDock/InteractionDockPrimitives.tsx',
      'src/frontend/features/paintings/components/PaintingBoardWorkspace.tsx',
      // Clip to measured height until the panel settles open or finishes closing and unmounts.
      'src/frontend/features/settings/provider/detail/components/ProviderDetailConfigPanel.tsx',
    ],
    'no-native-deps-array': [
      'packages/ui/src/components/composer/components/composer-dock.tsx',
      'packages/ui/src/components/loading/dot-matrix-base.tsx',
      'packages/ui/src/components/loading/image-generation-loader.tsx',
      'packages/ui/src/components/scroll-to-bottom-button/components/scroll-to-bottom-button.tsx',
      'packages/ui/src/components/shimmer-text/shimmer-text.tsx',
      'packages/ui/src/components/sortable/sortable-item.tsx',
      'packages/ui/src/components/sortable/sortable-root.tsx',
      'src/frontend/components/Composer/hooks/useComposerPresentation.ts',
      'src/frontend/features/chat/components/ChatWorkspace/components/ChatTranscriptEdgeScrims.tsx',
      'src/frontend/features/chat/components/ChatWorkspace/components/ChatTurnDirectory.tsx',
      'src/frontend/features/chat/components/ConversationInteractionDock/InteractionDockPrimitives.tsx',
      'src/frontend/features/onboarding/components/LogoDraw/components/LogoDrawAnimation.tsx',
      'src/frontend/features/onboarding/components/LogoDraw/hooks/useLogoDrawProgress.ts',
      'src/frontend/features/settings/provider/detail/components/ProviderDetailConfigPanel.tsx',
      'src/frontend/hooks/useCanvasCamera.ts',
    ],
    'no-numeric-border-radius': [
      'packages/ui/src/background-activity/background-activity.preview.tsx',
      'packages/ui/src/components/markdown-text/components/markdown-text.tsx',
      'packages/ui/src/components/tabs/tabs.ios.tsx',
    ],
    'no-numeric-font-weight': [
      'packages/ui/src/background-activity/background-activity.preview.tsx',
      'packages/ui/src/components/markdown-text/components/markdown-text.tsx',
    ],
    'require-reduce-motion': [
      'packages/ui/src/components/tabs/tabs.ios.tsx',
      'src/frontend/appShell/cloud/CloudAvatarRing.tsx',
      'src/frontend/appShell/navigationShell/FloatingNavDock.tsx',
      'src/frontend/appShell/navigationShell/VerticalNavRail.tsx',
      'src/frontend/features/chat/voice/slotMotion.ts',
    ],
  },
};

const namespaces = {
  'cherry-motion': ['no-inline-motion-config', 'require-reduce-motion', 'no-layout-animated-style'],
  'cherry-reanimated': ['no-native-deps-array'],
  'cherry-haptics': ['no-press-in-trigger'],
  'cherry-ui': ['no-numeric-border-radius', 'no-numeric-font-weight', 'no-identical-ternary-style'],
};

function uiRuleBlocks(files) {
  return [
    {
      name: 'cherry-ui-guardrails',
      files,
      ignores: uiIgnores,
      plugins: Object.fromEntries(Object.keys(namespaces).map((name) => [name, cherryUiPlugin])),
    },
    ...Object.entries(namespaces).flatMap(([namespace, names]) =>
      names.map((name) => ({
        name: `${namespace}/${name}`,
        files:
          namespace === 'cherry-ui'
            ? files.map((glob) => [glob, '{src/app,src/frontend,packages/ui/src}/**'])
            : files,
        ignores: [...uiIgnores, ...(legacyUiAllowlist.rules[name] ?? [])],
        rules: { [`${namespace}/${name}`]: 'error' },
      })),
    ),
  ];
}

const nativeUiRestriction = {
  name: 'react-native',
  importNames: ['Animated', 'TouchableOpacity', 'TouchableHighlight'],
  message:
    "Standard actions use Button; custom press surfaces use TactilePressable from '@cherrystudio/ui/components' (or Reanimated/Gesture Handler for custom gestures).",
};

const symbolImportRestrictions = [
  {
    packageName: 'react-native',
    importName: 'PanResponder',
    exemptFiles: legacyUiAllowlist.imports.PanResponder,
    message: 'Use React Native Gesture Handler or Reanimated instead of PanResponder.',
  },
  {
    packageName: 'react-native-reanimated',
    importName: 'Easing',
    exemptFiles: ['packages/ui/src/motion.ts', ...legacyUiAllowlist.imports.Easing],
    message: 'Use easing tokens from @cherrystudio/ui/motion.',
  },
  {
    packageName: 'react-native-reanimated',
    importName: 'runOnJS',
    exemptFiles: legacyUiAllowlist.imports.runOnJS,
    message: 'Use scheduleOnRN from react-native-worklets.',
  },
];

function uiImportBlocks({ name, files, paths = [], patterns = [] }) {
  // Flat config replaces rule options. Every block carries its scope's full import policy.
  function block(matchingFiles, exemptFile) {
    const symbolPaths = symbolImportRestrictions
      .filter(({ exemptFiles }) => !exemptFiles.includes(exemptFile))
      .map(({ packageName, importName, message }) => ({
        name: packageName,
        importNames: [importName],
        message,
      }));
    return {
      name: `${name}/ui-imports`,
      files: matchingFiles,
      ignores: uiIgnores,
      rules: {
        'no-restricted-imports': [
          'error',
          { paths: [...paths, nativeUiRestriction, ...symbolPaths], patterns },
        ],
      },
    };
  }

  const exemptFiles = new Set(symbolImportRestrictions.flatMap(({ exemptFiles }) => exemptFiles));
  return [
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
  legacyUiAllowlist,
  uiRuleBlocks,
  uiImportBlocks,
};
