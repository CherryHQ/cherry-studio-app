import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync } from 'node:fs';
import path from 'node:path';

import { REACT_COMPILER_HOT_PATHS } from './checks/reactCompiler/hotPaths.ts';
import {
  cherryUiKeyboardLayoutPrimitives,
  cherryUiLayoutClipPrimitives,
} from './oxlint/motionExemptions.ts';

export type ChangedFile = {
  path: string;
  exists: boolean;
};

export type CheckCommand = 'plan' | 'test' | 'typecheck' | 'lint' | 'all';
export type PlanMode = 'incremental' | 'full';
export type SuiteMode = 'skip' | 'incremental' | 'full';

export type ChangedChecksPlan = {
  mode: PlanMode;
  noTests: boolean;
  changedFiles: ChangedFile[];
  fullReasons: string[];
  tests: {
    aiRuntime: {
      mode: SuiteMode;
      targets: string[];
      explicitTests: string[];
    };
    app: {
      mode: SuiteMode;
      relatedTargets: string[];
      explicitTests: string[];
    };
  };
  typecheck: {
    aiRuntime: boolean;
    filePreviewWebview: boolean;
    mermaidWebview: boolean;
    app: boolean;
  };
  lint: {
    mode: SuiteMode;
    oxlintFiles: string[];
  };
  format: {
    mode: SuiteMode;
    files: string[];
  };
  specialized: {
    actionlint: boolean;
    organization: boolean;
    registries: boolean;
    migrations: boolean;
    i18n: boolean;
    uiBoundaries: boolean;
    aiRuntimeBoundaries: boolean;
    designTokens: boolean;
    appTheme: boolean;
    icons: boolean;
    docsLinks: boolean;
    features: boolean;
    skills: boolean;
  };
  outputs: {
    mode: PlanMode;
    run_test: boolean;
    run_typecheck: boolean;
    run_lint: boolean;
    run_actionlint: boolean;
    run_node_lint: boolean;
    changed_count: number;
  };
};

export type CollectChangedFilesResult = {
  files: ChangedFile[];
  fallbackFull: boolean;
  fallbackReasons: string[];
};

export type ParsedCliArgs = {
  command: CheckCommand;
  base?: string;
  head?: string;
  full: boolean;
  cache: boolean;
  noTests: boolean;
  contractsOnly: boolean;
  json: boolean;
  dryRun: boolean;
  githubOutputs: boolean;
};

export type SubprocessCommand = {
  label: string;
  command: string;
  args: string[];
  cwd?: string;
};

type NonImportMappingRule = {
  description: string;
  patchPackages?: readonly string[];
  files?: readonly string[];
  matches?: (filePath: string) => boolean;
  tests: readonly string[];
};

function matchesMappingRule(rule: NonImportMappingRule, filePath: string): boolean {
  return Boolean(rule.files?.includes(filePath) || rule.matches?.(filePath));
}

const VALID_COMMANDS = new Set<CheckCommand>(['plan', 'test', 'typecheck', 'lint', 'all']);

const IGNORED_WORKTREE_PREFIXES = ['.context/', '.local/', 'node_modules/', '.expo/'] as const;

const OXLINT_IGNORED_PREFIXES = [
  '.agents/',
  '.context/',
  '.expo/',
  '.vscode/',
  'android/',
  'ios/',
  'assets/',
  'patches/',
  'dist/',
  'web-build/',
  'packages/design-tokens/src/styles/',
  'packages/ui/src/icons-webp/general/',
  'packages/ui/src/icons-webp/models/',
  'packages/ui/src/icons-webp/providers/',
] as const;

const OXLINT_IGNORED_EXACT = new Set([
  '.rnstorybook/storybook.requires.ts',
  'packages/ui/src/icons/desktop-routing.ts',
  'src/types/uniwind-types.d.ts',
]);

const OXFMT_IGNORED_PREFIXES = [...OXLINT_IGNORED_PREFIXES, 'packages/ui/src/icons-webp/'] as const;

const OXFMT_IGNORED_EXACT = new Set([
  ...OXLINT_IGNORED_EXACT,
  'packages/design-tokens/scripts/theme-contract.ts',
]);

const JS_TS_FILE_RE = /\.(js|jsx|ts|tsx|cjs|mjs|cts|mts)$/;
const FORMATTABLE_FILE_RE = /\.(js|jsx|ts|tsx|cjs|mjs|cts|mts|json|jsonc|css)$/;
const JEST_SOURCE_OR_CONFIG_RE = /\.(ts|tsx|js|jsx|mjs|cjs|mts|cts|json)$/;
const TS_SOURCE_RE = /\.(ts|tsx|mts|cts)$/;
const TSX_OR_TS_RE = /\.tsx?$/;

const GLOBAL_BOTH_FULL_FILES = new Set(['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml']);

const APP_JEST_FULL_FILES = new Set([
  ...GLOBAL_BOTH_FULL_FILES,
  'jest.config.js',
  'jest.setup.ts',
  'babel.config.js',
  'tsconfig.json',
  'packages/ai-runtime/package.json',
  'packages/universal/package.json',
]);

const AI_RUNTIME_VITEST_FULL_FILES = new Set([
  ...GLOBAL_BOTH_FULL_FILES,
  'packages/ai-runtime/package.json',
  'packages/ai-runtime/vitest.config.mts',
  'packages/ai-runtime/tsconfig.json',
  'packages/universal/package.json',
]);

const LINT_FULL_FILES = new Set(['oxlint.config.mts', 'tsconfig.json']);
const FORMAT_FULL_FILES = new Set(['.oxfmtrc.json']);

const ROOT_JEST_RELATED_FILES = new Set([
  'app.config.ts',
  'app.json',
  'metro.config.js',
  'fingerprint.config.js',
  'oxlint.config.mts',
  'index.ts',
]);

function patchRule(packages: string[], tests: string[]): NonImportMappingRule {
  const prefixes = packages.map((name) => `patches/${name.replace('/', '__')}@`);
  return {
    description: `${packages.join(' / ')} patch`,
    patchPackages: packages,
    matches: (filePath) =>
      filePath.endsWith('.patch') && prefixes.some((prefix) => filePath.startsWith(prefix)),
    tests,
  };
}

export const NON_IMPORT_AI_RUNTIME_RULES: readonly NonImportMappingRule[] = [
  patchRule(
    ['@ai-sdk/bytedance'],
    ['packages/ai-runtime/src/provider/__tests__/bytedanceImagePatch.test.ts'],
  ),
  patchRule(
    ['@ai-sdk/google'],
    ['packages/ai-runtime/src/provider/__tests__/googleImageRoutingPatch.test.ts'],
  ),
  patchRule(
    ['@ai-sdk/openai'],
    ['packages/ai-runtime/src/provider/__tests__/openaiImageUrlPatch.test.ts'],
  ),
  patchRule(
    ['@ai-sdk/openai-compatible'],
    ['packages/ai-runtime/src/utils/__tests__/image-request-routing.test.ts'],
  ),
  patchRule(
    ['ai'],
    ['packages/ai-runtime/src/provider/custom/__tests__/dashscopeTransport.test.ts'],
  ),
];

const ANDROID_BACKGROUND_TESTS = [
  'src/backend/services/backgroundActivity/__tests__/androidBackgroundNativePatch.test.ts',
];

// Keep ordinary PRs on exact, deterministic suites. Reuse the local mappings so the
// planner and the worker cannot disagree on which contract a changed file owns.
const APP_CONTRACT_RULES: readonly NonImportMappingRule[] = [
  {
    description: 'Oxlint boundary and CherryUI config',
    matches: (filePath) =>
      filePath === 'oxlint.config.mts' ||
      (filePath.startsWith('scripts/oxlint/') && !isTestPath(filePath)),
    tests: [
      'scripts/__tests__/architectureBoundaries.test.ts',
      'scripts/__tests__/cherryUiPlugin.test.ts',
      'scripts/oxlint/__tests__/cherryUiPlugin.test.ts',
    ],
  },
  {
    description: 'SQLite migration and Drizzle schema equivalence',
    matches: (file) =>
      isMigrationInput(file) || /^src\/backend\/data\/db\/schemas\/[^/]+\.ts$/.test(file),
    tests: ['src/backend/data/db/__tests__/schemaSqlEquivalence.test.ts'],
  },
  patchRule(
    ['@legendapp/list'],
    [
      'src/frontend/components/Message/list/__tests__/legendListDragCancel.test.tsx',
      'src/frontend/components/Message/list/__tests__/legendListTailTotalSize.test.tsx',
    ],
  ),
  patchRule(
    ['react-native-keyboard-controller'],
    [
      'src/frontend/components/Message/list/__tests__/chatComposerInset.test.ts',
      'src/frontend/components/Message/list/__tests__/chatKeyboardAndroid.test.ts',
    ],
  ),
  patchRule(
    ['@openrouter/ai-sdk-provider'],
    [
      'scripts/__tests__/openRouterImagePatch.test.ts',
      'scripts/__tests__/patchReapplication.test.ts',
    ],
  ),
  patchRule(
    ['@react-native-masked-view/masked-view', 'expo', 'expo-splash-screen', 'expo-widgets'],
    [
      'scripts/__tests__/nativePlatformPatches.test.ts',
      'scripts/__tests__/patchReapplication.test.ts',
    ],
  ),
  {
    description: 'Usage provider search and selection while results are pending',
    files: [
      'src/frontend/features/aiUsage/components/AiUsageFilters/index.tsx',
      'src/frontend/components/ProviderPicker/ProviderPickerDrawer/index.tsx',
      'src/frontend/data/hooks/useDataApi.ts',
      'packages/ui/src/components/picker/index.tsx',
    ],
    tests: [
      'src/frontend/features/aiUsage/components/__tests__/AiUsageFilters.test.tsx',
      'src/frontend/data/hooks/__tests__/useDataApi.test.tsx',
      'packages/ui/src/components/picker/__tests__/picker-result.test.tsx',
    ],
  },
  {
    description: 'Module ownership and initialization order',
    matches: (file) => file.startsWith('scripts/checks/organization/'),
    tests: ['scripts/__tests__/moduleOrganization.test.ts'],
  },
  {
    description: 'Metro config',
    files: ['metro.config.js'],
    tests: [
      'scripts/__tests__/metroResolution.test.ts',
      'scripts/__tests__/metroPackageExports.test.ts',
    ],
  },
  {
    description: 'Atomic writes for bundled worklets',
    files: ['babel.config.js', 'metro.config.js'],
    tests: ['scripts/__tests__/workletPublication.test.ts'],
  },
  {
    description: 'Search loading, measurement and refresh continuity',
    files: [
      'packages/ui/src/components/search-panel/index.tsx',
      'src/frontend/features/search/AppSearchPanel/index.tsx',
      'src/frontend/features/search/SidebarSearchPanel/index.tsx',
      'src/frontend/features/search/index.tsx',
      'src/frontend/appShell/search/useAppSearchResults.ts',
      'src/frontend/appShell/sidebar/hooks/useSessionSearch.tsx',
      'packages/ui/src/utils/use-reset-scroll-on-change.ts',
    ],
    tests: [
      'packages/ui/src/components/search-panel/__tests__/search-panel.test.tsx',
      'src/frontend/features/search/__tests__/AppSearchPanel.test.tsx',
      'src/frontend/features/search/__tests__/SidebarSearchPanel.test.tsx',
      'src/frontend/appShell/search/__tests__/useAppSearchResults.test.ts',
      'src/frontend/appShell/sidebar/hooks/__tests__/useSessionSearch.test.tsx',
    ],
  },
  {
    description: 'Check selection and CI wiring',
    files: ['scripts/changedChecks.ts', '.github/workflows/pr-ci.yml'],
    tests: ['scripts/__tests__/changedChecks.test.ts'],
  },
  {
    description: 'Workspace runtime preparation and channel configuration',
    matches: (file) =>
      file === '.github/actions/prepare-workspace/action.yml' ||
      file.startsWith('scripts/runtimePlugins/') ||
      file.startsWith('plugins/withWorkspaceRunner/') ||
      file === 'modules/workspace-runner/android/build.gradle' ||
      /^scripts\/(?:prepareRuntimeBuild|verifyRuntimePackage|stageRuntimePlugins)\.ts$/.test(
        file,
      ) ||
      file === 'scripts/bundleRuntimeHost.mjs',
    tests: ['scripts/__tests__/stageRuntimePlugins.test.ts'],
  },
  {
    description: 'Branch and test build target selection and distribution',
    matches: (file) =>
      file === '.github/workflows/branch-build.yml' || file === '.github/workflows/test-build.yml',
    tests: ['scripts/__tests__/distributeBranchTest.test.ts'],
  },
  {
    description: 'iOS share extension prebuild',
    files: ['plugins/withSystemIntegration/index.js'],
    matches: (file) =>
      /^modules\/system-integration\/ios\/(?:Core|ShareExtension)\/.+\.swift$/.test(file),
    tests: ['scripts/__tests__/shareExtensionSources.test.ts'],
  },
  {
    description: 'HealthKit authorization lifecycle',
    files: ['modules/health-access/ios/HealthAccessModule.swift'],
    tests: ['modules/health-access/__tests__/authorizationPresenter.test.ts'],
  },
  patchRule(['react-native-background-actions'], ANDROID_BACKGROUND_TESTS),
  {
    description: 'Android background notifications',
    files: [
      'modules/system-integration/android/src/main/AndroidManifest.xml',
      'modules/system-integration/android/src/main/java/expo/modules/systemintegration/BackgroundTaskActions.kt',
      'modules/system-integration/android/src/main/java/expo/modules/systemintegration/BackgroundExecution.kt',
      'src/backend/services/backgroundActivity/AndroidBackgroundActivityRuntime.ts',
    ],
    tests: ANDROID_BACKGROUND_TESTS,
  },
  {
    description: 'Chat disclaimer handoff and row sizing',
    files: [
      'packages/ui/src/components/message-row/footer/index.tsx',
      'src/frontend/features/chat/components/ChatWorkspace/components/ChatMessage/index.tsx',
      'src/frontend/features/chat/components/ChatWorkspace/context/ChatMessageRowContext/index.tsx',
      'src/frontend/features/chat/components/ChatWorkspace/index.tsx',
      'src/frontend/features/chat/components/ChatWorkspace/components/ChatMessageRow/index.tsx',
      'src/frontend/components/Message/types.ts',
      'packages/ui/src/components/transcript-list/index.tsx',
      'packages/ui/src/components/transcript-list/types.ts',
      'src/frontend/components/Message/MessageList/index.tsx',
    ],
    tests: [
      'packages/ui/src/components/message-row/__tests__/footer.test.tsx',
      'src/frontend/components/Message/list/__tests__/MessageList.test.tsx',
      'src/frontend/features/chat/components/ChatWorkspace/components/__tests__/ChatMessage.test.tsx',
      'src/frontend/features/chat/components/ChatWorkspace/__tests__/ChatWorkspace.test.tsx',
      'src/frontend/features/chat/components/ChatWorkspace/context/__tests__/ChatMessageRowContext.test.tsx',
    ],
  },
  {
    description: 'Android diagnostics and audio lifecycle',
    files: [
      'modules/diagnostics/android/src/main/java/expo/modules/diagnostics/DiagnosticsModule.kt',
      'modules/voice-input/android/src/main/java/expo/modules/voiceinput/VoiceInputModule.kt',
    ],
    tests: ['scripts/__tests__/androidNativeWork.test.ts'],
  },
  {
    description: 'Painting keyboard movement and viewport placement',
    files: [
      'packages/ui/src/components/media-workspace/index.tsx',
      'packages/ui/src/components/media-workspace/use-workspace-viewport.ts',
      'packages/ui/src/layout/keyboard-movement/index.tsx',
      'src/app/_layout.tsx',
      'packages/ui/src/components/image-viewport/viewport-inset.ts',
      'packages/ui/src/components/composer/utils/composer-dock-layout.ts',
    ],
    tests: ['packages/ui/src/components/media-workspace/__tests__/use-workspace-viewport.test.tsx'],
  },
  {
    description: 'Agent runtime contracts',
    matches: (file) =>
      /^src\/backend\/ai\/agent\/runtime\/(?:runtimeSchemas|types|toolResults)\.ts$/.test(file),
    tests: ['src/backend/ai/agent/runtime/__tests__/runtimeContracts.test.ts'],
  },
  {
    description: 'BackgroundPressView native gesture mode contract',
    files: [
      'packages/ui/ios/background-press-view.swift',
      'packages/ui/android/src/main/java/com/margelo/nitro/cherrystudio/ui/background-press-view.kt',
    ],
    tests: ['packages/ui/src/components/background-press/__tests__/background-press.test.tsx'],
  },
  {
    description: 'Input focus on repeated sheet opens',
    files: [
      'packages/ui/src/components/input/use-auto-focus.ts',
      'packages/ui/src/components/input/control/index.tsx',
      'src/frontend/components/ProviderConfiguration/components/ProviderAddressSection/index.tsx',
      'src/frontend/components/ProviderConfiguration/components/ProviderValueSheet/index.tsx',
      'src/frontend/components/ProviderConfiguration/components/ProviderApiKeySheet/index.tsx',
      'src/frontend/components/ProviderConfiguration/hooks/useProviderApiKeySheet.ts',
      'src/frontend/features/settings/provider/models/components/ProviderModelSettings/index.tsx',
    ],
    tests: [
      'packages/ui/src/components/input/__tests__/use-auto-focus.test.tsx',
      'packages/ui/src/components/input/__tests__/input.test.tsx',
      'src/frontend/components/ProviderConfiguration/__tests__/ProviderEditorFocus.test.tsx',
      'src/frontend/components/ProviderConfiguration/__tests__/ProviderConfiguration.test.tsx',
      'src/frontend/components/ProviderConfiguration/__tests__/useProviderApiKeySheet.test.tsx',
      'src/frontend/features/settings/provider/models/components/ProviderModelSettings/__tests__/ProviderModelSettings.test.tsx',
    ],
  },
  {
    description: 'Composer layout, shell and keyboard motion contract',
    files: [
      'packages/ui/src/components/composer/components/composer/index.tsx',
      'packages/ui/src/components/composer/components/composer-input/index.tsx',
      'packages/ui/src/components/composer/components/composer-toolbar/index.tsx',
      'packages/ui/src/components/composer/components/composer-clearance/index.tsx',
      'packages/ui/src/components/composer/components/composer-dock/index.tsx',
      'packages/ui/src/components/composer/components/composer-editor/index.tsx',
      'packages/ui/src/components/composer/components/composer-expansion/index.tsx',
      'packages/ui/src/layout/use-composer-presentation.ts',
      'packages/ui/src/layout/keyboard-spacer/index.tsx',
    ],
    tests: [
      'packages/ui/src/components/composer/__tests__/composer.test.tsx',
      'packages/ui/src/components/composer/__tests__/composer-dock.test.tsx',
      'packages/ui/src/components/composer/__tests__/composer-editor.test.tsx',
      'packages/ui/src/components/composer/__tests__/composer-expansion.test.tsx',
      'packages/ui/src/components/composer/__tests__/composer-glass.ios.test.tsx',
      'packages/ui/src/layout/__tests__/keyboard-spacer.test.tsx',
      'src/frontend/components/Message/list/__tests__/MessageList.test.tsx',
      'src/frontend/components/Message/list/__tests__/chatComposerInset.test.ts',
    ],
  },
  {
    description: 'DockedPanel GPU handle and lazy popover clip contract',
    files: [
      'packages/ui/src/components/docked-panel/index.tsx',
      'packages/ui/src/components/docked-panel/use-panel-clip.ts',
    ],
    tests: ['packages/ui/src/components/docked-panel/__tests__/docked-panel.test.tsx'],
  },
  {
    description: 'Main tab return gestures and retained stack options',
    files: [
      'src/frontend/appShell/navigationShell/mainTabsRouter.ts',
      'src/frontend/appShell/navigationShell/MainTabsNavigator/ModuleStackProvider/index.tsx',
      'src/frontend/appShell/navigationShell/MainTabsNavigator/MainTabsNavigator.tsx',
      'src/frontend/appShell/navigationShell/MainTabsNavigator/MainTabsNavigator.ios.tsx',
      'src/frontend/appShell/navigationShell/MainTabsNavigator/iosTabEdgeBack.ts',
    ],
    matches: (file) =>
      file.startsWith('src/app/(drawer)/(content)/(main)/(tabs)/') && file.endsWith('/_layout.tsx'),
    tests: [
      'src/frontend/appShell/navigationShell/MainTabsNavigator/__tests__/moduleStackOptions.test.tsx',
      'src/frontend/appShell/navigationShell/__tests__/mainTabsRouter.test.ts',
      'src/frontend/appShell/navigationShell/__tests__/mainTabStackLayouts.test.tsx',
      'src/frontend/appShell/navigationShell/MainTabsNavigator/__tests__/MainTabsNavigator.ios.test.tsx',
      'src/frontend/appShell/navigationShell/MainTabsNavigator/__tests__/iosTabEdgeBack.test.ts',
    ],
  },
  {
    description: 'Android LiquidMaterial GPU layer cache contract',
    matches: (file) =>
      /^modules\/liquid-material\/android\/src\/main\/java\/expo\/modules\/liquidmaterial\/(?:LiquidBackdropHostView|LiquidEdgeBlurView|LiquidGlassSurfaceView|LiquidMaterialShaders)\.kt$/.test(
        file,
      ),
    tests: [
      'packages/ui/src/components/surface/surface-frame/__tests__/androidLiquidMaterialContract.test.ts',
    ],
  },
  {
    description: 'Chat draft handoff and desktop tasks',
    files: [
      'src/frontend/features/chat/index.tsx',
      'src/frontend/features/chat/components/ChatWorkspace/components/ChatArtifactsDrawer/index.tsx',
      'src/frontend/features/chat/components/DesktopTaskQuickBar/index.tsx',
      'src/frontend/features/chat/hooks/useChatComposerSession.ts',
      'src/frontend/features/chat/hooks/useSessionDesktopTasks.ts',
    ],
    tests: [
      'src/frontend/features/chat/__tests__/ChatScreen.test.tsx',
      'src/frontend/features/chat/hooks/__tests__/useChatComposerSession.test.tsx',
      'src/frontend/features/chat/components/__tests__/DesktopTaskQuickBar.test.tsx',
      'src/frontend/features/chat/components/ChatWorkspace/components/ChatArtifactsDrawer/__tests__/ChatArtifactsDrawer.test.tsx',
    ],
  },
  {
    description: 'Desktop dispatch status and ordering',
    files: ['src/frontend/features/chat/utils/sessionDesktopDispatches.ts'],
    tests: [
      'src/frontend/features/chat/components/ChatWorkspace/components/ChatArtifactsDrawer/__tests__/chatArtifactsDrawerModel.test.ts',
      'src/frontend/features/chat/components/ChatWorkspace/components/ChatArtifactsDrawer/__tests__/ChatArtifactsDrawer.test.tsx',
      'src/frontend/features/chat/components/__tests__/DesktopTaskQuickBar.test.tsx',
    ],
  },
  {
    description: 'Remote conversation handoff',
    files: [
      'src/frontend/features/chat/remote/RemoteConversationBody/index.tsx',
      'src/frontend/features/chat/remote/useRemoteChatNavigation.ts',
    ],
    tests: [
      'src/frontend/features/chat/remote/__tests__/RemoteConversationBody.test.tsx',
      'src/frontend/features/chat/remote/__tests__/useRemoteChatNavigation.test.tsx',
    ],
  },
  {
    description: 'File opening from retained routes',
    files: [
      'src/frontend/components/FileEntryPreview/hooks/useOpenFileEntry.ts',
      'src/frontend/components/FileEntryPreview/FileEntryImage/index.tsx',
      'src/frontend/components/FileFolderPicker/FileWorkspaceFolderSheet/index.tsx',
      'src/frontend/features/chat/components/FileWorkspaceSheet/index.tsx',
      'src/frontend/features/library/hooks/useOpenLibraryFile.ts',
      'src/frontend/features/library/hooks/useFileLibraryItemActions.ts',
      'src/frontend/features/library/components/FileLibraryList/index.tsx',
      'src/frontend/features/library/index.tsx',
    ],
    tests: [
      'src/frontend/components/FileEntryPreview/hooks/__tests__/useOpenFileEntry.test.tsx',
      'src/frontend/components/FileEntryPreview/__tests__/FileEntryImage.test.tsx',
      'src/frontend/components/FileFolderPicker/__tests__/FileWorkspaceFolderSheet.test.tsx',
      'src/frontend/features/chat/components/__tests__/FileWorkspaceSheet.test.tsx',
      'src/frontend/features/library/hooks/__tests__/useOpenLibraryFile.test.tsx',
      'src/frontend/features/library/__tests__/FileLibraryScreen.test.tsx',
    ],
  },
  {
    description: 'Conversation updates while switching routes',
    files: [
      'src/frontend/features/chat/components/ChatWorkspace/index.tsx',
      'src/frontend/features/chat/components/ChatWorkspace/hooks/useConversationFeedback.ts',
      'src/frontend/appShell/feedback/FeedbackHintProvider/index.tsx',
      'src/frontend/appShell/feedback/useConversationFeedbackHint.ts',
      'src/frontend/appShell/feedback/useFeedbackSource.ts',
    ],
    tests: [
      'src/frontend/features/chat/components/ChatWorkspace/__tests__/ChatWorkspace.test.tsx',
      'src/frontend/appShell/feedback/__tests__/useConversationFeedbackHint.test.tsx',
      'src/frontend/appShell/feedback/__tests__/FeedbackHintProvider.test.tsx',
    ],
  },
  {
    description: 'Pairing return paths',
    files: [
      'src/frontend/features/deviceConnections/index.tsx',
      'src/frontend/features/deviceConnections/detail/index.tsx',
      'src/frontend/features/deviceConnections/pairingCancelDestination.ts',
      'src/frontend/features/deviceConnections/usePairingNavigation.ts',
    ],
    tests: ['src/frontend/features/deviceConnections/__tests__/usePairingNavigation.test.tsx'],
  },
  {
    description: 'Desktop pairing cancellation',
    files: [
      'src/frontend/features/deviceConnections/pairingCancelDestination.ts',
      'src/frontend/features/deviceConnections/useDesktopPairing.ts',
    ],
    tests: ['src/frontend/features/deviceConnections/__tests__/useDesktopPairing.test.tsx'],
  },
  {
    description: 'Form fields and keyboard clearance',
    files: [
      'packages/ui/src/layout/keyboard-form/index.tsx',
      'packages/ui/src/layout/keyboard-geometry.ts',
      'packages/ui/src/components/agent-creation/agent-create-entry/index.tsx',
      'src/frontend/appShell/layout/FormPage/index.tsx',
      'src/frontend/features/agents/create/index.tsx',
    ],
    tests: [
      'src/frontend/appShell/layout/__tests__/FormPage.test.tsx',
      'src/frontend/features/agents/create/__tests__/AgentCreateScreen.test.tsx',
      'packages/ui/src/layout/__tests__/keyboard-geometry.test.ts',
    ],
  },
  {
    description: 'Sheet content and indexed model picker lifecycle',
    files: [
      'packages/ui/src/components/bottom-sheet/index.tsx',
      'packages/ui/src/components/bottom-sheet/keyboard-sheet-layout/index.tsx',
      'packages/ui/src/components/bottom-sheet/sheet-content/index.tsx',
      'packages/ui/src/components/picker/indexed-picker/index.tsx',
      'packages/ui/src/components/picker/use-searchable-picker-sheet.ts',
      'src/frontend/components/ModelPicker/components/ModelPickerSheet/index.tsx',
      'src/frontend/components/ModelPicker/components/ModelPickerList/index.tsx',
      'src/frontend/features/chat/components/ChatInput/hooks/useChatInputModelPicker.ts',
    ],
    tests: [
      'packages/ui/src/components/bottom-sheet/__tests__/bottom-sheet.test.tsx',
      'packages/ui/src/components/picker/__tests__/indexed-picker.test.tsx',
      'src/frontend/components/ModelPicker/components/__tests__/ModelPickerSheet.test.tsx',
      'src/frontend/components/ModelPicker/components/__tests__/ModelPickerList.test.tsx',
      'src/frontend/features/chat/components/ChatInput/hooks/__tests__/useChatInputModelPicker.test.tsx',
    ],
  },
  {
    description: 'Painting viewport and image gestures',
    files: [
      'packages/ui/src/components/media-workspace/index.tsx',
      'packages/ui/src/components/media-workspace/use-workspace-viewport.ts',
      'packages/ui/src/components/image-viewport/annotated-image/index.tsx',
      'packages/ui/src/components/image-viewport/image-coordinates.ts',
      'packages/ui/src/components/image-viewport/use-image-zoom.ts',
      'packages/ui/src/components/image-viewport/zoomable-image/index.tsx',
      'src/frontend/features/paintings/components/PaintingBoardWorkspace/index.tsx',
      'src/frontend/features/paintings/components/PaintingFocusChrome/index.tsx',
      'src/frontend/features/paintings/hooks/usePaintingAnnotationDraft.ts',
      'packages/ui/src/components/image-viewport/viewport-inset.ts',
    ],
    tests: [
      'packages/ui/src/components/image-viewport/__tests__/image-coordinates.test.ts',
      'packages/ui/src/components/image-viewport/__tests__/use-image-zoom.test.tsx',
      'packages/ui/src/components/image-viewport/__tests__/zoomable-image.test.tsx',
      'src/frontend/features/paintings/components/__tests__/PaintingFocusChrome.test.tsx',
      'src/frontend/features/paintings/hooks/__tests__/usePaintingAnnotationDraft.test.tsx',
    ],
  },
  {
    description: 'Painting annotation prompts',
    files: ['src/frontend/features/paintings/utils/paintingAnnotations.ts'],
    tests: [
      'src/frontend/features/paintings/utils/__tests__/paintingAnnotations.test.ts',
      'src/frontend/features/paintings/hooks/__tests__/usePaintingAnnotationDraft.test.tsx',
    ],
  },
  {
    description: 'Drawings keyboard and list render isolation',
    files: [
      'src/frontend/features/drawings/index.tsx',
      'src/frontend/features/drawings/components/PaintingBoardList/index.tsx',
    ],
    tests: ['src/frontend/features/drawings/components/__tests__/PaintingBoardList.test.tsx'],
  },
  {
    description: 'Mermaid rendering, cache and display lifecycle',
    files: [
      'packages/mermaid-webview/src/protocol.ts',
      'src/frontend/components/MermaidDiagram/utils/mermaidDocument.ts',
      'src/frontend/components/MermaidDiagram/utils/mermaidRenderer.ts',
      'src/frontend/components/MermaidDiagram/hooks/useMermaidRender.ts',
      'src/frontend/components/MermaidDiagram/components/MermaidRendererPage/index.tsx',
      'src/frontend/components/MermaidDiagram/components/MermaidRendererHost/index.tsx',
      'src/frontend/components/MermaidDiagram/components/MermaidBlock/index.tsx',
      'src/frontend/components/MermaidDiagram/components/MermaidSvgView/index.tsx',
    ],
    tests: [
      'src/frontend/components/MermaidDiagram/__tests__/mermaidRenderer.test.ts',
      'src/frontend/components/MermaidDiagram/__tests__/MermaidBlock.test.tsx',
      'src/frontend/components/MermaidDiagram/__tests__/mermaidPage.test.ts',
      'src/frontend/components/MermaidDiagram/components/__tests__/MermaidRendererHost.test.tsx',
    ],
  },
  {
    description: 'Mermaid viewer handoff',
    files: ['src/frontend/components/MermaidDiagram/utils/mermaidViewerHandoff.ts'],
    tests: ['src/frontend/components/MermaidDiagram/__tests__/MermaidBlock.test.tsx'],
  },
  {
    description: 'File preview document delivery',
    files: [
      'src/frontend/features/files/hooks/useDocumentPreviewPage.ts',
      'src/frontend/features/files/components/FileDocumentPreview/index.tsx',
      'src/frontend/features/files/components/FileDocumentViewer/index.tsx',
      'src/frontend/appShell/filePreview/filePreviewBridge.ts',
    ],
    tests: [
      'src/frontend/features/files/components/__tests__/FileDocumentViewer.test.tsx',
      'src/frontend/appShell/filePreview/__tests__/filePreviewBridge.test.ts',
    ],
  },
  {
    description: 'File preview bridge protocol',
    files: ['packages/file-preview-webview/src/protocol.ts'],
    tests: ['src/frontend/appShell/filePreview/__tests__/filePreviewBridge.test.ts'],
  },
  {
    description: 'Document preview navigation',
    files: [
      'packages/file-preview-webview/src/protocol.ts',
      'src/frontend/features/files/utils/documentPreviewNavigation.ts',
      'src/frontend/features/files/utils/htmlNavigation.ts',
    ],
    tests: ['src/frontend/features/files/utils/__tests__/documentPreviewNavigation.test.ts'],
  },
  {
    description: 'HTML navigation',
    files: ['src/frontend/features/files/utils/htmlNavigation.ts'],
    tests: ['src/frontend/features/files/utils/__tests__/htmlNavigation.test.ts'],
  },
  {
    description: 'Offline WebView assets',
    files: ['scripts/webviewBuildCache.mjs'],
    matches: (file) =>
      !isTestPath(file) &&
      !file.endsWith('.md') &&
      /^packages\/(?:file-preview|mermaid)-webview\/(?:index\.html|package\.json|tsconfig\.json|vite\.config\.ts|src\/.+)$/.test(
        file,
      ),
    tests: ['scripts/__tests__/webviewBuildCache.test.ts'],
  },
  {
    description: 'Transcript scroll and return button visibility',
    files: [
      'packages/ui/src/components/transcript-list/list-metrics.ts',
      'packages/ui/src/components/transcript-list/index.tsx',
      'packages/ui/src/components/transcript-list/use-transcript-scroll.ts',
      'packages/ui/src/components/scroll-to-bottom-button/components/scroll-to-bottom-button/index.tsx',
      'src/frontend/components/Message/MessageList/index.tsx',
      'packages/ui/src/components/transcript-list/use-viewport-follow-state.ts',
    ],
    tests: [
      'packages/ui/src/components/transcript-list/__tests__/list-metrics.test.ts',
      'packages/ui/src/components/scroll-to-bottom-button/__tests__/scroll-to-bottom-button.test.tsx',
      'src/frontend/components/Message/list/__tests__/MessageList.test.tsx',
    ],
  },
  {
    description: 'Transcript scroll anchors',
    files: ['packages/ui/src/components/transcript-list/scroll-anchor.ts'],
    tests: [
      'packages/ui/src/components/transcript-list/__tests__/scroll-anchor.test.ts',
      'src/frontend/components/Message/list/__tests__/MessageList.test.tsx',
    ],
  },
  {
    description: 'Navigation lint rule',
    files: ['oxlint.config.mts', 'scripts/oxlint/plugins/cherry-navigation.cjs'],
    tests: ['scripts/oxlint/__tests__/cherryNavigationPlugin.test.ts'],
  },
  {
    description: 'Navigation exports, dock isolation and screen transitions',
    files: [
      'packages/ui/src/layout/route-transitions.ts',
      'packages/ui/src/layout/route-options.ts',
      'packages/ui/src/layout/stack-appearance.ts',
      'src/frontend/appShell/navigationShell/index.ts',
      'src/frontend/appShell/navigationShell/MainTabsNavigator/index.ts',
    ],
    tests: [
      'packages/ui/src/layout/__tests__/stack-appearance.test.ts',
      'src/frontend/appShell/navigationShell/__tests__/mainTabStackLayouts.test.tsx',
    ],
  },
  {
    description: 'Motion exemption staleness guard',
    files: [
      'scripts/oxlint/motionExemptions.ts',
      'scripts/oxlint/cherryUiConfig.mts',
      'scripts/oxlint/cherryUiPlugin.cjs',
      ...new Set([...cherryUiLayoutClipPrimitives, ...cherryUiKeyboardLayoutPrimitives]),
    ],
    tests: ['scripts/oxlint/__tests__/motionExemptions.test.ts'],
  },
  {
    description: 'Liquid glass capability detection',
    files: ['packages/ui/src/materials/glass-capability.ts', 'packages/ui/src/materials/index.ts'],
    tests: ['packages/ui/src/materials/__tests__/glass-capability.test.ts'],
  },
  {
    description: 'NavigationShell layout and dock isolation',
    files: [
      'src/frontend/appShell/navigationShell/FloatingNavDock/index.tsx',
      'src/frontend/appShell/navigationShell/NavigationShellProvider/index.tsx',
      'src/frontend/appShell/navigationShell/state.ts',
    ],
    tests: [
      'src/frontend/appShell/navigationShell/__tests__/FloatingNavDock.test.tsx',
      'src/frontend/appShell/navigationShell/__tests__/NavigationShellLayoutIsolation.test.tsx',
    ],
  },
  {
    description: 'Drawer chrome, footer capsule and native clipping patch',
    files: [
      'packages/ui/src/components/drawer/frame/index.tsx',
      'packages/ui/src/components/drawer/panel/index.tsx',
      'src/frontend/appShell/sidebar/components/SidebarFooter/index.tsx',
    ],
    tests: [
      'packages/ui/src/components/drawer/__tests__/frame.test.tsx',
      'packages/ui/src/components/drawer/__tests__/panel.test.tsx',
      'src/frontend/appShell/sidebar/components/__tests__/SidebarFooter.test.tsx',
    ],
  },
  patchRule(
    ['react-native-drawer-layout'],
    ['src/frontend/appShell/sidebar/__tests__/drawerNativePatch.test.ts'],
  ),
  {
    description: 'App tab and sidebar keep-alive contract',
    files: [
      'src/frontend/appShell/navigationShell/MainTabsNavigator/MainTabsNavigator.tsx',
      'src/frontend/appShell/sidebar/components/Sidebar/index.tsx',
      'src/frontend/appShell/sidebar/components/SidebarRecents/index.tsx',
      'src/frontend/appShell/sidebar/components/SidebarDesktopSource/index.tsx',
      'src/frontend/appShell/sidebar/components/SidebarConversationList/index.tsx',
    ],
    tests: ['src/frontend/appShell/sidebar/__tests__/sidebarKeepAliveContract.test.ts'],
  },
  {
    description: 'Catalog mutation and file query invalidation',
    files: [
      'src/frontend/data/providers/catalogChanges.ts',
      'src/frontend/data/providers/useCatalogActions.ts',
      'src/frontend/data/providers/useCatalogMutations.ts',
    ],
    tests: ['src/frontend/data/providers/__tests__/catalogChanges.test.ts'],
  },
  {
    description: 'DataApi file change query invalidation',
    files: ['src/frontend/data/DataApiProvider/index.tsx'],
    tests: ['src/frontend/data/__tests__/fileQueryInvalidation.test.tsx'],
  },
  {
    description: 'React Compiler hot-path compilation ratchet',
    files: [
      'app.json',
      'scripts/checks/reactCompiler/hotPaths.ts',
      'scripts/checks/reactCompiler/index.ts',
      ...REACT_COMPILER_HOT_PATHS,
    ],
    tests: ['scripts/__tests__/reactCompilerHotPaths.test.ts'],
  },
];

export const NON_IMPORT_APP_RULES: readonly NonImportMappingRule[] = [
  ...APP_CONTRACT_RULES,
  {
    description: 'Bundled mobile Skill content and executable examples',
    matches: (filePath) => filePath.startsWith('packages/mobile-skills/skills/'),
    tests: [
      'packages/mobile-skills/src/__tests__/files.test.ts',
      'src/backend/ai/agent/tools/skill/__tests__/skillTools.test.ts',
      'src/backend/services/office/__tests__/cherryOffice.test.ts',
      'src/backend/services/skills/__tests__/cherryHtml.test.ts',
    ],
  },
  {
    description: 'Storybook entry wiring',
    matches: (filePath) =>
      [
        'index.ts',
        'metro.config.js',
        '.rnstorybook/main.ts',
        '.rnstorybook/storybook.requires.ts',
      ].includes(filePath),
    tests: ['.rnstorybook/__tests__/entry.test.ts'],
  },
  {
    description: 'Storybook foundation variables',
    matches: (filePath) =>
      filePath === 'src/frontend/styles/global.css' ||
      filePath === 'packages/design-tokens/src/styles/native.css' ||
      /^packages\/ui\/stories\/foundations\/[^/]+\.tsx$/.test(filePath),
    tests: ['packages/ui/stories/foundations/__tests__/tokens.test.ts'],
  },
  {
    description: 'Composer placeholder contrast',
    matches: (filePath) => filePath === 'packages/design-tokens/src/styles/native.css',
    tests: ['packages/ui/src/components/composer/__tests__/composer.test.tsx'],
  },
  {
    description: 'Concentric press-surface geometry',
    matches: (filePath) =>
      filePath === 'packages/design-tokens/src/styles/native.css' ||
      filePath === 'packages/design-tokens/src/styles/shadcn.css',
    tests: ['packages/ui/src/utils/__tests__/press-surface.test.ts'],
  },
  {
    description: 'Initial typography variables',
    matches: (filePath) => filePath === 'src/frontend/styles/global.css',
    tests: ['src/frontend/styles/__tests__/typographyVariables.test.ts'],
  },
  {
    description: 'Native crash reporting gates',
    matches: (filePath) =>
      [
        'modules/crash-reporting/android/src/main/AndroidManifest.xml',
        'modules/crash-reporting/android/src/main/java/expo/modules/crashreporting/CrashReportingModule.kt',
        'modules/crash-reporting/android/src/main/java/expo/modules/crashreporting/CrashReportingPackage.kt',
        'modules/crash-reporting/ios/CrashReportingModule.swift',
      ].includes(filePath),
    tests: ['modules/crash-reporting/__tests__/reportingGates.test.ts'],
  },
  {
    description: 'Native crash reporting SDK versions',
    matches: (filePath) =>
      filePath === 'modules/crash-reporting/android/build.gradle' ||
      filePath === 'modules/crash-reporting/ios/CrashReporting.podspec',
    tests: ['modules/crash-reporting/__tests__/sdkVersions.test.ts'],
  },
  {
    description: 'Play billing lifecycle and offers',
    matches: (filePath) =>
      filePath ===
      'modules/store-billing/android/src/main/java/expo/modules/storebilling/StoreBillingModule.kt',
    tests: [
      'modules/store-billing/__tests__/playLifecycleSafety.test.ts',
      'modules/store-billing/__tests__/playOfferSelection.test.ts',
    ],
  },
  {
    description: 'iOS continued processing',
    matches: (filePath) =>
      filePath === 'modules/system-integration/ios/ContinuedProcessing.swift' ||
      filePath === 'modules/system-integration/ios/SystemIntegrationModule.swift',
    tests: ['modules/system-integration/__tests__/continuedProcessing.test.ts'],
  },
  {
    description: 'Native speech playback',
    matches: (filePath) =>
      [
        'modules/voice-input/android/src/main/java/expo/modules/voiceinput/SpeechPlaybackService.kt',
        'modules/voice-input/android/src/main/java/expo/modules/voiceinput/VoiceInputModule.kt',
        'modules/voice-input/android/src/main/res/drawable/ic_voice_pause.xml',
        'modules/voice-input/android/src/main/res/drawable/ic_voice_play.xml',
        'modules/voice-input/android/src/main/res/drawable/ic_voice_stop.xml',
        'modules/voice-input/ios/SpeechPlaybackControls.swift',
        'modules/voice-input/ios/VoiceInputModule.swift',
        'modules/voice-input/ios/VoiceInput.podspec',
      ].includes(filePath),
    tests: ['src/backend/services/voice/__tests__/speechPlaybackNativeContract.test.ts'],
  },
  patchRule(
    ['@ai-sdk/openai-compatible', 'ai'],
    ['src/backend/ai/__tests__/behavior/AiService.generateImage.test.ts'],
  ),
  patchRule(['expo-router'], ['src/frontend/appShell/header/__tests__/toolbarSpacerPatch.test.ts']),
  patchRule(['react-native-quick-crypto'], ['scripts/__tests__/nativeDownloadCache.test.ts']),
  patchRule(['react-native-reanimated'], ['scripts/__tests__/reanimatedFrameCallback.test.ts']),
  patchRule(['react-native-webrtc'], ['scripts/__tests__/webRtcAndroidPackage.test.ts']),
  patchRule(
    ['react-native-enriched-markdown'],
    [
      'scripts/__tests__/enrichedMarkdownAccessibility.test.ts',
      'scripts/__tests__/enrichedMarkdownAtomicLinks.test.ts',
      'scripts/__tests__/enrichedMarkdownInlineMath.test.ts',
      'scripts/__tests__/enrichedMarkdownInputLinkPress.test.ts',
      'scripts/__tests__/enrichedMarkdownInputMeasurement.test.ts',
      'scripts/__tests__/enrichedMarkdownMathWidth.test.ts',
      'scripts/__tests__/enrichedMarkdownPaste.test.ts',
      'scripts/__tests__/enrichedMarkdownSubmit.test.ts',
      'scripts/__tests__/enrichedMarkdownYamlScanner.test.ts',
      'packages/ui/src/components/composer/__tests__/composer-native-patch.test.ts',
      'packages/ui/src/components/composer/__tests__/paste-input-native-patch.test.ts',
      'packages/ui/src/components/markdown-text/__tests__/markdown-native-patch.test.ts',
    ],
  ),
  patchRule(
    ['react-native-screens'],
    [
      'scripts/__tests__/androidWindowCompatibility.test.ts',
      'src/frontend/appShell/header/__tests__/reactNativeScreensPatch.test.ts',
      'src/frontend/appShell/header/__tests__/toolbarSpacerPatch.test.ts',
    ],
  ),
  patchRule(
    ['react-native'],
    [
      'scripts/__tests__/expoIosMainThreadSync.test.ts',
      'scripts/__tests__/reactNativeRendererShutdown.test.ts',
      'scripts/__tests__/reactNativeTextCache.test.ts',
      'src/bootstrap/preboot/__tests__/abortSignal.test.ts',
    ],
  ),
  patchRule(
    ['expo-modules-core'],
    [
      'scripts/__tests__/expoFilePermissions.test.ts',
      'scripts/__tests__/expoIosMainThreadSync.test.ts',
      'scripts/__tests__/expoModulesCoreSwiftCompatibility.test.ts',
    ],
  ),
  patchRule(
    ['@shopify/react-native-skia'],
    [
      'scripts/__tests__/skiaCompilerMemory.test.ts',
      'scripts/__tests__/skiaViewScreenshotPatch.test.ts',
    ],
  ),
  patchRule(['@siteed/sherpa-onnx.rn'], ['scripts/__tests__/sherpaPrebuiltCache.test.ts']),
  patchRule(
    ['react-native-gesture-handler'],
    ['scripts/__tests__/gestureHandlerPressablePatch.test.ts'],
  ),
  patchRule(
    ['metro', 'metro-runtime', 'multiformats'],
    ['scripts/__tests__/metroPackageExports.test.ts'],
  ),
  patchRule(['uniwind'], ['scripts/__tests__/uniwindAssetRegistry.test.ts']),
  patchRule(
    ['@magrinj/expo-quick-look'],
    ['packages/ui/src/components/file-preview/__tests__/open-file.test.ts'],
  ),
  patchRule(
    ['expo-paste-input'],
    ['packages/ui/src/components/composer/__tests__/paste-input-native-patch.test.ts'],
  ),
  patchRule(
    ['react-native-streamdown'],
    ['packages/ui/src/components/markdown-text/__tests__/streamdown-patch.test.tsx'],
  ),
  patchRule(
    ['@earendil-works/chord'],
    ['src/backend/ai/agent/runtime/pi/__tests__/piChordPatch.test.ts'],
  ),
  patchRule(
    ['@earendil-works/pi-ai', '@earendil-works/pi-codemode', '@earendil-works/pi-durable'],
    [
      'src/backend/ai/agent/runtime/pi/__tests__/piReactNativePatches.test.ts',
      'src/backend/ai/agent/runtime/pi/__tests__/piToolSearch.test.ts',
    ],
  ),
  patchRule(
    ['@anthropic-ai/vertex-sdk', '@google/genai'],
    ['src/backend/ai/agent/runtime/pi/__tests__/piVertexNative.test.ts'],
  ),
  patchRule(['drizzle-orm'], ['src/backend/data/db/__tests__/drizzleExpoSessionPatch.test.ts']),
  patchRule(
    ['react-native-anydoc'],
    ['src/backend/services/file/__tests__/anydocNativePatch.test.ts'],
  ),
  patchRule(
    ['expo-calendar'],
    ['src/backend/services/permissions/__tests__/calendarNativePatch.test.ts'],
  ),
  patchRule(
    ['expo-app-metrics'],
    ['src/frontend/appShell/observability/__tests__/configureObserve.test.ts'],
  ),
  patchRule(
    ['expo-observe'],
    ['src/frontend/appShell/observability/__tests__/observeNativePatch.test.ts'],
  ),
  {
    description: 'database migrations',
    matches: isMigrationInput,
    tests: [
      'src/backend/data/db/__tests__/migrations.test.ts',
      'src/backend/data/db/__tests__/backupMigrationLineage.test.ts',
      'src/backend/data/db/__tests__/customSql.test.ts',
      'src/backend/data/db/__tests__/backupDatabase.test.ts',
      'src/backend/data/db/__tests__/aiUsageRecordMigration.test.ts',
      'src/backend/data/db/__tests__/desktopConnectionMigration.test.ts',
      'src/backend/data/services/__tests__/AiUsageRecordService.analytics.integration.test.ts',
      'src/backend/data/services/__tests__/AuxiliaryData.integration.test.ts',
      'src/backend/data/services/__tests__/PaintingService.test.ts',
    ],
  },
  {
    description: 'Expo / EAS app config',
    matches: (filePath) =>
      filePath === 'app.json' || filePath === 'app.config.ts' || filePath === 'eas.json',
    tests: [
      'scripts/__tests__/publishUpdate.test.ts',
      'scripts/__tests__/releaseLocalBuild.test.ts',
      'scripts/__tests__/uploadIosSymbols.test.ts',
      'scripts/__tests__/expoIosMainThreadSync.test.ts',
      'scripts/__tests__/reactNativeTextCache.test.ts',
      'src/backend/services/permissions/__tests__/androidPhotoPermissions.test.ts',
      'src/bootstrap/__tests__/voiceConfiguration.test.ts',
    ],
  },
  {
    description: 'Fingerprint config',
    matches: (filePath) => filePath === 'fingerprint.config.js',
    tests: ['scripts/__tests__/fingerprint.config.test.ts'],
  },
  {
    description: 'Release workflow',
    matches: (filePath) => filePath === '.github/workflows/release.yml',
    tests: [
      'scripts/__tests__/releaseLocalBuild.test.ts',
      'scripts/__tests__/verifyIosSymbolPackage.test.ts',
    ],
  },
  {
    description: 'OTA workflow',
    matches: (filePath) => filePath === '.github/workflows/ota-update.yml',
    tests: ['scripts/__tests__/publishUpdate.test.ts'],
  },
  {
    description: 'Instruction & skill check scripts',
    matches: (filePath) =>
      filePath === 'scripts/skillsCommon.ts' ||
      filePath === 'scripts/skillsCheck.ts' ||
      filePath === 'scripts/checkDocLinks.ts',
    tests: ['scripts/__tests__/instructionChecks.test.ts'],
  },
  {
    description: 'i18n scripts & glossary',
    matches: (filePath) =>
      filePath === 'scripts/i18n.ts' ||
      filePath === 'scripts/i18nCatalog.ts' ||
      filePath === 'scripts/i18nGlossary.json',
    tests: ['scripts/__tests__/i18nCatalog.test.ts'],
  },
  {
    description: 'md4c inline math fixture',
    matches: (filePath) =>
      filePath.startsWith('scripts/__tests__/fixtures/enrichedMarkdownInlineMath.'),
    tests: ['scripts/__tests__/enrichedMarkdownInlineMath.test.ts'],
  },
  {
    description: 'md4c math width fixture',
    matches: (filePath) =>
      filePath.startsWith('scripts/__tests__/fixtures/enrichedMarkdownMathWidth'),
    tests: ['scripts/__tests__/enrichedMarkdownMathWidth.test.ts'],
  },
];

export const EXPLICIT_CONTRACT_SOURCE_PATHS: readonly string[] = [
  ...new Set([
    ...NON_IMPORT_AI_RUNTIME_RULES.flatMap((rule) => rule.files ?? []),
    ...NON_IMPORT_APP_RULES.flatMap((rule) => rule.files ?? []),
  ]),
].sort();

export const EXPLICIT_NON_IMPORT_TEST_PATHS: readonly string[] = [
  ...new Set([
    ...NON_IMPORT_AI_RUNTIME_RULES.flatMap((rule) => rule.tests),
    ...NON_IMPORT_APP_RULES.flatMap((rule) => rule.tests),
  ]),
].sort();

function defaultRepoRoot(): string {
  if (typeof __dirname === 'string') {
    return path.resolve(__dirname, '..');
  }
  const scriptPath = process.argv[1];
  if (scriptPath) {
    return path.resolve(path.dirname(path.resolve(scriptPath)), '..');
  }
  return process.cwd();
}

export function normalizeRepoPath(filePath: string): string {
  return filePath.replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/+$/, '');
}

function isIgnoredWorktreePath(filePath: string): boolean {
  return IGNORED_WORKTREE_PREFIXES.some(
    (prefix) => filePath === prefix.slice(0, -1) || filePath.startsWith(prefix),
  );
}

function isIgnoredByList(
  filePath: string,
  prefixes: readonly string[],
  exact: ReadonlySet<string>,
): boolean {
  return exact.has(filePath) || prefixes.some((prefix) => filePath.startsWith(prefix));
}

function isTestPath(filePath: string): boolean {
  return /(?:^|\/)__tests__\//.test(filePath) || /\.test\.[^/]+$/.test(filePath);
}

function isPackageManifest(filePath: string): boolean {
  return /^packages\/[^/]+\/package\.json$/.test(filePath);
}

function runGit(
  rootDir: string,
  args: readonly string[],
): { ok: boolean; stdout: string; stderr: string } {
  const result = spawnSync('git', [...args], {
    cwd: rootDir,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  return {
    ok: result.status === 0 && !result.error,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

function gitRefExists(rootDir: string, ref: string): boolean {
  return runGit(rootDir, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).ok;
}

function splitNullSeparatedPaths(raw: string): string[] {
  return raw
    .split('\0')
    .map((entry) => normalizeRepoPath(entry.trim()))
    .filter((entry) => entry.length > 0 && !isIgnoredWorktreePath(entry));
}

function resolveDefaultBaseRef(rootDir: string): string | undefined {
  for (const candidate of ['origin/main', 'main']) {
    if (gitRefExists(rootDir, candidate)) {
      return candidate;
    }
  }
  return undefined;
}

export function collectChangedFiles(
  options: {
    rootDir?: string;
    base?: string;
    head?: string;
  } = {},
): CollectChangedFilesResult {
  const rootDir = options.rootDir ?? defaultRepoRoot();
  const rawPaths = new Set<string>();
  const fallbackReasons: string[] = [];
  let fallbackFull = false;

  if (options.head) {
    const headRef = options.head;
    if (!gitRefExists(rootDir, headRef)) {
      fallbackFull = true;
      fallbackReasons.push(`git head ref "${headRef}" could not be resolved`);
    } else {
      const baseCandidate = options.base ?? resolveDefaultBaseRef(rootDir);
      if (!baseCandidate || !gitRefExists(rootDir, baseCandidate)) {
        fallbackFull = true;
        fallbackReasons.push(
          baseCandidate
            ? `git base ref "${baseCandidate}" could not be resolved (shallow history?)`
            : 'no git base ref (origin/main or main) could be resolved',
        );
      } else {
        const mergeBase = runGit(rootDir, ['merge-base', baseCandidate, headRef]);
        const diffBase =
          mergeBase.ok && mergeBase.stdout.trim() ? mergeBase.stdout.trim() : baseCandidate;
        const diff = runGit(rootDir, [
          'diff',
          '--name-only',
          '-z',
          '--no-renames',
          diffBase,
          headRef,
        ]);
        if (!diff.ok) {
          fallbackFull = true;
          fallbackReasons.push(`git diff failed between ${diffBase} and ${headRef}`);
        } else {
          for (const entry of splitNullSeparatedPaths(diff.stdout)) {
            rawPaths.add(entry);
          }
        }
      }
    }
  } else {
    let baseRef: string | undefined;
    if (options.base) {
      if (!gitRefExists(rootDir, options.base)) {
        fallbackFull = true;
        fallbackReasons.push(`git base ref "${options.base}" could not be resolved`);
      } else {
        baseRef = options.base;
      }
    } else {
      baseRef = resolveDefaultBaseRef(rootDir);
      if (!baseRef) {
        fallbackFull = true;
        fallbackReasons.push('neither origin/main nor main exists to compute branch diff');
      }
    }

    if (baseRef && gitRefExists(rootDir, 'HEAD')) {
      const mergeBase = runGit(rootDir, ['merge-base', baseRef, 'HEAD']);
      const diffBase = mergeBase.ok && mergeBase.stdout.trim() ? mergeBase.stdout.trim() : baseRef;
      const committed = runGit(rootDir, [
        'diff',
        '--name-only',
        '-z',
        '--no-renames',
        diffBase,
        'HEAD',
      ]);
      if (committed.ok) {
        for (const entry of splitNullSeparatedPaths(committed.stdout)) {
          rawPaths.add(entry);
        }
      } else {
        fallbackFull = true;
        fallbackReasons.push(`git diff failed between ${diffBase} and HEAD`);
      }
    }

    const staged = runGit(rootDir, ['diff', '--name-only', '-z', '--no-renames', '--cached']);
    if (staged.ok) {
      for (const entry of splitNullSeparatedPaths(staged.stdout)) {
        rawPaths.add(entry);
      }
    }

    const unstaged = runGit(rootDir, ['diff', '--name-only', '-z', '--no-renames']);
    if (unstaged.ok) {
      for (const entry of splitNullSeparatedPaths(unstaged.stdout)) {
        rawPaths.add(entry);
      }
    }

    const untracked = runGit(rootDir, ['ls-files', '--others', '--exclude-standard', '-z']);
    if (untracked.ok) {
      for (const entry of splitNullSeparatedPaths(untracked.stdout)) {
        rawPaths.add(entry);
      }
    }
  }

  const files = [...rawPaths].sort().map((relPath) => ({
    path: relPath,
    exists: existsSync(path.join(rootDir, relPath)),
  }));

  return { files, fallbackFull, fallbackReasons };
}

function isAiRuntimeRelatedTarget(filePath: string): boolean {
  return (
    (filePath.startsWith('packages/ai-runtime/src/') ||
      filePath.startsWith('packages/universal/src/')) &&
    /\.(ts|json)$/.test(filePath)
  );
}

function isAppJestRelatedTarget(filePath: string): boolean {
  if (!JEST_SOURCE_OR_CONFIG_RE.test(filePath)) return false;
  if (ROOT_JEST_RELATED_FILES.has(filePath)) return true;
  if (
    filePath.startsWith('src/') ||
    filePath.startsWith('.rnstorybook/') ||
    filePath.startsWith('modules/') ||
    filePath.startsWith('plugins/')
  ) {
    return true;
  }
  if (filePath.startsWith('scripts/')) {
    return !filePath.startsWith('scripts/__tests__/fixtures/');
  }
  if (filePath.startsWith('packages/')) {
    if (AI_RUNTIME_VITEST_FULL_FILES.has(filePath)) return false;
    if (filePath.startsWith('packages/ai-runtime/') && isTestPath(filePath)) return false;
    if (filePath.startsWith('packages/design-tokens/src/styles/')) return false;
    return true;
  }
  return false;
}

function isMigrationInput(filePath: string): boolean {
  return (
    filePath.startsWith('migrations/sqlite-drizzle/') ||
    filePath === 'src/backend/data/db/migrations.ts'
  );
}

type SourceRule = (file: string) => 'full' | 'file' | undefined;

const i18nScope: SourceRule = (file) => {
  if (
    file.startsWith('src/frontend/i18n/') ||
    file === 'src/shared/utils/languages.ts' ||
    file.startsWith('scripts/i18n')
  )
    return 'full';
  if (
    file.startsWith('src/') &&
    TSX_OR_TS_RE.test(file) &&
    !isTestPath(file) &&
    !/\/(?:i18n|node_modules)\//.test(file) &&
    !/\.(stories|d)\.tsx?$/.test(file)
  )
    return 'file';
};

const uiScope: SourceRule = (file) => {
  if (
    file === 'docs/references/ui-capabilities.md' ||
    file === 'packages/ui/package.json' ||
    file === 'src/frontend/styles/global.css'
  )
    return 'full';
  if (!TSX_OR_TS_RE.test(file)) return;
  if (
    file.startsWith('src/') ||
    file.startsWith('packages/ui/stories/') ||
    (file.startsWith('.rnstorybook/') && file !== '.rnstorybook/storybook.requires.ts')
  )
    return 'file';
  if (!file.startsWith('packages/ui/src/') || isTestPath(file)) return;
  // Public exports also affect app imports and the capabilities reference.
  if (
    file.startsWith('packages/ui/src/scripts/') ||
    /^packages\/ui\/src\/[^/]+$/.test(file) ||
    /\/index\.tsx?$/.test(file)
  )
    return 'full';
  return 'file';
};

const themeScope: SourceRule = (file) => {
  if (file.startsWith('packages/design-tokens/') || file === 'src/frontend/styles/global.css')
    return 'full';
  if (
    TSX_OR_TS_RE.test(file) &&
    (file.startsWith('src/') ||
      file.startsWith('packages/ui/src/') ||
      file.startsWith('packages/ui/stories/'))
  )
    return 'file';
};

function fullSourceCheck(file: string) {
  return (
    GLOBAL_BOTH_FULL_FILES.has(file) ||
    file === 'tsconfig.json' ||
    file === 'scripts/changedChecks.ts'
  );
}

function isAppTypecheckTrigger(filePath: string): boolean {
  if (
    GLOBAL_BOTH_FULL_FILES.has(filePath) ||
    filePath === 'tsconfig.json' ||
    filePath === 'app.json' ||
    isPackageManifest(filePath) ||
    (filePath.startsWith('patches/') && filePath.endsWith('.patch')) ||
    (filePath.startsWith('src/frontend/i18n/locales/') && filePath.endsWith('.json'))
  ) {
    return true;
  }

  if (
    filePath.startsWith('packages/file-preview-webview/') ||
    filePath.startsWith('packages/mermaid-webview/')
  ) {
    return false;
  }

  if (
    filePath.startsWith('packages/ai-runtime/') &&
    !filePath.startsWith('packages/ai-runtime/src/')
  ) {
    return false;
  }

  return TS_SOURCE_RE.test(filePath);
}

// Jest resolves the alias in its config, so the adapter map is absent from the import graph.
function cherryUiAdapterSuites(rootDir: string): string[] {
  const result = runGit(rootDir, [
    'grep',
    '--untracked',
    '-l',
    '-z',
    '-F',
    '@test/cherry-ui',
    '--',
    '*.test.*',
  ]);
  if (!result.ok && result.stderr) throw new Error(result.stderr);
  return splitNullSeparatedPaths(result.stdout).filter(isAppJestRelatedTarget);
}

const RUNNABLE_TEST_SUITE_RE = /\.test\.[cm]?[jt]sx?$/;
const TEST_HARNESS_PATH_RE = /(?:^|\/)__tests__\/_/;

function isRunnableAiRuntimeTestSuite(filePath: string): boolean {
  return (
    filePath.startsWith('packages/ai-runtime/src/') &&
    RUNNABLE_TEST_SUITE_RE.test(filePath) &&
    !TEST_HARNESS_PATH_RE.test(filePath)
  );
}

function isRunnableAppTestSuite(filePath: string): boolean {
  if (!RUNNABLE_TEST_SUITE_RE.test(filePath) || TEST_HARNESS_PATH_RE.test(filePath)) {
    return false;
  }
  if (filePath.startsWith('packages/ai-runtime/')) {
    return false;
  }
  return isAppJestRelatedTarget(filePath);
}

function selectAiRuntimeContracts(paths: string[]): string[] {
  const tests = new Set<string>();
  for (const rule of NON_IMPORT_AI_RUNTIME_RULES) {
    if (paths.some((file) => matchesMappingRule(rule, file) || rule.tests.includes(file))) {
      for (const suite of rule.tests) tests.add(suite);
    }
  }
  return [...tests].sort();
}

function selectAppContracts(paths: string[]): string[] {
  const all = paths.some((file) => APP_JEST_FULL_FILES.has(file));
  const tests = new Set<string>();
  for (const rule of APP_CONTRACT_RULES) {
    if (all || paths.some((file) => matchesMappingRule(rule, file) || rule.tests.includes(file))) {
      for (const suite of rule.tests) tests.add(suite);
    }
  }
  // Include removed and newly registered patches, even before a package has a mapping.
  if (paths.some((file) => file.startsWith('patches/') && file.endsWith('.patch'))) {
    tests.add('scripts/__tests__/changedChecks.test.ts');
    tests.add('scripts/__tests__/patchReapplication.test.ts');
  }
  return [...tests].sort();
}

export function planChangedChecks(
  rawFiles: readonly ChangedFile[],
  options: {
    rootDir?: string;
    full?: boolean;
    noTests?: boolean;
    contractsOnly?: boolean;
    fallbackReasons?: readonly string[];
  } = {},
): ChangedChecksPlan {
  const noTests = Boolean(options.noTests);
  const deduped = new Map<string, ChangedFile>();
  for (const file of rawFiles) {
    const normalized = normalizeRepoPath(file.path);
    if (!normalized || isIgnoredWorktreePath(normalized)) continue;
    deduped.set(normalized, { path: normalized, exists: file.exists });
  }
  const changedFiles = [...deduped.values()].sort((a, b) => a.path.localeCompare(b.path));
  const paths = changedFiles.map((file) => file.path);

  const fullReasons: string[] = [];
  if (options.full) {
    fullReasons.push('--full flag');
  }
  for (const reason of options.fallbackReasons ?? []) {
    fullReasons.push(reason);
  }
  const forcedFull = fullReasons.length > 0;
  // A missing baseline retains the existing full-plan fallback for every worker.
  const contractsOnly = options.contractsOnly && !forcedFull;
  const skipRelated = noTests || contractsOnly;

  const globalDepsTriggers = paths.filter((p) => GLOBAL_BOTH_FULL_FILES.has(p));
  for (const trigger of globalDepsTriggers) {
    fullReasons.push(`global dependency config changed: ${trigger}`);
  }

  const aiRuntimeTriggers = paths.filter(
    (p) => !GLOBAL_BOTH_FULL_FILES.has(p) && AI_RUNTIME_VITEST_FULL_FILES.has(p),
  );
  if (!skipRelated) {
    for (const trigger of aiRuntimeTriggers) {
      fullReasons.push(`ai-runtime test config changed: ${trigger}`);
    }
  }

  const appTriggers = paths.filter(
    (p) => !GLOBAL_BOTH_FULL_FILES.has(p) && APP_JEST_FULL_FILES.has(p),
  );
  if (!skipRelated) {
    for (const trigger of appTriggers) {
      fullReasons.push(`app Jest config changed: ${trigger}`);
    }
  }

  const lintTriggers = paths.filter(
    (p) => LINT_FULL_FILES.has(p) || (p.startsWith('scripts/oxlint/') && !isTestPath(p)),
  );
  for (const trigger of lintTriggers) {
    fullReasons.push(`lint config changed: ${trigger}`);
  }

  const formatTriggers = paths.filter((p) => FORMAT_FULL_FILES.has(p));
  for (const trigger of formatTriggers) {
    fullReasons.push(`format config changed: ${trigger}`);
  }

  // Tests: ai-runtime Vitest
  const deletedAiRuntimeSource = changedFiles.some(
    (file) =>
      !file.exists &&
      file.path.startsWith('packages/ai-runtime/src/') &&
      file.path.endsWith('.ts') &&
      !isTestPath(file.path),
  );
  if (
    !skipRelated &&
    deletedAiRuntimeSource &&
    !forcedFull &&
    globalDepsTriggers.length === 0 &&
    aiRuntimeTriggers.length === 0
  ) {
    fullReasons.push('deleted source file in packages/ai-runtime/src');
  }

  const aiRuntimeFull =
    forcedFull ||
    globalDepsTriggers.length > 0 ||
    aiRuntimeTriggers.length > 0 ||
    deletedAiRuntimeSource;

  let aiRuntimePlan: ChangedChecksPlan['tests']['aiRuntime'];
  if (noTests) {
    aiRuntimePlan = { mode: 'skip', targets: [], explicitTests: [] };
  } else if (contractsOnly) {
    const contractTests = selectAiRuntimeContracts(paths);
    if (options.rootDir) {
      for (const suite of contractTests) {
        if (!existsSync(path.join(options.rootDir, suite))) {
          throw new Error(`Missing required contract suite: ${suite}`);
        }
      }
    }
    const changedTests = changedFiles
      .filter((file) => file.exists && isRunnableAiRuntimeTestSuite(file.path))
      .map((file) => file.path);
    const explicitTests = [...new Set([...contractTests, ...changedTests])].sort();
    aiRuntimePlan = {
      mode: explicitTests.length ? 'incremental' : 'skip',
      targets: [],
      explicitTests,
    };
  } else if (aiRuntimeFull) {
    aiRuntimePlan = { mode: 'full', targets: [], explicitTests: [] };
  } else {
    const targets = changedFiles
      .filter((file) => file.exists && isAiRuntimeRelatedTarget(file.path))
      .map((file) => file.path);
    const explicitTests = [
      ...new Set(
        NON_IMPORT_AI_RUNTIME_RULES.filter((rule) =>
          paths.some((p) => matchesMappingRule(rule, p)),
        ).flatMap((rule) => [...rule.tests]),
      ),
    ].sort();
    const mode: SuiteMode = targets.length > 0 || explicitTests.length > 0 ? 'incremental' : 'skip';
    aiRuntimePlan = { mode, targets, explicitTests };
  }

  // Tests: Root app Jest
  const appFull = forcedFull || globalDepsTriggers.length > 0 || appTriggers.length > 0;
  let appPlan: ChangedChecksPlan['tests']['app'];
  if (noTests) {
    appPlan = { mode: 'skip', relatedTargets: [], explicitTests: [] };
  } else if (contractsOnly) {
    const contractTests = selectAppContracts(paths);
    if (options.rootDir) {
      for (const suite of contractTests) {
        if (!existsSync(path.join(options.rootDir, suite))) {
          throw new Error(`Missing required contract suite: ${suite}`);
        }
      }
    }
    const changedTests = changedFiles
      .filter((file) => file.exists && isRunnableAppTestSuite(file.path))
      .map((file) => file.path);
    const explicitTests = [...new Set([...contractTests, ...changedTests])].sort();
    appPlan = {
      mode: explicitTests.length ? 'incremental' : 'skip',
      relatedTargets: [],
      explicitTests,
    };
  } else if (appFull) {
    appPlan = { mode: 'full', relatedTargets: [], explicitTests: [] };
  } else {
    const relatedTargets = changedFiles
      .filter((file) => file.exists && isAppJestRelatedTarget(file.path))
      .map((file) => file.path);
    const explicitTests = [
      ...new Set([
        ...NON_IMPORT_APP_RULES.filter((rule) =>
          paths.some((p) => matchesMappingRule(rule, p)),
        ).flatMap((rule) => [...rule.tests]),
        ...(paths.includes('packages/ui/jest-adapters.cjs')
          ? cherryUiAdapterSuites(options.rootDir ?? process.cwd())
          : []),
      ]),
    ].sort();
    const mode: SuiteMode =
      relatedTargets.length > 0 || explicitTests.length > 0 ? 'incremental' : 'skip';
    appPlan = { mode, relatedTargets, explicitTests };
  }

  // Typecheck
  const hasGlobalDepsChange = globalDepsTriggers.length > 0;
  const typecheck = {
    aiRuntime:
      forcedFull ||
      hasGlobalDepsChange ||
      paths.some(
        (p) => p.startsWith('packages/ai-runtime/') || p.startsWith('packages/universal/'),
      ),
    filePreviewWebview:
      forcedFull ||
      hasGlobalDepsChange ||
      paths.some((p) => p.startsWith('packages/file-preview-webview/')),
    mermaidWebview:
      forcedFull ||
      hasGlobalDepsChange ||
      paths.some((p) => p.startsWith('packages/mermaid-webview/')),
    app: forcedFull || paths.some((p) => isAppTypecheckTrigger(p)),
  };

  // Lint
  const lintFull = forcedFull || lintTriggers.length > 0;
  let lintPlan: ChangedChecksPlan['lint'];
  if (lintFull) {
    lintPlan = { mode: 'full', oxlintFiles: [] };
  } else {
    const nonIgnoredJsTs = changedFiles
      .filter(
        (file) =>
          file.exists &&
          JS_TS_FILE_RE.test(file.path) &&
          !isIgnoredByList(file.path, OXLINT_IGNORED_PREFIXES, OXLINT_IGNORED_EXACT),
      )
      .map((file) => file.path);
    const mode: SuiteMode = nonIgnoredJsTs.length > 0 ? 'incremental' : 'skip';
    lintPlan = { mode, oxlintFiles: nonIgnoredJsTs };
  }

  // Format
  const formatFull = forcedFull || formatTriggers.length > 0;
  let formatPlan: ChangedChecksPlan['format'];
  if (formatFull) {
    formatPlan = { mode: 'full', files: [] };
  } else {
    const files = changedFiles
      .filter(
        (file) =>
          file.exists &&
          FORMATTABLE_FILE_RE.test(file.path) &&
          !isIgnoredByList(file.path, OXFMT_IGNORED_PREFIXES, OXFMT_IGNORED_EXACT),
      )
      .map((file) => file.path);
    formatPlan = { mode: files.length > 0 ? 'incremental' : 'skip', files };
  }

  // Specialized checks
  const hasDeletedFile = changedFiles.some((file) => !file.exists);
  const needsSourceCheck = (rule: SourceRule) =>
    forcedFull || paths.some((file) => fullSourceCheck(file) || rule(file));
  const deletedTrackedContractPath = changedFiles.some(
    (file) =>
      !file.exists &&
      (EXPLICIT_CONTRACT_SOURCE_PATHS.includes(file.path) ||
        EXPLICIT_NON_IMPORT_TEST_PATHS.includes(file.path)),
  );
  const specialized = {
    actionlint:
      forcedFull ||
      paths.some((p) => p.startsWith('.github/workflows/') || p === '.github/actionlint.yaml'),
    organization:
      forcedFull ||
      deletedTrackedContractPath ||
      paths.some(
        (p) =>
          p.startsWith('scripts/checks/organization/') ||
          p === 'scripts/changedChecks.ts' ||
          p === 'scripts/oxlint/cherryUiConfig.mts' ||
          p === 'scripts/oxlint/motionExemptions.ts' ||
          (/^(?:src|packages\/(?:ui|ai-runtime)\/src)\//.test(p) &&
            TSX_OR_TS_RE.test(p) &&
            !isTestPath(p)) ||
          p === 'jest.config.js' ||
          p === 'packages/ui/jest-adapters.cjs' ||
          p === 'tsconfig.json' ||
          (p.startsWith('packages/universal/src/') && TSX_OR_TS_RE.test(p) && !isTestPath(p)),
      ),
    registries:
      forcedFull ||
      paths.some(
        (p) =>
          p.startsWith('scripts/checks/registries/') ||
          p.startsWith('packages/mobile-skills/') ||
          p === 'src/frontend/i18n/locales/en-us.json' ||
          (p.startsWith('src/') && TSX_OR_TS_RE.test(p) && !isTestPath(p)) ||
          p.startsWith('src/shared/contracts/') ||
          p.startsWith('src/frontend/appShell/navigationShell/') ||
          p.startsWith('src/frontend/features/'),
      ),
    migrations:
      forcedFull || paths.some((p) => isMigrationInput(p) || p === 'scripts/checkMigrations.ts'),
    i18n: needsSourceCheck(i18nScope),
    uiBoundaries: needsSourceCheck(uiScope),
    aiRuntimeBoundaries: forcedFull || paths.some((p) => p.startsWith('packages/ai-runtime/')),
    designTokens: forcedFull || paths.some((p) => p.startsWith('packages/design-tokens/')),
    appTheme: needsSourceCheck(themeScope),
    icons:
      forcedFull ||
      paths.some(
        (p) =>
          p.startsWith('packages/ui/icons/') ||
          p.startsWith('packages/ui/src/icons-webp/') ||
          p === 'packages/ui/src/scripts/generate-icons.ts' ||
          p === 'packages/ui/src/scripts/check-icons.ts' ||
          p === 'packages/ui/src/scripts/catalog-only-provider-icons.generated.ts',
      ),
    docsLinks:
      forcedFull ||
      hasDeletedFile ||
      paths.some(
        (p) =>
          p.endsWith('.md') ||
          p.startsWith('.agents/skills/') ||
          p === 'scripts/checkDocLinks.ts' ||
          p === 'scripts/skillsCommon.ts',
      ),
    features:
      forcedFull ||
      paths.some(
        (p) =>
          p.startsWith('docs/features/') ||
          p.startsWith('.maestro/flows/') ||
          p === 'scripts/deviceVerify.ts' ||
          p === 'src/shared/data/preference/preferenceTypes.ts' ||
          (!isTestPath(p) &&
            TSX_OR_TS_RE.test(p) &&
            (p.startsWith('src/frontend/') || p.startsWith('packages/ui/src/'))),
      ),
    skills:
      forcedFull ||
      paths.some(
        (p) =>
          p.startsWith('.agents/skills/') ||
          p.startsWith('.claude/skills/') ||
          p === 'scripts/skillsCheck.ts' ||
          p === 'scripts/skillsCommon.ts' ||
          p === 'scripts/skillsSync.ts',
      ),
  };

  const planMode: PlanMode = forcedFull ? 'full' : 'incremental';
  const runTest = aiRuntimePlan.mode !== 'skip' || appPlan.mode !== 'skip';
  const runTypecheck =
    typecheck.aiRuntime ||
    typecheck.filePreviewWebview ||
    typecheck.mermaidWebview ||
    typecheck.app;
  const runActionlint = specialized.actionlint;
  const runNodeLint =
    lintPlan.mode !== 'skip' ||
    formatPlan.mode !== 'skip' ||
    Object.entries(specialized).some(([name, enabled]) => name !== 'actionlint' && enabled);

  return {
    mode: planMode,
    noTests,
    changedFiles,
    fullReasons: [...new Set(fullReasons)],
    tests: {
      aiRuntime: aiRuntimePlan,
      app: appPlan,
    },
    typecheck,
    lint: lintPlan,
    format: formatPlan,
    specialized,
    outputs: {
      mode: planMode,
      run_test: runTest,
      run_typecheck: runTypecheck,
      run_lint: runActionlint || runNodeLint,
      run_actionlint: runActionlint,
      run_node_lint: runNodeLint,
      changed_count: changedFiles.length,
    },
  };
}

function existingExplicitTests(
  rootDir: string | undefined,
  testPaths: readonly string[],
): string[] {
  if (!rootDir) return [...testPaths];
  return testPaths.filter((testPath) => existsSync(path.join(rootDir, testPath)));
}

export function buildExecutionCommands(
  plan: ChangedChecksPlan,
  options: { rootDir?: string; cache?: boolean } = {},
): Record<'test' | 'typecheck' | 'lint', SubprocessCommand[]> {
  const rootDir = options.rootDir;
  const testCommands: SubprocessCommand[] = [];
  const typecheckCommands: SubprocessCommand[] = [];
  const lintCommands: SubprocessCommand[] = [];

  // Tests
  const { aiRuntime, app } = plan.tests;
  if (aiRuntime.mode === 'full' && app.mode === 'full') {
    testCommands.push({
      label: 'Full test suite (ai-runtime + app)',
      command: 'pnpm',
      args: ['test'],
    });
  } else {
    if (aiRuntime.mode === 'full') {
      testCommands.push({
        label: 'Full @cherrystudio/ai-runtime Vitest suite',
        command: 'pnpm',
        args: ['test:ai-runtime'],
      });
    } else if (aiRuntime.mode === 'incremental') {
      const rel = (repoRel: string) =>
        normalizeRepoPath(path.relative('packages/ai-runtime', repoRel));
      const relTargets = aiRuntime.targets.map(rel);
      const relExplicit = existingExplicitTests(rootDir, aiRuntime.explicitTests).map(rel);
      if (relTargets.length > 0) {
        const combined = [...new Set([...relTargets, ...relExplicit])];
        testCommands.push({
          label: `Incremental @cherrystudio/ai-runtime Vitest (${combined.length} target(s))`,
          command: 'pnpm',
          args: [
            '--filter',
            '@cherrystudio/ai-runtime',
            'exec',
            'vitest',
            'related',
            '--run',
            '--passWithNoTests',
            ...combined,
          ],
        });
      } else if (relExplicit.length > 0) {
        testCommands.push({
          label: `Explicit @cherrystudio/ai-runtime Vitest (${relExplicit.length} suite(s))`,
          command: 'pnpm',
          args: ['--filter', '@cherrystudio/ai-runtime', 'exec', 'vitest', 'run', ...relExplicit],
        });
      }
    }

    if (app.mode === 'full') {
      testCommands.push({
        label: 'Full app Jest suite',
        command: 'pnpm',
        args: ['test:app'],
      });
    } else if (app.mode === 'incremental') {
      const validExplicit = existingExplicitTests(rootDir, app.explicitTests);
      if (app.relatedTargets.length === 0 && validExplicit.length > 0) {
        testCommands.push({
          label: `Explicit app Jest suites (${validExplicit.length} suite(s))`,
          command: 'pnpm',
          args: ['exec', 'jest', '--runTestsByPath', ...validExplicit],
        });
      } else if (app.relatedTargets.length > 0) {
        const combined = [...new Set([...app.relatedTargets, ...validExplicit])];
        testCommands.push({
          label: `Incremental app Jest (${combined.length} target(s))`,
          command: 'pnpm',
          args: ['exec', 'jest', '--findRelatedTests', '--passWithNoTests', ...combined],
        });
      }
    }
  }

  // Typecheck
  const { typecheck } = plan;
  if (
    !options.cache &&
    typecheck.aiRuntime &&
    typecheck.filePreviewWebview &&
    typecheck.mermaidWebview &&
    typecheck.app
  ) {
    typecheckCommands.push({
      label: 'Full typecheck (packages + app)',
      command: 'pnpm',
      args: ['typecheck'],
    });
  } else {
    if (typecheck.aiRuntime) {
      typecheckCommands.push({
        label: 'Typecheck @cherrystudio/ai-runtime',
        command: 'pnpm',
        args: ['--filter', '@cherrystudio/ai-runtime', 'typecheck'],
      });
    }
    if (typecheck.filePreviewWebview) {
      typecheckCommands.push({
        label: 'Typecheck @cherrystudio/file-preview-webview',
        command: 'pnpm',
        args: ['--filter', '@cherrystudio/file-preview-webview', 'typecheck'],
      });
    }
    if (typecheck.mermaidWebview) {
      typecheckCommands.push({
        label: 'Typecheck @cherrystudio/mermaid-webview',
        command: 'pnpm',
        args: ['--filter', '@cherrystudio/mermaid-webview', 'typecheck'],
      });
    }
    if (typecheck.app) {
      typecheckCommands.push({
        label: 'Typecheck app',
        command: 'pnpm',
        args: ['typecheck:app'],
      });
    }
  }

  // Lint, format & specialized checks
  if (plan.lint.mode === 'full') {
    lintCommands.push({
      label: 'Full lint (oxlint)',
      command: 'pnpm',
      args: ['lint'],
    });
  } else if (plan.lint.mode === 'incremental' && plan.lint.oxlintFiles.length > 0) {
    lintCommands.push(
      {
        label: `Incremental oxlint (${plan.lint.oxlintFiles.length} file(s))`,
        command: 'pnpm',
        args: ['exec', 'oxlint', ...plan.lint.oxlintFiles],
      },
      {
        label: `Incremental mandatory comment check (${plan.lint.oxlintFiles.length} file(s))`,
        command: 'node',
        args: ['scripts/oxlint/checkMandatoryComments.mts', ...plan.lint.oxlintFiles],
      },
    );
  }

  if (plan.format.mode === 'full') {
    lintCommands.push({
      label: 'Full format check',
      command: 'pnpm',
      args: ['format:check'],
    });
  } else if (plan.format.mode === 'incremental' && plan.format.files.length > 0) {
    lintCommands.push({
      label: `Incremental format check (${plan.format.files.length} file(s))`,
      command: 'pnpm',
      args: ['exec', 'oxfmt', '--check', '--no-error-on-unmatched-pattern', ...plan.format.files],
    });
  }

  // No arguments requests the complete check. Git reports a rename as deletion plus addition.
  const sourceArgs = (scope: SourceRule) => {
    if (plan.mode === 'full') return [];
    const files: string[] = [];
    for (const file of plan.changedFiles) {
      const selected = scope(file.path);
      if (fullSourceCheck(file.path) || selected === 'full' || (selected && !file.exists))
        return [];
      if (selected) files.push(file.path);
    }
    return files;
  };
  const { specialized } = plan;
  if (specialized.organization) {
    lintCommands.push({
      label: 'Code organization check',
      command: 'node',
      args: ['scripts/checks/organization/index.ts'],
    });
  }
  if (specialized.registries) {
    lintCommands.push({
      label: 'Registry integrity check',
      command: 'node',
      args: ['scripts/checks/registries/index.ts'],
    });
  }
  if (specialized.migrations) {
    lintCommands.push({
      label: 'Migration integrity check',
      command: 'node',
      args: ['scripts/checkMigrations.ts'],
    });
  }
  if (specialized.i18n) {
    lintCommands.push({
      label: 'Translation check',
      command: 'pnpm',
      args: ['i18n:check', ...sourceArgs(i18nScope)],
    });
  }
  if (specialized.uiBoundaries) {
    lintCommands.push({
      label: 'UI boundary check',
      command: 'pnpm',
      args: ['ui:check-boundaries', ...sourceArgs(uiScope)],
    });
  }
  if (specialized.aiRuntimeBoundaries) {
    lintCommands.push({
      label: 'AI runtime boundary check',
      command: 'pnpm',
      args: ['--filter', '@cherrystudio/ai-runtime', 'check:boundaries'],
    });
  }
  if (specialized.designTokens && specialized.appTheme && specialized.icons) {
    lintCommands.push({
      label: 'Full design contract check',
      command: 'pnpm',
      args: ['design:check'],
    });
  } else {
    if (specialized.designTokens) {
      lintCommands.push({
        label: 'Design tokens check',
        command: 'pnpm',
        args: ['exec', 'tsx', 'packages/design-tokens/scripts/check.ts'],
      });
    }
    if (specialized.appTheme) {
      lintCommands.push({
        label: 'App theme check',
        command: 'pnpm',
        args: [
          'exec',
          'tsx',
          'packages/design-tokens/scripts/check-app-theme.ts',
          ...sourceArgs(themeScope),
        ],
      });
    }
    if (specialized.icons) {
      lintCommands.push({
        label: 'Generated icons check',
        command: 'pnpm',
        args: ['exec', 'tsx', 'packages/ui/src/scripts/check-icons.ts'],
      });
    }
  }
  if (specialized.docsLinks) {
    lintCommands.push({
      label: 'Documentation link check',
      command: 'pnpm',
      args: ['docs:check-links'],
    });
  }
  if (specialized.features) {
    lintCommands.push({ label: 'Feature map check', command: 'pnpm', args: ['verify:features'] });
  }
  if (specialized.skills) {
    lintCommands.push({ label: 'Skill check', command: 'pnpm', args: ['skills:check'] });
  }

  if (options.cache) {
    for (const step of [...typecheckCommands, ...lintCommands]) {
      const [script, ...args] = step.args;
      if (step.command !== 'pnpm' || (script !== 'typecheck:app' && script !== 'i18n:check'))
        continue;
      step.args = ['dlx', '--package=vite-plus@1.10.0', 'vp', 'run', `cached:${script}`, ...args];
    }
  }

  return {
    test: testCommands,
    typecheck: typecheckCommands,
    lint: lintCommands,
  };
}

export function formatGithubOutputs(plan: ChangedChecksPlan): string {
  return [
    `mode=${plan.outputs.mode}`,
    `run_test=${plan.outputs.run_test}`,
    `run_typecheck=${plan.outputs.run_typecheck}`,
    `run_lint=${plan.outputs.run_lint}`,
    `run_actionlint=${plan.outputs.run_actionlint}`,
    `run_node_lint=${plan.outputs.run_node_lint}`,
    `changed_count=${plan.outputs.changed_count}`,
    '',
  ].join('\n');
}

export function formatGithubStepSummary(plan: ChangedChecksPlan): string {
  const activeSpecialized = Object.entries(plan.specialized)
    .filter(([, enabled]) => enabled)
    .map(([name]) => name);
  const typecheckTargets = [
    plan.typecheck.aiRuntime ? 'ai-runtime' : null,
    plan.typecheck.filePreviewWebview ? 'file-preview-webview' : null,
    plan.typecheck.mermaidWebview ? 'mermaid-webview' : null,
    plan.typecheck.app ? 'app' : null,
  ].filter((item): item is string => item !== null);

  const lines = [
    `### Change-Aware Check Plan (\`${plan.mode}\`)`,
    '',
    `- Changed files: \`${plan.outputs.changed_count}\``,
    plan.noTests
      ? '- Tests: _skipped (--no-tests)_'
      : `- Tests: ai-runtime=\`${plan.tests.aiRuntime.mode}\`, app=\`${plan.tests.app.mode}\``,
    `- Typecheck: ${typecheckTargets.length > 0 ? typecheckTargets.map((t) => `\`${t}\``).join(', ') : '_skipped_'}`,
    `- Lint / Format: lint=\`${plan.lint.mode}\`, format=\`${plan.format.mode}\``,
    `- Specialized checks: ${activeSpecialized.length > 0 ? activeSpecialized.map((s) => `\`${s}\``).join(', ') : '_none_'}`,
  ];

  if (plan.fullReasons.length > 0) {
    lines.push(`- Full triggers: ${plan.fullReasons.map((r) => `\`${r}\``).join(', ')}`);
  }

  lines.push('');
  return lines.join('\n');
}

export function parseCliArgs(argv: readonly string[]): ParsedCliArgs {
  const args = argv[0] === '--' ? argv.slice(1) : [...argv];
  let command: CheckCommand | undefined;
  let base: string | undefined;
  let head: string | undefined;
  let full = false;
  let cache = false;
  let noTests = false;
  let contractsOnly = false;
  let json = false;
  let dryRun = false;
  let githubOutputs = false;

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--full') {
      full = true;
    } else if (arg === '--cache') {
      cache = true;
    } else if (arg === '--contracts-only') {
      contractsOnly = true;
    } else if (arg === '--no-tests') {
      noTests = true;
    } else if (arg === '--json') {
      json = true;
    } else if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--github-outputs') {
      githubOutputs = true;
    } else if (arg === '--base') {
      index += 1;
      base = args[index];
      if (!base) throw new Error('--base requires a ref argument');
    } else if (arg.startsWith('--base=')) {
      base = arg.slice('--base='.length);
      if (!base) throw new Error('--base requires a ref argument');
    } else if (arg === '--head') {
      index += 1;
      head = args[index];
      if (!head) throw new Error('--head requires a ref argument');
    } else if (arg.startsWith('--head=')) {
      head = arg.slice('--head='.length);
      if (!head) throw new Error('--head requires a ref argument');
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`);
    } else if (!command && VALID_COMMANDS.has(arg as CheckCommand)) {
      command = arg as CheckCommand;
    } else {
      throw new Error(`Unexpected argument: ${arg}`);
    }
  }

  if (!command) {
    throw new Error(
      'Usage: node scripts/changedChecks.ts <plan|test|typecheck|lint|all> [--base <ref>] [--head <ref>] [--full] [--cache] [--no-tests | --contracts-only] [--json] [--dry-run] [--github-outputs]',
    );
  }

  if (contractsOnly && (noTests || full)) {
    throw new Error('--contracts-only cannot be combined with --no-tests or --full');
  }

  return { command, base, head, full, cache, noTests, contractsOnly, json, dryRun, githubOutputs };
}

function executeSubprocess(step: SubprocessCommand, rootDir: string, dryRun: boolean): number {
  const rendered = `${step.command} ${step.args.join(' ')}`;
  if (dryRun) {
    console.log(`[dry-run] ${step.label}: ${rendered}`);
    return 0;
  }

  console.log(`\n==> ${step.label}\n$ ${rendered}`);
  const result = spawnSync(step.command, step.args, {
    cwd: step.cwd ?? rootDir,
    stdio: 'inherit',
  });
  if (result.error) {
    console.error(`Failed to start "${step.command}": ${result.error.message}`);
    return 1;
  }
  if (result.signal) {
    console.error(`"${rendered}" terminated by signal ${result.signal}`);
    return 1;
  }
  return result.status ?? 1;
}

export function runCli(argv: readonly string[], rootDir = defaultRepoRoot()): number {
  const parsed = parseCliArgs(argv);
  const collected = parsed.full
    ? { files: [], fallbackFull: false, fallbackReasons: [] }
    : collectChangedFiles({ rootDir, base: parsed.base, head: parsed.head });

  for (const reason of collected.fallbackReasons) {
    console.warn(`[changedChecks] Falling back to full checks: ${reason}`);
  }

  const plan = planChangedChecks(collected.files, {
    rootDir,
    full: parsed.full || collected.fallbackFull,
    noTests: parsed.noTests,
    contractsOnly: parsed.contractsOnly,
    fallbackReasons: collected.fallbackReasons,
  });

  if (parsed.command === 'plan') {
    if (parsed.githubOutputs) {
      if (process.env.GITHUB_OUTPUT) {
        appendFileSync(process.env.GITHUB_OUTPUT, formatGithubOutputs(plan));
      }
      if (process.env.GITHUB_STEP_SUMMARY) {
        appendFileSync(process.env.GITHUB_STEP_SUMMARY, formatGithubStepSummary(plan));
      }
    }

    if (parsed.json) {
      console.log(JSON.stringify(plan, null, 2));
    } else {
      console.log(formatGithubStepSummary(plan).trimEnd());
    }
    return 0;
  }

  const commandsByGroup = buildExecutionCommands(plan, { rootDir, cache: parsed.cache });
  const selectedGroups: ('lint' | 'typecheck' | 'test')[] =
    parsed.command === 'all' ? ['lint', 'typecheck', 'test'] : [parsed.command];

  const steps = selectedGroups.flatMap((group) => commandsByGroup[group]);
  if (steps.length === 0) {
    console.log(`No ${parsed.command} checks affected by current changes.`);
    return 0;
  }

  for (const step of steps) {
    const code = executeSubprocess(step, rootDir, parsed.dryRun);
    if (code !== 0) return code;
  }

  return 0;
}

function isEntrypoint(): boolean {
  if (process.env.JEST_WORKER_ID !== undefined) {
    return false;
  }
  if (typeof require !== 'undefined' && typeof module !== 'undefined') {
    return require.main === module;
  }
  const entry = process.argv[1];
  return Boolean(
    entry && path.resolve(entry).endsWith(`${path.sep}scripts${path.sep}changedChecks.ts`),
  );
}

if (isEntrypoint()) {
  try {
    process.exitCode = runCli(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
