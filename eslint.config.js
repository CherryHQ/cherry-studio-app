const { readdirSync } = require('node:fs');
const path = require('node:path');
const expoConfig = require('eslint-config-expo/flat');
const { defineConfig } = require('eslint/config');
const [todoConfig] = require('./eslint.todo.config');

const projectRoot = path.dirname(require.resolve('./package.json'));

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
    // Lives on the base rule rather than beside the layer rules below, so that a
    // later @typescript-eslint/no-restricted-imports block cannot replace it.
    group: ['@shared/*', '@shared/*/**'],
    message:
      '@shared/* is the package-internal alias inside packages/universal (it matches desktop verbatim); app code imports @cherrystudio/universal/*.',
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
    name: 'heroui-native/toast',
    message: 'Use Toast and useToast from @cherrystudio/ui/components.',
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

// Pre-existing callers predating `@cherrystudio/ui/haptics`. Do not add new files; shrink by migrating.
const legacyDirectHapticsFiles = [
  'src/frontend/components/ModelPicker/components/ModelPickerFastScroller.tsx',
];

const aliasRoots = (roots) =>
  roots.flatMap((root) => [`@/${root}`, `@/${root}/*`, `@/${root}/*/**`]);

// Protect these deliberate public entries without banning all deep imports.
// Provider injection stays available to bootstrap, data internals, and test files.
const frontendPublicSurfaceZones = [
  {
    target: ['src/app', 'src/frontend/!(data)/**/!(*.test).{ts,tsx}'],
    from: 'src/frontend/data/DataApiProvider.tsx',
    message:
      'Use useApiClient from @/frontend/data for imperative resource work; DataApiProvider is the private injection boundary.',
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
      'src/frontend/components/AgentEditor/AgentEditor.tsx',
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
      'src/frontend/!(appShell)/**/*',
      'src/frontend/appShell/!(navigationShell)/**/*',
    ],
    from: 'src/frontend/appShell/navigationShell',
    except: ['./index.ts', './state.ts'],
    message:
      'Import navigation shell UI from @/frontend/appShell/navigationShell or state and layout contracts from @/frontend/appShell/navigationShell/state.',
  },
];

const backendPublicSurfaceZones = [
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

// Reuse the same layer declarations for resolved paths, so relative imports,
// re-exports, require(), and dynamic imports cannot bypass them.
const eagerReExport = {
  selector: 'ExportAllDeclaration',
  message:
    'Star re-exports eagerly load their modules during startup. Use named re-exports so Metro can load modules on first use.',
};

const literalModuleLoadSelectors = (source) => [
  `ImportExpression[source.value=/${source}/]`,
  `ImportExpression[source.type=TemplateLiteral][source.expressions.length=0][source.quasis.0.value.cooked=/${source}/]`,
  `CallExpression[callee.name=require][arguments.0.value=/${source}/]`,
  `CallExpression[callee.name=require][arguments.0.type=TemplateLiteral][arguments.0.expressions.length=0][arguments.0.quasis.0.value.cooked=/${source}/]`,
];

const parentRelativeAssetsSource = String.raw`^\.\.\u002F(?:[^\u002F]+\u002F)*assets\u002F`;
const parentRelativeAssets = {
  selector: [
    `:matches(ImportDeclaration, ExportNamedDeclaration, ExportAllDeclaration)[source.value=/${parentRelativeAssetsSource}/]`,
    ...literalModuleLoadSelectors(parentRelativeAssetsSource),
  ].join(', '),
  message: 'Use @/assets/... instead of traversing parent directories to load assets.',
};
const appRestrictedSyntax = [eagerReExport, parentRelativeAssets];

const restrictedImportRules = (patterns, zones = [], syntax = appRestrictedSyntax) => ({
  '@typescript-eslint/no-restricted-imports': ['error', { patterns }],
  // Package restrictions have no app-local target for no-restricted-paths.
  // Apply their same regex to literal import()/require() loads as well.
  'no-restricted-syntax': [
    syntax.length || patterns.some((pattern) => pattern.regex) ? 'error' : 'off',
    ...syntax,
    ...patterns
      .filter((pattern) => pattern.regex)
      .map(({ regex, message }) => {
        // esquery uses / as its regex delimiter; a Unicode escape keeps package slashes literal.
        const source = regex.replaceAll('/', '\\u002F');
        return {
          selector: literalModuleLoadSelectors(source).join(', '),
          message,
        };
      }),
  ],
  'import/no-restricted-paths': [
    'error',
    {
      basePath: projectRoot,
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

const restrictedImports = (files, patterns, zones, syntax) => ({
  files,
  rules: restrictedImportRules(patterns, zones, syntax),
});

const layerPattern = (roots, message) => ({
  group: aliasRoots(roots),
  message,
});

// A flat-config block *replaces* a rule it shares with an earlier block rather
// than adding to it, so a narrower file set never inherits the layer rule of the
// directory above it. Each pattern is named here and every block below spells
// out the full union that applies to its files.
const backendLayer = layerPattern(
  ['app', 'bootstrap', 'frontend'],
  'Backend may depend only on backend and shared modules. Bootstrap owns cross-layer assembly.',
);

const enterpriseIsolation = layerPattern(
  ['backend/services/enterprise'],
  'Enterprise implementations stay behind shared contracts. Only bootstrap and service registration assemble them.',
);

const backendServicesLayer = {
  group: aliasRoots(['backend/ai']),
  message:
    'Backend services receive AI capabilities through constructor interfaces; bootstrap owns concrete assembly.',
};

const backendDataLayer = {
  group: aliasRoots(['backend/ai', 'backend/services']),
  message: 'Backend data modules must not depend on AI or general backend services.',
};

// The lifecycle core sits below every backend module: data services resolve
// `DbService` through `application`, so anything the core imported would become
// a cycle. `serviceRegistry.ts` is exempted below because registration *is*
// assembly — it is the one place that names concrete classes.
const backendCoreLayer = {
  group: aliasRoots(['backend/ai', 'backend/data', 'backend/services']),
  message:
    'The lifecycle core must not depend on the modules it manages. Register concrete services in serviceRegistry.ts instead.',
};

const runtimeContractLayer = {
  group: aliasRoots(['backend/data', 'backend/services']),
  message:
    'The Agent Runtime contract must not depend on persistence or the Data API; the Host adapts them.',
};

// Pi isolation (Success Criterion 1 in docs/references/ai/target-architecture.md):
// outside the Pi zone, backend code reaches Pi only through the AgentRuntime
// contract. The zone is the single directory agent/runtime/pi; its own block
// below spells its union without this ban, and `serviceRegistry.ts` stays
// exempt because binding the concrete Runtime is assembly. Relative specifiers
// bypass alias globs, so the raw directory name is banned as well.
const piZoneFiles = ['src/backend/ai/agent/runtime/pi/**/*.{ts,tsx}'];

const piIsolationMessage =
  'Pi is one Runtime implementation. Depend on the AgentRuntime contract; only agent/runtime/pi may name Pi modules or @earendil-works packages.';
const piIsolation = [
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
// for non-conversation work. Only `AiService.ts` may reach into it, so the
// facade stays the single entry point and provider/ keeps to runtime-agnostic
// connection facts. Relative specifiers bypass alias globs, hence the bare
// directory name as well.
const aiSdkGenerationZoneFiles = [
  'src/backend/ai/AiService.ts',
  'src/backend/ai/generation/**/*.{ts,tsx}',
  'src/backend/ai/__tests__/**/*.{ts,tsx}',
];

const aiSdkGenerationPrivacy = {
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

const frontendImplementationPackages = {
  regex:
    '^(?:ai(?:/|$)|@ai-sdk/|@earendil-works/|@cherrystudio/(?:ai-core|ai-runtime|ai-sdk-provider)(?:/|$)|drizzle-orm(?:/|$)|expo-sqlite(?:/|$))',
  message:
    'Frontend consumes Data API and workflow contracts; AI SDK and database implementations belong to backend.',
};

// Each feature root is a page tree. Imports within it are allowed; independent
// pages must move shared code to a neutral owner, including type-only imports.
const frontendPageZones = readdirSync(path.join(projectRoot, 'src/frontend/features'), {
  withFileTypes: true,
})
  .filter((entry) => entry.isDirectory())
  .map((entry) => ({
    target: `src/frontend/features/${entry.name}`,
    from: 'src/frontend/features',
    except: [`./${entry.name}`],
    message:
      'Independent page trees must not import each other. Move shared capabilities to frontend components, hooks, data, or utils.',
  }));

const sharedLayer = layerPattern(
  ['app', 'backend', 'bootstrap', 'frontend'],
  'Shared modules must not depend on an upper layer.',
);

const sharedPlatformIndependence = {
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

const pageUseEffectMessage =
  'Do not add raw useEffect in page code. Derive state during render, handle actions in event callbacks, read latest values in effects with useEffectEvent, subscribe with useSyncExternalStore, or extract a reusable hook under src/frontend/hooks (use useAsyncAction for abortable single-flight or latest-wins async actions).';

const isEffectProperty = (node, computed = false) =>
  (computed || node?.type === 'Literal' ? node?.value : node?.name) === 'useEffect';

const pageEffectPlugin = {
  rules: {
    'no-use-effect': {
      meta: { schema: [] },
      create(context) {
        const { sourceCode } = context;
        const report = (node) => context.report({ node, message: pageUseEffectMessage });
        return {
          ImportDeclaration(node) {
            if (node.source.value !== 'react') return;
            for (const specifier of node.specifiers) {
              if (specifier.type === 'ImportSpecifier') {
                if (isEffectProperty(specifier.imported)) report(specifier);
                continue;
              }
              const [binding] = sourceCode.getDeclaredVariables(specifier);
              for (const { identifier } of binding?.references ?? []) {
                const access = identifier.parent;
                if (
                  access.type === 'MemberExpression' &&
                  access.object === identifier &&
                  isEffectProperty(access.property, access.computed)
                ) {
                  report(access);
                }
                const destructured =
                  access.type === 'VariableDeclarator' && access.init === identifier
                    ? access.id
                    : access.type === 'AssignmentExpression' && access.right === identifier
                      ? access.left
                      : undefined;
                if (destructured?.type !== 'ObjectPattern') continue;
                for (const property of destructured.properties) {
                  if (
                    property.type === 'Property' &&
                    isEffectProperty(property.key, property.computed)
                  )
                    report(property);
                }
              }
            }
          },
          ExportNamedDeclaration(node) {
            if (node.source?.value !== 'react') return;
            for (const specifier of node.specifiers) {
              if (isEffectProperty(specifier.local)) report(specifier);
            }
          },
        };
      },
    },
  },
};

const shaderPlugin = {
  rules: {
    'no-unsafe-sksl': {
      meta: { schema: [] },
      create(context) {
        const readStaticString = (node) => {
          if (!node) return null;
          if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
          if (node.type === 'TemplateLiteral') {
            return node.quasis.map((quasi) => quasi.value.raw).join(' ');
          }
          return null;
        };
        return {
          VariableDeclarator(node) {
            if (node.id?.type !== 'Identifier' || !node.id.name.endsWith('_SKSL')) return;
            const source = readStaticString(node.init);
            if (!source) return;

            if (/\bpow\s*\(/.test(source)) {
              context.report({
                node: node.init,
                message:
                  'Avoid pow() in SkSL shaders (Metal powr NaN hazard); use multiplications or exp() instead.',
              });
            }
            for (const match of source.matchAll(
              /smoothstep\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,/g,
            )) {
              if (Number(match[1]) > Number(match[2])) {
                context.report({
                  node: node.init,
                  message: `Inverted smoothstep(${match[1]}, ${match[2]}, x) bounds are undefined in Metal/SkSL; invert with 1.0 - smoothstep(${match[2]}, ${match[1]}, x).`,
                });
              }
            }
            if (!/half4\(\s*half3\(/.test(source)) {
              context.report({
                node: node.init,
                message:
                  'SkSL shader must return premultiplied half4(half3(rgb * alpha), half(alpha)).',
              });
            }
            if (/\bfloat\s+sdRoundedBox\s*\(/.test(source)) {
              context.report({
                node: node.init,
                message:
                  'Do not re-declare sdRoundedBox in pack shaders; compose SKSL_PILL_GEOMETRY (sdPillBox) from engine/sksl-primitives.',
              });
            }
            if (node.id.name.endsWith('_COMPOSER_SKSL') && /\batan\s*\(/.test(source)) {
              context.report({
                node: node.init,
                message:
                  'Composer SkSL must use perimeterPhase() from engine/sksl-primitives instead of atan() so beam motion glides evenly without aspect-ratio cutoffs or branch seams.',
              });
            }
            for (const match of source.matchAll(
              /\b(?:atan\([^)]*\)|ang|angle)\s*\*\s*(\d+\.0*[1-9]\d*)\b/g,
            )) {
              context.report({
                node: node.init,
                message: `Non-integer angular multiplier (* ${match[1]}) creates a -pi/+pi branch-cut seam; use integer harmonics or periodicCircleFlare().`,
              });
            }
          },
        };
      },
    },
  },
};

const reanimatedPlugin = {
  rules: {
    'no-native-deps-array': {
      meta: { schema: [] },
      create(context) {
        const isDefinedArg = (arg) =>
          arg && !(arg.type === 'Identifier' && arg.name === 'undefined');
        return {
          CallExpression(node) {
            if (node.callee?.type !== 'Identifier') return;
            const { name } = node.callee;
            const hasNativeIgnoredDeps =
              ((name === 'useDerivedValue' || name === 'useAnimatedStyle') &&
                node.arguments.length >= 2 &&
                isDefinedArg(node.arguments[1])) ||
              (name === 'useAnimatedReaction' &&
                node.arguments.length >= 3 &&
                isDefinedArg(node.arguments[2]));
            if (hasNativeIgnoredDeps) {
              context.report({
                node,
                message:
                  'Do not pass explicit dependency arrays to Reanimated hooks on native; React Native ignores them and logs runtime Metro warnings.',
              });
            }
          },
        };
      },
    },
  },
};

module.exports = defineConfig([
  expoConfig,
  {
    plugins: todoConfig.plugins,
    rules: {
      ...todoConfig.rules,
      // Reanimated SharedValue.value mutation is idiomatic inside worklets and
      // gesture callbacks, but the React Compiler rule cannot distinguish it.
      'react-hooks/immutability': 'off',
      // Jest runs on Node, which has toSorted, but the app's Hermes engine does not,
      // so a call passes tests and then throws on device.
      'no-restricted-properties': ['error', toSortedRestriction],
    },
  },
  {
    files: [
      'src/**/*.{js,jsx,ts,tsx}',
      'packages/ai-runtime/src/provider/**/*.{js,jsx,ts,tsx}',
      'packages/ui/src/**/*.{js,jsx,ts,tsx}',
    ],
    rules: { 'no-restricted-syntax': ['error', eagerReExport] },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', { paths: retiredImports, patterns: tombstonePatterns }],
      'no-restricted-syntax': ['error', ...appRestrictedSyntax],
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['**/__tests__/**', '**/*.test.{ts,tsx}', 'src/shared/core/logger/LoggerService.ts'],
    rules: { 'no-console': 'error' },
  },
  {
    // src/shared/data/types re-exports the entity declarations that stay in
    // packages/universal while packages/ai-runtime imports them, so it is the
    // one place allowed to spell that path. Every other tombstone still applies.
    files: ['src/shared/data/types/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: retiredImports,
          patterns: tombstonePatterns.filter((pattern) => pattern !== universalDataTombstone),
        },
      ],
    },
  },
  {
    name: 'legacy-direct-haptics-allowlist',
    files: legacyDirectHapticsFiles,
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: retiredImports.filter((entry) => entry !== directExpoHapticsImport),
          patterns: tombstonePatterns,
        },
      ],
    },
  },
  {
    name: 'open-external-url-web-browser-owner',
    files: [
      'src/frontend/utils/openExternalUrl.ts',
      'src/frontend/utils/__tests__/openExternalUrl.test.ts',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: retiredImports.filter((entry) => entry !== directExpoWebBrowserImport),
          patterns: tombstonePatterns,
        },
      ],
    },
  },
  restrictedImports(
    ['src/bootstrap/preboot/**/*.{ts,tsx}'],
    [
      layerPattern(
        ['app', 'backend', 'frontend', 'bootstrap/composition', 'bootstrap/runtime'],
        'Preboot may patch the global runtime before composition, but must not depend on app code or composed frontend/backend modules.',
      ),
    ],
  ),
  restrictedImports(
    ['src/bootstrap/composition/**/*.{ts,tsx}'],
    [
      layerPattern(
        ['app', 'frontend', 'bootstrap/preboot', 'bootstrap/runtime'],
        'Bootstrap composition may construct backend/shared modules, but must not depend on app, frontend, preboot, or runtime owners.',
      ),
    ],
  ),
  restrictedImports(
    ['src/bootstrap/runtime/**/*.{ts,tsx}'],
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
  {
    files: ['src/backend/**/*.{ts,tsx}'],
    ignores: [...piZoneFiles, ...aiSdkGenerationZoneFiles],
    rules: restrictedImportRules([
      backendLayer,
      enterpriseIsolation,
      ...piIsolation,
      aiSdkGenerationPrivacy,
    ]),
  },
  // The facade and its own implementation are the inside of the generation
  // boundary; the Pi ban still applies to them.
  restrictedImports(aiSdkGenerationZoneFiles, [backendLayer, enterpriseIsolation, ...piIsolation]),
  // The Agent Runtime contract and its FakeRuntime are process-local but must
  // stay independent of the application protocol, persistence, React, and Expo
  // (Runtime dependency rule and conformance item 11 in
  // docs/references/agent/agent-runtime.md). Tests under __tests__ arrange
  // requests and may touch node builtins, so they are exempt.
  {
    files: ['src/backend/ai/agent/runtime/**/*.{ts,tsx}'],
    ignores: [
      'src/backend/ai/agent/runtime/**/__tests__/**/*.{ts,tsx}',
      'src/backend/ai/agent/runtime/pi/**/*.{ts,tsx}',
    ],
    rules: restrictedImportRules([
      backendLayer,
      enterpriseIsolation,
      runtimeContractLayer,
      sharedPlatformIndependence,
      aiSdkGenerationPrivacy,
      ...piIsolation,
    ]),
  },
  // The Pi implementation honors the same contract constraints but is the one
  // Runtime directory allowed to name Pi modules and @earendil-works packages.
  // The exception below matches the boundary the PiRuntime conformance harness
  // draws with its `sourceFiles` list, so lint and conformance agree on which
  // files must stay pure.
  {
    files: ['src/backend/ai/agent/runtime/pi/**/*.{ts,tsx}'],
    ignores: [
      'src/backend/ai/agent/runtime/pi/__tests__/**/*.{ts,tsx}',
      'src/backend/ai/agent/runtime/pi/piModelResolver.ts',
      'src/backend/ai/agent/runtime/pi/PiProviderAccountAdapter.ts',
    ],
    rules: restrictedImportRules([
      backendLayer,
      enterpriseIsolation,
      runtimeContractLayer,
      sharedPlatformIndependence,
      aiSdkGenerationPrivacy,
    ]),
  },
  // `piModelResolver.ts` bridges app model records to Pi; `PiProviderAccountAdapter`
  // bridges native account storage, fetch, and crypto. The model resolver
  // reads Provider and Model records and materializes an Expo-backed fetch,
  // which is precisely what the contract layer may not do. Pi runtime tests
  // arrange fixtures with node builtins. These files are exempt from the
  // Runtime contract restrictions but still respect the backend boundaries.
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
    [backendLayer, enterpriseIsolation, backendServicesLayer, ...piIsolation],
  ),
  restrictedImports(
    ['src/backend/services/enterprise/**/*.{ts,tsx}'],
    [backendLayer, backendServicesLayer, ...piIsolation],
  ),
  restrictedImports(
    ['src/backend/data/**/*.{ts,tsx}'],
    [backendLayer, enterpriseIsolation, backendDataLayer, ...piIsolation],
  ),
  restrictedImports(
    ['src/backend/core/**/*.{ts,tsx}'],
    [backendLayer, enterpriseIsolation, backendCoreLayer, ...piIsolation],
  ),
  // Registration is assembly: this file names every concrete service class —
  // including the Pi Runtime binding — so it keeps only the backend layer rule.
  restrictedImports(['src/backend/core/application/serviceRegistry.ts'], [backendLayer]),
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
    files: ['src/app/**/*.{ts,tsx}', 'src/frontend/features/**/*.{ts,tsx}'],
    ignores: ['**/__tests__/**/*.{ts,tsx}', '**/*.test.{ts,tsx}'],
    rules: {
      'no-restricted-globals': [
        'error',
        ...Object.entries(pageRawSchedulingMessage).map(([name, message]) => ({
          name,
          message,
        })),
      ],
      // Flat-config blocks replace matching rules, so retain the global toSorted guard here.
      'no-restricted-properties': [
        'error',
        toSortedRestriction,
        ...pageRawSchedulingPropertyRestrictions,
      ],
    },
  },
  {
    name: 'page-use-effect-guardrail',
    files: ['src/app/**/*.{ts,tsx}', 'src/frontend/features/**/*.{ts,tsx}'],
    ignores: ['**/__tests__/**/*.{ts,tsx}', '**/*.test.{ts,tsx}'],
    plugins: { 'cherry-page': pageEffectPlugin },
    rules: {
      'cherry-page/no-use-effect': 'error',
    },
  },
  restrictedImports(['src/shared/**/*.{ts,tsx}'], [sharedLayer]),
  restrictedImports(
    ['src/shared/{backgroundActivity,contracts,core,data,notifications,utils}/**/*.{ts,tsx}'],
    [sharedLayer, sharedPlatformIndependence],
  ),
  restrictedImports(
    ['packages/universal/src/**/*.{ts,tsx}'],
    [
      {
        group: ['@/*', '@/*/**', '@logger'],
        message:
          '@cherrystudio/universal must not depend on app code; the dependency direction is app -> package.',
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
    [],
  ),
  {
    name: 'visual-theme-shader-guardrails',
    files: ['packages/ui/src/visual-theme-packs/packs/**/shaders.ts'],
    plugins: { 'cherry-shader': shaderPlugin },
    rules: {
      'cherry-shader/no-unsafe-sksl': 'error',
    },
  },
  {
    name: 'visual-theme-pack-skia-boundary',
    files: ['packages/ui/src/visual-theme-packs/packs/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@shopify/react-native-skia',
              message:
                'Shader packs must render through visual-theme-packs/engine instead of importing Skia directly.',
            },
          ],
        },
      ],
    },
  },
  {
    name: 'reanimated-no-native-deps-array',
    files: [
      'packages/ui/src/visual-theme-packs/**/*.{ts,tsx}',
      'packages/ui/src/components/voice-visualizer/**/*.{ts,tsx}',
      'packages/ui/src/components/composer/components/composer.tsx',
      'src/frontend/features/chat/voice/**/*.{ts,tsx}',
      'src/frontend/features/settings/material/**/*.{ts,tsx}',
    ],
    ignores: ['**/__tests__/**', '**/*.test.{ts,tsx}'],
    plugins: { 'cherry-reanimated': reanimatedPlugin },
    rules: {
      'cherry-reanimated/no-native-deps-array': 'error',
    },
  },
]);
