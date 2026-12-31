import { readdirSync } from 'node:fs';
import path from 'node:path';

import { defineConfig, type OxlintConfig, type OxlintOverride } from 'oxlint';

import {
  appSourceFiles,
  uiImportOverrides,
  uiPackageFiles,
  uiRuleOverrides,
} from './scripts/oxlint/cherryUiConfig.mts';
import {
  GLOBAL_MANDATORY_RULES,
  PRODUCTION_MANDATORY_RULES,
} from './scripts/oxlint/mandatoryRules.mts';

const defaultRepoRoot = path.resolve(import.meta.dirname);

// Layer dependency direction from the current architecture reference:
// app -> {bootstrap, frontend, shared}
// bootstrap -> {backend, frontend, shared}
// frontend -> {frontend, shared}
// backend -> {backend, shared}
// backend internals: ai -> {services, data}; services -> data
// shared -> shared
// packages/universal (@cherrystudio/universal) sits below every layer: any layer
// may import it, it must not import app code or react/react-native/expo.

const retiredRootPatterns = [
  'ai',
  'components',
  'core',
  'data',
  'features',
  'hooks',
  'i18n',
  'mocks',
  'polyfills',
  'runtime',
  'services',
  'styles',
  'utils',
].flatMap((root) => [`@/${root}`, `@/${root}/*`, `@/${root}/*/**`]);

const universalDataTombstone = {
  group: [
    '@cherrystudio/universal/data/api/*',
    '@cherrystudio/universal/data/api/*/**',
    '@cherrystudio/universal/data/cache/*',
    '@cherrystudio/universal/data/preference',
    '@cherrystudio/universal/data/preference/*',
    '@cherrystudio/universal/data/presets/*',
    '@cherrystudio/universal/data/types',
    '@cherrystudio/universal/data/types/*',
  ],
  message:
    'The mobile data layer moved out of packages/universal. Import @/shared/data/* instead; the entity types packages/ai-runtime still shares are re-exported from @/shared/data/types.',
};

const tombstonePatterns = [
  {
    group: retiredRootPatterns,
    message:
      'This root path is retired. Import from @/frontend, @/backend, @/shared, or @/bootstrap.',
  },
  {
    group: ['@/config/constants'],
    message: 'Constants now live in the owning layer under its utils directory.',
  },
  {
    group: ['@shared/*', '@shared/*/**'],
    message:
      '@shared/* is the package-internal alias inside packages/universal (it matches desktop verbatim); app code imports @cherrystudio/universal/*.',
  },
  {
    group: ['@ui', '@ui/*', '@ui/*/**'],
    message:
      '@ui/* is the package-internal alias inside packages/ui/src; import from public @cherrystudio/ui/* entry points instead.',
  },
  {
    group: ['@/shared/domain', '@/shared/domain/*', '@/shared/domain/*/**'],
    message:
      'The generic shared domain root was retired. Use @cherrystudio/universal/ai for AI rules, @/shared/data for data vocabulary, or @cherrystudio/universal/utils and @/shared/utils for pure helpers.',
  },
  universalDataTombstone,
  {
    group: ['@/screens', '@/screens/*', '@/screens/*/**'],
    message: 'Screens moved to @/frontend/features/<name>.',
  },
  {
    group: [
      '@/bootstrap/DataProvider',
      '@/bootstrap/InitialDataGate',
      '@/bootstrap/createDataServices',
    ],
    message: 'Use AppBootstrapProvider/AppBootstrapGate; the concrete backend graph is private.',
  },
  {
    group: [
      '@/bootstrap/AppBootstrapGate',
      '@/bootstrap/AppBootstrapProvider',
      '@/bootstrap/appRuntime',
      '@/bootstrap/createAppBootstrapRuntime',
      '@/bootstrap/createBackend',
      '@/bootstrap/createBackendServices',
      '@/bootstrap/polyfills',
      '@/bootstrap/polyfills/*',
      '@/bootstrap/polyfills/*/**',
    ],
    message:
      'Bootstrap is split by ownership. Use @/bootstrap for its public React interface, or the preboot, composition, and runtime directories internally.',
  },
  {
    group: [
      '@/backend/application',
      '@/backend/application/*',
      '@/backend/application/*/**',
      '@/backend/infrastructure',
      '@/backend/infrastructure/*',
      '@/backend/infrastructure/*/**',
    ],
    message: 'Use @/backend/ai, @/backend/data, or @/backend/services.',
  },
  {
    group: [
      '@/bootstrap/createMobileBackend',
      '@/shared/contracts/mobileBackend',
      '@/shared/contracts/assistants',
      '@/shared/contracts/files',
      '@/shared/contracts/pins',
      '@/shared/contracts/preferences',
      '@/shared/contracts/topics',
    ],
    message:
      'Resource data moved to shared/data and the Data API. shared/contracts now contains workflow/session capabilities only.',
  },
  {
    group: ['heroui-native/*', 'heroui-native/*/**'],
    message: 'heroui-native has been retired. Use primitives from @cherrystudio/ui/components.',
  },
];

const directExpoHapticsImport = {
  name: 'expo-haptics',
  message:
    'Use haptics or triggerHaptic from @cherrystudio/ui/haptics for cross-platform feedback.',
};

const directExpoWebBrowserImport = {
  name: 'expo-web-browser',
  message:
    'Use openExternalUrl, openInAppBrowser, or openAuthBrowserSession from @/frontend/utils/openExternalUrl.',
};

const retiredImports = [
  directExpoHapticsImport,
  directExpoWebBrowserImport,
  {
    name: 'heroui-native',
    message: 'heroui-native has been retired. Use primitives from @cherrystudio/ui/components.',
  },
  {
    name: '@/frontend/data',
    importNames: ['useDataModule'],
    message: 'Use the typed Data API hooks: useQuery, useMutation, or useInfiniteQuery.',
  },
  {
    name: '@/shared/contracts',
    importNames: [
      'AssistantsBackend',
      'FilesBackend',
      'MobileBackend',
      'MobileBackendModule',
      'MobileBackendModuleKey',
      'PinsBackend',
      'PreferencesBackend',
      'TopicsBackend',
    ],
    message:
      'Resource interfaces moved to shared/data; Backend now contains workflow/session modules only.',
  },
];

const appImportScopes = [
  {
    files: appSourceFiles,
    paths: retiredImports,
    patterns: tombstonePatterns,
  },
  {
    // Entity declarations stay in packages/universal while packages/ai-runtime imports them.
    files: ['src/shared/data/types/*/index.ts'],
    paths: retiredImports,
    patterns: tombstonePatterns.filter((pattern) => pattern !== universalDataTombstone),
  },
  {
    files: [
      'src/frontend/utils/openExternalUrl.ts',
      'src/frontend/utils/__tests__/openExternalUrl.test.ts',
    ],
    paths: retiredImports.filter((entry) => entry !== directExpoWebBrowserImport),
    patterns: tombstonePatterns,
  },
];

const aliasRoots = (roots: readonly string[]) =>
  roots.flatMap((root) => [`@/${root}`, `@/${root}/*`, `@/${root}/*/**`]);

// Protect these deliberate public entries without banning all deep imports.
// Provider injection stays available to bootstrap, data internals, and test files.
const frontendPublicSurfaceZones = [
  {
    target: ['src/app', 'src/frontend/!(data)/**/!(*.test).{ts,tsx}'],
    from: [
      'src/frontend/data/DataApiProvider/index.tsx',
      'src/frontend/data/BackendProvider/index.tsx',
    ],
    message:
      'Import useApiClient and useBackendModule from @/frontend/data. Bootstrap owns provider injection.',
  },
  {
    target: [
      'src/app',
      'src/frontend/!(components)/**/*',
      'src/frontend/components/!(ModelPicker)/**/*',
    ],
    from: [
      'src/frontend/components/ModelPicker/components',
      'src/frontend/components/ModelPicker/hooks',
      'src/frontend/components/ModelPicker/utils',
    ],
    message:
      'Import ModelPicker UI from @/frontend/components/ModelPicker or capability badges from its /badges entry.',
  },
  {
    target: [
      'src/app',
      'src/frontend/!(components)/**/*',
      'src/frontend/components/!(AgentEditor)/**/*',
    ],
    from: [
      'src/frontend/components/AgentEditor/components',
      'src/frontend/components/AgentEditor/hooks',
      'src/frontend/components/AgentEditor/utils',
    ],
    message: 'Import the shared Agent form from @/frontend/components/AgentEditor.',
  },
  {
    target: [
      'src/app',
      'src/bootstrap/runtime',
      'src/bootstrap/components',
      'src/frontend/!(appShell)/**/*',
      'src/frontend/appShell/!(navigationShell)/**/*',
    ],
    from: 'src/frontend/appShell/navigationShell',
    except: ['./index.ts', './state.ts'],
    message:
      'Import navigation shell UI from @/frontend/appShell/navigationShell or state and layout contracts from @/frontend/appShell/navigationShell/state.',
  },
  {
    target: [
      'src/app',
      'src/bootstrap/runtime',
      'src/bootstrap/components',
      'src/frontend/!(appShell)/**/*',
      'src/frontend/appShell/!(featureGuide)/**/*',
    ],
    from: 'src/frontend/appShell/featureGuide',
    except: ['./index.ts'],
    message: 'Import the feature guide public API from @/frontend/appShell/featureGuide.',
  },
];

const httpTestFiles = ['**/__tests__/**', '**/*.{test,spec}.*'];
const backendPublicSurfaceZones = [
  {
    target: ['src/bootstrap', 'src/backend'],
    excludeTargets: ['src/backend/services/http', ...httpTestFiles],
    from: 'src/backend/services/http',
    except: ['./index.ts'],
    message:
      'Import createHttpClient, createFetchBridge and HTTP types from @/backend/services/http. Transport internals are private.',
  },
  {
    target: [
      'src/bootstrap',
      'src/backend/!(ai)/**/*',
      'src/backend/ai/!(agent)/**/*',
      'src/backend/ai/agent/!(diagnostics)/**/*',
    ],
    from: 'src/backend/ai/agent/diagnostics',
    except: ['./index.ts'],
    message:
      'Import the diagnostic Agent from @/backend/ai/agent/diagnostics; its definition and tool adapters are private.',
  },
];

// Each native response owner and its reason are listed in src/backend/services/http/README.md.
const expoFetchOwners = [
  'src/backend/services/http/httpFetch.ts',
  'src/backend/ai/AiService.ts',
  'src/backend/ai/agent/runtime/pi/piModelResolver.ts',
  'src/backend/ai/mcp/mcpProtocolClient.ts',
  'src/backend/services/builtInMcp/transport/createOfficialMcpClient.ts',
  'src/backend/services/cloud/CloudRuntime.ts',
  'src/backend/services/documentExport/resolveDocumentAssets.ts',
  'src/backend/services/enterprise/teamAgent/createEnterpriseTeamAdapter.ts',
  'src/backend/services/mcp/index.ts',
];

type BoundaryPattern = {
  group?: string[];
  regex?: string;
  message: string;
};

type BoundaryZone = {
  target: string | string[];
  excludeTargets?: string[];
  from: string | string[];
  except?: string[];
  message: string;
};

const layerPattern = (roots: readonly string[], message: string): BoundaryPattern => ({
  group: aliasRoots(roots),
  message,
});

const backendLayer = layerPattern(
  ['app', 'bootstrap', 'frontend'],
  'Backend may depend only on backend and shared modules. Bootstrap owns cross-layer assembly.',
);

const enterpriseIsolation = layerPattern(
  ['backend/services/enterprise'],
  'Enterprise implementations stay behind shared contracts. Only bootstrap and service registration assemble them.',
);

const backendServicesLayer: BoundaryPattern = {
  group: aliasRoots(['backend/ai']),
  message:
    'Backend services receive AI capabilities through constructor interfaces; bootstrap owns concrete assembly.',
};

const modelSdkPackages: BoundaryPattern = {
  regex: '^(?:ai(?:/|$)|@ai-sdk/|@cherrystudio/(?:ai-core|ai-sdk-provider)(?:/|$))',
  message:
    'Keep SDKs in backend/ai. Have bootstrap inject the required text, image or catalog operation into the workflow. Pass results to persistence. See src/backend/ai/README.md.',
};

const backendDataLayer: BoundaryPattern = {
  group: aliasRoots(['backend/ai', 'backend/services']),
  message: 'Backend data modules must not depend on AI or general backend services.',
};

// The lifecycle core sits below every backend module: data services resolve
// `DbService` through `application`, so anything the core imported would become
// a cycle. `serviceRegistry/index.ts` is exempted below because registration *is*
// assembly — it is the one place that names concrete classes.
const backendCoreLayer: BoundaryPattern = {
  group: aliasRoots(['backend/ai', 'backend/data', 'backend/services']),
  message:
    'The lifecycle core must not depend on the modules it manages. Register concrete services in serviceRegistry/index.ts instead.',
};

const runtimeContractLayer: BoundaryPattern = {
  group: aliasRoots(['backend/data', 'backend/services']),
  message:
    'The Agent Runtime contract must not depend on persistence or the Data API; the Host adapts them.',
};

// Pi isolation (Success Criterion 1 in docs/references/ai/target-architecture.md):
// outside the Pi zone, backend code reaches Pi only through the AgentRuntime
// contract. Relative specifiers bypass alias globs, so the raw directory name is banned as well.
const piZoneFiles = ['src/backend/ai/agent/runtime/pi/**/*.{ts,tsx}'];

const piIsolationMessage =
  'Pi is one Runtime implementation. Depend on the AgentRuntime contract; only agent/runtime/pi may name Pi modules or @earendil-works packages.';
const piIsolation: BoundaryPattern[] = [
  {
    regex: '^@earendil-works/',
    message: piIsolationMessage,
  },
  {
    group: [...aliasRoots(['backend/ai/agent/runtime/pi']), '**/pi', '**/pi/**'],
    message: piIsolationMessage,
  },
];

// `generation/` is the private implementation of AiService: the AI SDK path
// for non-conversation work. Only `AiService.ts` may reach into it.
const aiSdkGenerationZoneFiles = [
  'src/backend/ai/AiService.ts',
  'src/backend/ai/generation/**/*.{ts,tsx}',
  'src/backend/ai/__tests__/**/*.{ts,tsx}',
];

const aiSdkGenerationPrivacy: BoundaryPattern = {
  group: [...aliasRoots(['backend/ai/generation']), '**/generation', '**/generation/**'],
  message:
    'generation/ is AiService private implementation. Depend on AiService instead of its AI SDK internals.',
};

const frontendLayer = layerPattern(
  ['app', 'backend', 'bootstrap'],
  'Frontend may depend only on frontend and shared modules. Use Data API hooks for resources, preference hooks for settings, and useBackendModule() for workflows.',
);

const frontendSharedLayer = layerPattern(
  ['frontend/features'],
  'Shared frontend modules must not depend on pages; move the shared capability down instead.',
);

const frontendImplementationPackages: BoundaryPattern = {
  regex:
    '^(?:ai(?:/|$)|@ai-sdk/|@earendil-works/|@cherrystudio/(?:ai-core|ai-runtime|ai-sdk-provider)(?:/|$)|drizzle-orm(?:/|$)|expo-sqlite(?:/|$))',
  message:
    'Frontend consumes Data API and workflow contracts; AI SDK and database implementations belong to backend.',
};

const sharedLayer = layerPattern(
  ['app', 'backend', 'bootstrap', 'frontend'],
  'Shared modules must not depend on an upper layer.',
);

const sharedPlatformIndependence: BoundaryPattern = {
  regex: '^(?:react(?:/|$)|react-native(?:[-/]|$)|expo(?:[-/]|$)|@expo/)',
  message: 'These shared modules must remain platform- and React-independent.',
};

const sharedFrontendDirectories = [
  'src/frontend/appShell/**/*.{ts,tsx}',
  'src/frontend/components/**/*.{ts,tsx}',
  'src/frontend/data/**/*.{ts,tsx}',
  'src/frontend/hooks/**/*.{ts,tsx}',
  'src/frontend/i18n/**/*.{ts,tsx}',
  'src/frontend/types/**/*.{ts,tsx}',
  'src/frontend/utils/**/*.{ts,tsx}',
];

const toSortedRestriction = {
  property: 'toSorted',
  message: 'Hermes lacks Array.prototype.toSorted. Sort a copy with [...items].sort().',
};

const pageRawSchedulingMessage = {
  setTimeout:
    'Do not call raw setTimeout in page code. Use useDebouncedValue, useTransientValue, createDebouncedAction, createScheduledFlush, or yieldToRuntime from shared building blocks.',
  setInterval:
    'Do not call raw setInterval in page code. Use useElapsedTime or a shared hook in src/frontend/hooks.',
  requestAnimationFrame:
    'Do not call raw requestAnimationFrame in page code. Prefer declarative layout/state, or use useNextFrame / createFrameLoop.',
};

const pageRawSchedulingPropertyRestrictions = ['globalThis', 'window', 'global'].flatMap((object) =>
  Object.entries(pageRawSchedulingMessage).map(([property, message]) => ({
    object,
    property,
    message,
  })),
);

export function createOxlintConfig(options?: {
  projectRoot?: string;
  resolveRoot?: string;
}): OxlintConfig {
  const projectRoot = options?.projectRoot ? path.resolve(options.projectRoot) : defaultRepoRoot;
  const resolveRoot = options?.resolveRoot ? path.resolve(options.resolveRoot) : projectRoot;
  const pluginDir = path.join(resolveRoot, 'scripts/oxlint/plugins');

  // Each feature root is a page tree. Imports within it are allowed; independent
  // pages must move shared code to a neutral owner, including type-only imports.
  const frontendPageZones: BoundaryZone[] = readdirSync(
    path.join(resolveRoot, 'src/frontend/features'),
    { withFileTypes: true },
  )
    .filter((entry) => entry.isDirectory())
    .map((entry) => ({
      target: `src/frontend/features/${entry.name}`,
      from: 'src/frontend/features',
      except: [`./${entry.name}`],
      message:
        'Independent page trees must not import each other. Move shared capabilities to frontend components, hooks, data, or utils.',
    }));

  const restrictedBoundaryRules = (
    patterns: BoundaryPattern[],
    zones: BoundaryZone[] = [],
  ): OxlintOverride['rules'] => ({
    'cherry-boundaries/no-restricted-paths': [
      'error',
      {
        basePath: projectRoot,
        resolveRoot,
        patterns,
        zones: [
          ...frontendPublicSurfaceZones,
          ...backendPublicSurfaceZones,
          ...patterns.flatMap((pattern) =>
            (pattern.group ?? [])
              .filter((entry) => entry.startsWith('@/') && !entry.includes('*'))
              .map((entry) => ({
                target: '.',
                from: `src/${entry.slice(2)}`,
                message: pattern.message,
              })),
          ),
          ...zones,
        ],
      },
    ],
  });

  const restrictedImports = (
    files: string[],
    patterns: BoundaryPattern[],
    zones: BoundaryZone[] = [],
    excludeFiles?: string[],
  ): OxlintOverride => ({
    files,
    ...(excludeFiles ? { excludeFiles } : {}),
    rules: restrictedBoundaryRules(patterns, zones),
  });

  const plugins: OxlintConfig['plugins'] = ['react', 'typescript', 'import', 'unicorn', 'oxc'];

  return {
    options: { reportUnusedDisableDirectives: 'error' },
    plugins,
    jsPlugins: [
      { name: 'cherry', specifier: path.join(pluginDir, 'cherry.cjs') },
      { name: 'cherry-boundaries', specifier: path.join(pluginDir, 'cherry-boundaries.cjs') },
      { name: 'cherry-haptics', specifier: path.join(pluginDir, 'cherry-haptics.cjs') },
      { name: 'cherry-motion', specifier: path.join(pluginDir, 'cherry-motion.cjs') },
      { name: 'cherry-navigation', specifier: path.join(pluginDir, 'cherry-navigation.cjs') },
      { name: 'cherry-page', specifier: path.join(pluginDir, 'cherry-page.cjs') },
      { name: 'cherry-reanimated', specifier: path.join(pluginDir, 'cherry-reanimated.cjs') },
      { name: 'cherry-ui', specifier: path.join(pluginDir, 'cherry-ui.cjs') },
      { name: 'expo', specifier: path.join(pluginDir, 'expo.cjs') },
    ],
    categories: {
      correctness: 'error',
      suspicious: 'warn',
      perf: 'warn',
    },
    ignorePatterns: [
      '.agents/**',
      '.context/**',
      '.expo/**',
      '.rnstorybook/storybook.requires.ts',
      '.vscode/**',
      'android/**',
      'ios/**',
      'assets/**',
      'patches/**',
      'dist/**',
      'web-build/**',
      'packages/design-tokens/src/styles/**',
      'packages/ui/src/icons-webp/general/**',
      'packages/ui/src/icons-webp/models/**',
      'packages/ui/src/icons-webp/providers/**',
      'packages/ui/src/icons/desktop-routing.ts',
      'src/types/uniwind-types.d.ts',
    ],
    rules: {
      'react-in-jsx-scope': 'off',
      'eslint/no-await-in-loop': 'off',
      'unicorn/no-array-sort': 'off',
      'unicorn/consistent-function-scoping': 'off',
      'oxc/no-map-spread': 'off',
      'eslint/no-underscore-dangle': 'off',
      'eslint/no-shadow': 'off',
      'import/no-unassigned-import': 'off',
      'unicorn/no-useless-spread': 'off',
      'unicorn/no-new-array': 'off',
      'eslint/no-control-regex': 'off',
      'unicorn/no-useless-fallback-in-spread': 'warn',
      'unicorn/no-abusive-eslint-disable': 'error',
      // Reanimated SharedValue.value mutation is idiomatic inside worklets and gesture callbacks.
      'react/immutability': 'off',
      'react/exhaustive-effect-dependencies': 'off',
      'react/capitalized-calls': 'off',
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      'react/display-name': 'error',
      'react/jsx-no-constructed-context-values': 'error',
      'react/no-unstable-nested-components': [
        'error',
        { propNamePattern: '{render*,fallback,children}' },
      ],
      'react/no-unescaped-entities': 'error',
      'react/require-render-return': 'error',
      'react/jsx-no-comment-textnodes': 'error',
      'react/no-unknown-property': 'warn',
      'import/export': 'error',
      eqeqeq: ['warn', 'smart'],
      'unicode-bom': 'warn',
      'typescript/no-empty-object-type': 'warn',
      'typescript/consistent-type-assertions': ['warn', { assertionStyle: 'as' }],
      'no-unused-expressions': [
        'error',
        {
          enforceForJSX: true,
          allowShortCircuit: false,
          allowTernary: false,
          allowTaggedTemplates: false,
        },
      ],
      'no-var': 'error',
      'cherry/require-todo-issue-ref': 'error',
      'cherry/no-disable-mandatory-rules': ['error', GLOBAL_MANDATORY_RULES],
    },
    overrides: [
      {
        files: [
          'src/**/*.{js,jsx,mjs,cjs,ts,tsx}',
          'packages/ui/src/**/*.{js,jsx,mjs,cjs,ts,tsx}',
          'packages/universal/src/**/*.{js,jsx,mjs,cjs,ts,tsx}',
        ],
        rules: {
          'import/first': 'warn',
          'import/no-duplicates': 'warn',
          'typescript/array-type': ['warn', { default: 'array' }],
        },
      },
      {
        files: ['src/**/*.{js,jsx,mjs,cjs,ts,tsx}', 'packages/ui/src/**/*.{js,jsx,mjs,cjs,ts,tsx}'],
        excludeFiles: ['packages/ui/src/scripts/**'],
        rules: {
          'expo/use-dom-exports': 'error',
          'expo/no-env-var-destructuring': 'error',
          'expo/no-dynamic-env-var': 'error',
        },
      },
      {
        // Jest runs on Node, which has toSorted, but the app's Hermes engine does not.
        files: [
          'src/**/*.{js,jsx,mjs,cjs,ts,tsx}',
          'packages/ui/src/**/*.{js,jsx,mjs,cjs,ts,tsx}',
          'packages/universal/src/**/*.{js,jsx,mjs,cjs,ts,tsx}',
          'packages/ai-runtime/src/**/*.{js,jsx,mjs,cjs,ts,tsx}',
        ],
        excludeFiles: ['packages/ui/src/scripts/**'],
        rules: {
          'no-restricted-properties': ['error', toSortedRestriction],
        },
      },
      {
        // Verify wildcard-declared static assets (.css, .sql, images) exist with exact casing on TS files.
        files: [
          'src/**/*.{ts,tsx}',
          'packages/ui/src/**/*.{ts,tsx}',
          'packages/universal/src/**/*.{ts,tsx}',
        ],
        rules: {
          'cherry-boundaries/no-unresolved': [
            'error',
            { basePath: projectRoot, resolveRoot, assetsOnly: true },
          ],
        },
      },
      {
        files: [
          'src/**/*.{js,jsx,mjs,cjs}',
          'packages/ui/src/**/*.{js,jsx,mjs,cjs}',
          'packages/universal/src/**/*.{js,jsx,mjs,cjs}',
        ],
        excludeFiles: [
          '**/__tests__/**',
          '**/*.test.{js,jsx,mjs,cjs}',
          'packages/ui/src/scripts/**',
        ],
        env: { browser: true, es2024: true },
        globals: {
          __DEV__: 'readonly',
          ErrorUtils: 'readonly',
          global: 'readonly',
          process: 'readonly',
        },
        rules: {
          'no-undef': 'error',
          'no-redeclare': ['warn', { builtinGlobals: false }],
          'cherry-boundaries/no-unresolved': ['error', { basePath: projectRoot, resolveRoot }],
        },
      },
      {
        files: [
          'src/**/__tests__/**/*.{js,jsx,mjs,cjs}',
          'src/**/*.test.{js,jsx,mjs,cjs}',
          'packages/ui/src/**/__tests__/**/*.{js,jsx,mjs,cjs}',
          'packages/ui/src/**/*.test.{js,jsx,mjs,cjs}',
          'packages/universal/src/**/__tests__/**/*.{js,jsx,mjs,cjs}',
          'packages/universal/src/**/*.test.{js,jsx,mjs,cjs}',
        ],
        env: { browser: true, node: true, es2024: true, jest: true },
        globals: { __DEV__: 'readonly', ErrorUtils: 'readonly' },
        rules: {
          'no-undef': 'error',
          'no-redeclare': ['warn', { builtinGlobals: false }],
          'cherry-boundaries/no-unresolved': ['error', { basePath: projectRoot, resolveRoot }],
        },
      },
      {
        files: [...appSourceFiles, ...uiPackageFiles],
        excludeFiles: ['**/__tests__/**', '**/*.test.{ts,tsx}', 'packages/ui/stories/**'],
        rules: {
          'cherry/no-disable-mandatory-rules': ['error', PRODUCTION_MANDATORY_RULES],
        },
      },
      {
        files: ['**/*.stories.tsx'],
        rules: {
          'react/set-state-in-effect': 'off',
          'react/refs': 'off',
        },
      },
      {
        files: ['packages/ui/src/components/first-use/mark/logo-draw-animation/index.tsx'],
        rules: {
          'react/style-prop-object': ['warn', { allow: ['Path'] }],
        },
      },
      {
        files: ['**/*.test.*'],
        excludeFiles: ['packages/ai-runtime/**'],
        plugins: [...plugins, 'jest'],
        rules: {
          'jest/no-focused-tests': 'error',
          'jest/no-disabled-tests': 'error',
          'jest/no-identical-title': 'error',
        },
      },
      {
        files: ['packages/ai-runtime/**/*.test.*'],
        plugins: [...plugins, 'vitest'],
        rules: {
          'vitest/no-focused-tests': 'error',
          'vitest/no-disabled-tests': 'error',
          'vitest/no-identical-title': 'error',
        },
      },
      {
        files: ['**/__tests__/**', '**/*.test.ts', '**/*.test.tsx', 'jest.setup.ts'],
        rules: {
          'eslint/no-unsafe-optional-chaining': 'off',
          'react/display-name': 'off',
        },
      },
      {
        files: [
          'src/**/*.{ts,tsx}',
          'packages/ui/src/**/*.{ts,tsx}',
          'packages/universal/src/**/*.{ts,tsx}',
        ],
        excludeFiles: ['**/__tests__/**', '**/*.test.{ts,tsx}'],
        rules: {
          'typescript/no-require-imports': [
            'warn',
            {
              allow: [
                '\\.(aac|aiff|avif|bmp|caf|db|gif|heic|html|jpeg|jpg|json|m4a|m4v|mov|mp3|mp4|mpeg|mpg|otf|pdf|png|psd|svg|ttf|wav|webm|webp|xml|yaml|yml|zip)$',
              ],
            },
          ],
        },
      },
      {
        files: [
          'src/**/*.{js,jsx,ts,tsx}',
          'packages/ai-runtime/src/provider/**/*.{js,jsx,ts,tsx}',
          'packages/ui/src/**/*.{js,jsx,ts,tsx}',
        ],
        rules: { 'cherry-boundaries/no-export-all': 'error' },
      },
      {
        files: ['**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}'],
        excludeFiles: [
          'src/backend/services/permissions/index.ts',
          '**/__tests__/**',
          '**/*.test.{js,jsx,mjs,cjs,ts,tsx,mts,cts}',
        ],
        rules: { 'cherry-boundaries/no-direct-system-prompt': 'error' },
      },
      {
        files: ['src/**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}'],
        excludeFiles: httpTestFiles,
        rules: {
          'cherry-boundaries/no-direct-http': [
            'error',
            {
              basePath: projectRoot,
              expoFetchOwners,
              globalFetchOwner: 'src/backend/ai/generation/providerConfig.ts',
            },
          ],
        },
      },
      {
        files: ['src/frontend/**/*.{ts,tsx}', 'src/app/**/*.{ts,tsx}'],
        excludeFiles: ['**/__tests__/**', '**/*.test.{ts,tsx}'],
        rules: {
          'cherry-boundaries/frontend-capability-owners': ['error', { basePath: projectRoot }],
        },
      },
      {
        files: [
          'src/frontend/features/settings/provider/**/*.{ts,tsx}',
          'src/frontend/components/ProviderConfiguration/**/*.{ts,tsx}',
          'src/frontend/features/deviceConnections/**/*.{ts,tsx}',
          'src/frontend/hooks/useDesktop*.ts',
        ],
        excludeFiles: ['**/__tests__/**', '**/*.test.{ts,tsx}'],
        rules: { 'cherry-boundaries/no-manual-catalog-refresh': 'error' },
      },
      {
        files: ['src/backend/data/**/*.{js,jsx,ts,tsx}'],
        excludeFiles: ['**/__tests__/**', '**/*.test.{js,jsx,ts,tsx}'],
        rules: { 'cherry-boundaries/data-service-access': 'error' },
      },
      {
        files: [
          'src/**/*.{ts,tsx}',
          'packages/*/src/**/*.{ts,tsx}',
          'modules/**/*.{ts,tsx}',
          'scripts/**/*.{ts,tsx}',
        ],
        excludeFiles: ['**/__tests__/**', '**/*.test.{ts,tsx}'],
        rules: {
          'cherry-boundaries/no-self-index': ['error', { basePath: projectRoot, resolveRoot }],
          'cherry-boundaries/unique-module-entry': 'error',
        },
      },
      {
        files: ['src/frontend/**/*.tsx', 'src/bootstrap/**/*.tsx', 'packages/ui/src/**/*.tsx'],
        excludeFiles: [
          '**/__tests__/**',
          '**/__mocks__/**',
          '**/__fixtures__/**',
          '**/*.test.tsx',
          '**/*.preview.tsx',
        ],
        rules: { 'cherry-boundaries/component-entry': 'error' },
      },
      {
        files: ['src/backend/data/db/schemas/**/*.ts'],
        excludeFiles: ['**/__tests__/**', '**/*.test.ts'],
        rules: { 'cherry-boundaries/require-table-row-types': 'error' },
      },
      {
        files: [
          'src/bootstrap/composition/workflows/index.ts',
          'src/bootstrap/composition/dataServices/index.ts',
          'src/backend/data/api/registry/index.ts',
        ],
        rules: {
          'typescript/no-require-imports': 'off',
          'cherry-boundaries/typed-lazy-require': 'error',
        },
      },
      {
        files: appSourceFiles,
        rules: { 'cherry-boundaries/no-parent-relative-assets': 'error' },
      },
      ...appImportScopes.flatMap((scope) => uiImportOverrides(scope)),
      ...uiRuleOverrides(appSourceFiles),
      ...uiRuleOverrides(uiPackageFiles),
      ...uiImportOverrides({ files: uiPackageFiles }),
      {
        files: ['src/**/*.{ts,tsx}'],
        excludeFiles: [
          '**/__tests__/**',
          '**/*.test.{ts,tsx}',
          'src/shared/core/logger/LoggerService.ts',
        ],
        rules: { 'no-console': 'error' },
      },
      restrictedImports(
        ['src/bootstrap/preboot/**/*.{ts,tsx}'],
        [
          layerPattern(
            [
              'app',
              'backend',
              'frontend',
              'bootstrap/composition',
              'bootstrap/runtime',
              'bootstrap/components',
            ],
            'Preboot may patch the global runtime before composition, but must not depend on app code or composed frontend/backend modules.',
          ),
        ],
      ),
      restrictedImports(
        ['src/bootstrap/composition/**/*.{ts,tsx}'],
        [
          layerPattern(
            ['app', 'frontend', 'bootstrap/preboot', 'bootstrap/runtime', 'bootstrap/components'],
            'Bootstrap composition may construct backend/shared modules, but must not depend on app, frontend, preboot, or runtime owners.',
          ),
        ],
      ),
      restrictedImports(
        ['src/bootstrap/{runtime,components}/**/*.{ts,tsx}'],
        [
          layerPattern(
            ['app', 'bootstrap/preboot'],
            'Bootstrap runtime may consume composition and frontend/backend interfaces, but must not depend on app routes or rerun preboot modules.',
          ),
        ],
      ),
      restrictedImports(
        ['src/bootstrap/profile/**/*.{ts,tsx}'],
        [
          layerPattern(
            ['app', 'bootstrap/preboot'],
            'Bootstrap profile code must not depend on app routes or rerun preboot modules.',
          ),
        ],
      ),
      restrictedImports(
        ['src/app/**/*.{ts,tsx}'],
        [
          layerPattern(
            ['app', 'backend'],
            'Expo Router files may depend only on bootstrap, frontend, and shared modules.',
          ),
          frontendImplementationPackages,
        ],
      ),
      restrictedImports(
        ['src/backend/**/*.{ts,tsx}'],
        [backendLayer, enterpriseIsolation, ...piIsolation, aiSdkGenerationPrivacy],
        [],
        [...piZoneFiles, ...aiSdkGenerationZoneFiles],
      ),
      restrictedImports(aiSdkGenerationZoneFiles, [
        backendLayer,
        enterpriseIsolation,
        ...piIsolation,
      ]),
      restrictedImports(
        ['src/backend/ai/agent/runtime/**/*.{ts,tsx}'],
        [
          backendLayer,
          enterpriseIsolation,
          runtimeContractLayer,
          sharedPlatformIndependence,
          aiSdkGenerationPrivacy,
          ...piIsolation,
        ],
        [],
        [
          'src/backend/ai/agent/runtime/**/__tests__/**/*.{ts,tsx}',
          'src/backend/ai/agent/runtime/pi/**/*.{ts,tsx}',
        ],
      ),
      restrictedImports(
        ['src/backend/ai/agent/runtime/pi/**/*.{ts,tsx}'],
        [
          backendLayer,
          enterpriseIsolation,
          runtimeContractLayer,
          sharedPlatformIndependence,
          aiSdkGenerationPrivacy,
        ],
        [],
        [
          'src/backend/ai/agent/runtime/pi/__tests__/**/*.{ts,tsx}',
          'src/backend/ai/agent/runtime/pi/piModelResolver.ts',
          'src/backend/ai/agent/runtime/pi/PiProviderAccountAdapter.ts',
        ],
      ),
      restrictedImports(
        [
          'src/backend/ai/agent/runtime/pi/piModelResolver.ts',
          'src/backend/ai/agent/runtime/pi/PiProviderAccountAdapter.ts',
          'src/backend/ai/agent/runtime/pi/__tests__/**/*.{ts,tsx}',
        ],
        [backendLayer, enterpriseIsolation, aiSdkGenerationPrivacy],
      ),
      restrictedImports(
        ['src/backend/services/**/*.{ts,tsx}'],
        [backendLayer, enterpriseIsolation, backendServicesLayer, modelSdkPackages, ...piIsolation],
      ),
      restrictedImports(
        ['src/backend/services/enterprise/**/*.{ts,tsx}'],
        [backendLayer, backendServicesLayer, modelSdkPackages, ...piIsolation],
      ),
      restrictedImports(
        ['src/backend/data/**/*.{ts,tsx}'],
        [backendLayer, enterpriseIsolation, backendDataLayer, modelSdkPackages, ...piIsolation],
      ),
      restrictedImports(
        ['src/backend/core/**/*.{ts,tsx}'],
        [backendLayer, enterpriseIsolation, backendCoreLayer, ...piIsolation],
      ),
      restrictedImports(['src/backend/core/application/serviceRegistry/index.ts'], [backendLayer]),
      restrictedImports(
        ['src/frontend/**/*.{ts,tsx}'],
        [frontendLayer, frontendImplementationPackages],
      ),
      restrictedImports(sharedFrontendDirectories, [
        frontendLayer,
        frontendSharedLayer,
        frontendImplementationPackages,
      ]),
      restrictedImports(
        ['src/frontend/features/**/*.{ts,tsx}'],
        [frontendLayer, frontendImplementationPackages],
        frontendPageZones,
      ),
      {
        files: ['src/app/**/*.{ts,tsx}', 'src/frontend/**/*.{ts,tsx}'],
        excludeFiles: ['**/__tests__/**/*.{ts,tsx}', '**/*.test.{ts,tsx}'],
        rules: {
          'cherry-navigation/no-raw-route-transition': 'error',
        },
      },
      {
        files: ['src/app/**/*.{ts,tsx}', 'src/frontend/**/*.{ts,tsx}'],
        excludeFiles: [
          '**/__tests__/**',
          '**/*.test.{ts,tsx}',
          'src/frontend/appShell/navigation/destinations.ts',
          'src/frontend/appShell/navigation/providerSetupRoute.ts',
        ],
        rules: { 'cherry-navigation/no-raw-destination': 'error' },
      },
      {
        files: [
          'src/app/**/_layout.tsx',
          'src/frontend/appShell/navigationShell/MainTabsNavigator/MainTabsNavigator.tsx',
        ],
        excludeFiles: ['**/__tests__/**/*.{ts,tsx}', '**/*.test.{ts,tsx}'],
        rules: {
          'cherry-navigation/require-layout-appearance': 'error',
        },
      },
      {
        files: ['src/app/**/*.{ts,tsx}', 'src/frontend/features/**/*.{ts,tsx}'],
        excludeFiles: ['**/__tests__/**/*.{ts,tsx}', '**/*.test.{ts,tsx}'],
        rules: {
          'no-restricted-globals': [
            'error',
            ...Object.entries(pageRawSchedulingMessage).map(([name, message]) => ({
              name,
              message,
            })),
          ],
          'no-restricted-properties': [
            'error',
            toSortedRestriction,
            ...pageRawSchedulingPropertyRestrictions,
          ],
          'cherry-page/no-use-effect': 'error',
        },
      },
      restrictedImports(['src/shared/**/*.{ts,tsx}'], [sharedLayer, sharedPlatformIndependence]),
      restrictedImports(
        ['packages/ui/stories/**/*.{ts,tsx}', '.rnstorybook/**/*.{ts,tsx}'],
        [
          {
            group: ['@ui', '@ui/*', '@ui/*/**'],
            message:
              '@ui/* is private to packages/ui/src; stories must import public @cherrystudio/ui/* entry points.',
          },
        ],
      ),
      restrictedImports(
        ['packages/universal/src/**/*.{ts,tsx}'],
        [
          {
            group: ['@/*', '@/*/**', '@ui', '@ui/*', '@ui/*/**', '@logger'],
            message:
              '@cherrystudio/universal must not depend on app code or packages/ui internals; the dependency direction is app -> package.',
          },
          {
            ...sharedPlatformIndependence,
            message:
              '@cherrystudio/universal mirrors desktop src/shared and must remain platform- and React-independent.',
          },
        ],
        [
          {
            target: 'packages/universal/src',
            from: 'src',
            message: 'Packages must not depend on app code.',
          },
        ],
      ),
    ],
  };
}

export default defineConfig(createOxlintConfig());
