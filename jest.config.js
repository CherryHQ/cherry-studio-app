/* global __dirname */
const { realpathSync } = require('node:fs');
const { join } = require('node:path');

// pnpm links pi-ai's own dependencies beside its real directory.
const piAiDirectory = realpathSync(join(__dirname, 'node_modules/@earendil-works/pi-ai'));
const piDependencyFile = (name, file) => join(piAiDirectory, '..', name, 'dist', file);

module.exports = {
  preset: 'jest-expo',
  // Use Reanimated's JS implementation for UI-thread APIs in Jest, including Worklets.
  resolver: require.resolve('react-native-reanimated/jest/resolver'),
  testEnvironment: 'node',
  // The first mount in a suite that renders a real react-native tree costs
  // ~0.6-4.9s — loading and JIT-ing those modules — while every later mount in
  // the same suite is ~3ms. That one-off cost lands inside whichever test runs
  // first, so jest's 5s default left the slowest suites (ChatInputActionSheet at
  // 4.9s, PaintingTemplateRow at 4.5s) overrunning it whenever workers contended
  // for CPU during a full run: the historical list-flake failures.
  // Raised here rather than warmed up per suite because the cost is
  // environmental — every component suite needs the headroom, not just the ones
  // that have tripped so far.
  testTimeout: 20_000,
  // `expo prebuild` output: Pods vendor their own test suites, which jest would
  // otherwise collect (hundreds of failing foreign suites drowning real results).
  testPathIgnorePatterns: [
    '/node_modules/',
    // Conductor review artifacts live here and are not repository test suites.
    '/.context/',
    '/ios/',
    '/android/',
    '/packages/ai-runtime/',
    // Underscore-prefixed files inside __tests__ are shared harnesses, not suites.
    '/__tests__/_',
  ],
  // Local build/export artifacts can contain copied workspace packages. Keep
  // them out of the Haste map so package names remain unique during tests.
  modulePathIgnorePatterns: ['<rootDir>/.context/', '<rootDir>/.local/'],
  moduleNameMapper: {
    ...require('./packages/ui/jest-adapters.cjs'),
    // pnpm installs several peer-resolved copies of `expo`, and which copy a
    // package like `@expo/ui` links to shifts whenever the lockfile is
    // re-resolved. jest-expo neutralises Expo.fx's dev-server side effects with
    // `jest.mock('expo/src/async-require/messageSocket')`, which only covers the
    // copy it resolves; any suite reaching a different copy crashes on
    // `getDevServer` because the react-native mock reports a null scriptURL.
    // Collapse every `expo` request onto the root copy, the same way the
    // react-native preset pins `^react-native($|/.*)`.
    '^expo($|/.*)$': '<rootDir>/node_modules/expo$1',
    // remend only exports an import entry, which Jest's CommonJS resolver cannot
    // select even when a test mocks it. Resolve the published file directly.
    '^remend$': '<rootDir>/node_modules/remend/dist/index.js',
    // Pi's official entries expose ESM through import-only
    // conditions. Jest resolves the app tests as CommonJS, so point it at the
    // same published files directly and let babel-jest transform them below.
    '^@earendil-works/chord$': '<rootDir>/node_modules/@earendil-works/chord/dist/index.js',
    '^@earendil-works/chord/(context|delta|sqlite)$':
      '<rootDir>/node_modules/@earendil-works/chord/dist/$1/index.js',
    '^@earendil-works/chord/(json|output|watch)$':
      '<rootDir>/node_modules/@earendil-works/chord/dist/$1.js',
    '^@earendil-works/pi-durable$':
      '<rootDir>/node_modules/@earendil-works/pi-durable/dist/index.js',
    '^@earendil-works/pi-durable/images/fit$':
      '<rootDir>/node_modules/@earendil-works/pi-durable/dist/images/fit.js',
    '^@earendil-works/pi-durable/storage/(.*)$':
      '<rootDir>/node_modules/@earendil-works/pi-durable/dist/storage/$1/index.js',
    '^@earendil-works/pi-codemode/(.*)$':
      '<rootDir>/node_modules/@earendil-works/pi-codemode/dist/$1.js',
    '^@earendil-works/pi-telemetry$': piDependencyFile('pi-telemetry', 'index.js'),
    '^@earendil-works/pi-schema$': piDependencyFile('pi-schema', 'index.js'),
    '^@earendil-works/pi-schema/formats$': piDependencyFile('pi-schema', 'formats/index.js'),
    '^@earendil-works/pi-ai$': '<rootDir>/node_modules/@earendil-works/pi-ai/dist/index.js',
    '^@earendil-works/pi-ai/models$': '<rootDir>/node_modules/@earendil-works/pi-ai/dist/models.js',
    '^@earendil-works/pi-ai/session-resources$':
      '<rootDir>/node_modules/@earendil-works/pi-ai/dist/session-resources.js',
    '^@earendil-works/pi-ai/native-oauth$':
      '<rootDir>/node_modules/@earendil-works/pi-ai/dist/native-oauth.js',
    '^@earendil-works/pi-ai/providers/(.*)$':
      '<rootDir>/node_modules/@earendil-works/pi-ai/dist/providers/$1.js',
    '^@earendil-works/pi-ai/api/(.*)$':
      '<rootDir>/node_modules/@earendil-works/pi-ai/dist/api/$1.js',
    '^@earendil-works/pi-ai/utils/(.*)$':
      '<rootDir>/node_modules/@earendil-works/pi-ai/dist/utils/$1.js',
    '^@cherrystudio/ui/background-activity/ios$':
      '<rootDir>/packages/ui/src/background-activity/background-activity.ios.tsx',
    '^@cherrystudio/ui/icons/general$': '<rootDir>/packages/ui/src/icons-webp/general/index.ts',
    '^@cherrystudio/ui/icons/models$': '<rootDir>/packages/ui/src/icons-webp/models/index.ts',
    '^@cherrystudio/ui/icons/providers$': '<rootDir>/packages/ui/src/icons-webp/providers/index.ts',
    '^@cherrystudio/file-preview/core$':
      '<rootDir>/packages/file-preview-webview/node_modules/@cherrystudio/file-preview/dist/core.js',
    '^@cherrystudio/universal/(.*)$': '<rootDir>/packages/universal/src/$1',
    '^@cherrystudio/mcp-app-webview$': '<rootDir>/packages/mcp-app-webview/src/index.ts',
    '^@cherrystudio/ai-runtime/(.*)$': '<rootDir>/packages/ai-runtime/src/$1/index.ts',
    '^@cherrystudio/avatar-motion/cache$':
      '<rootDir>/packages/avatar-motion/src/runtime/posterCache.ts',
    '^@cherrystudio/avatar-motion/(.*)$': '<rootDir>/packages/avatar-motion/src/$1/index.ts',
    '^@shared/(.*)$': '<rootDir>/packages/universal/src/$1',
    '^@/assets/(.*)$': '<rootDir>/assets/$1',
    '^@/(.*)$': '<rootDir>/src/$1',
    '^@logger$': '<rootDir>/src/shared/core/logger/LoggerService.ts',
  },
  setupFilesAfterEnv: ['<rootDir>/jest.setup.ts'],
  // tokenx ships ESM-only (.mjs, no CJS build); jest-expo's preset transform
  // only matches `.[jt]sx?$`, so `.mjs` needs its own babel-jest entry.
  transform: {
    '\\.mjs$': 'babel-jest',
    '[/\\\\]packages[/\\\\]mobile-skills[/\\\\]skills[/\\\\].+\\.(md|txt)$': 'babel-jest',
  },
  transformIgnorePatterns: [
    // `fractional-indexing`, `remend`, `standard-navigation`, and `uuid` are ESM-only, so
    // they need transforming for any suite that reaches them. `standard-navigation`
    // arrives transitively through Expo Router's public exports.
    // `typebox` is Pi's ESM-only tool argument validator, exercised by real-loop tests.
    // `@cherryinternal/accounts-portal` ships ESM only; bootstrap suites reach it.
    // `uuid` arrives transitively: the service registry names `DbService`, which
    // pulls in the drizzle schemas, which generate ids.
    '/node_modules/(?!((\\.pnpm/[^/]+/node_modules/)?(react-native|@react-native|@react-native-community|expo|@expo|@expo-google-fonts|react-navigation|@react-navigation|standard-navigation|@sentry/react-native|native-base|oxc-parser|tokenx|typebox|fractional-indexing|remend|uuid|voyage-ai-provider|@opeoginni|@earendil-works|@modelcontextprotocol/ext-apps|@cherrystudio/cherry-avatar|@cherrystudio/file-preview|@cherrystudio/provider-registry|@cherrystudio/relay-client|@cherrystudio/relay-protocol|@cherrystudio/remote-protocol|@cherrystudio/remote-transport|@cherrystudio/web-search|@cherryinternal/accounts-portal)))',
    '/node_modules/react-native-reanimated/plugin/',
  ],
};
