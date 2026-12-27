import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, sep } from 'node:path';

jest.mock('@sentry/react-native/metro', () => ({
  getSentryExpoConfig: () => ({
    resolver: { sourceExts: [], assetExts: [], blockList: [/inherited-pattern/] },
    watcher: { additionalExts: [] },
    watchFolders: [],
  }),
}));
jest.mock('react-native-worklets/bundleMode', () => ({
  getBundleModeMetroConfig: (config: unknown) => config,
}));
jest.mock('@storybook/react-native/withStorybook', () => ({
  withStorybook: (config: unknown) => config,
}));
jest.mock('uniwind/metro', () => ({ withUniwindConfig: (config: unknown) => config }));

type Context = {
  originModulePath: string;
  isESMImport?: boolean;
  resolveRequest: (
    context: Context,
    moduleName: string,
    platform: string,
  ) => {
    type: 'sourceFile';
    filePath: string;
  };
};
const config = jest.requireActual<{
  resolver: {
    resolveRequest: Context['resolveRequest'];
    blockList: RegExp[];
    sourceExts: string[];
    assetExts: string[];
  };
  watcher: { additionalExts: string[] };
}>('../../metro.config.js');

it.each(['md', 'txt'])(
  'watches explicit Skill .%s imports without changing extension lookup',
  (ext) => {
    expect(config.watcher.additionalExts).toContain(ext);
    expect(config.resolver.sourceExts).not.toContain(ext);
    expect(config.resolver.assetExts).not.toContain(ext);
  },
);

it('excludes local verification files without ignoring application or animation updates', () => {
  const blocked = (file: string) =>
    config.resolver.blockList.some((pattern) => pattern.test(join(process.cwd(), file)));

  expect(blocked('.context/agent-self-testing/run/receipt.json')).toBe(true);
  expect(blocked('.context/agent-device/react-profiles/session.json')).toBe(true);
  expect(blocked('inherited-pattern')).toBe(true);
  expect(blocked('.context-example/data.json')).toBe(false);
  expect(blocked('src/frontend/i18n/locales/en-us.json')).toBe(false);
  expect(blocked('node_modules/react-native-worklets/.worklets/123.js')).toBe(false);
});

const projectOrigin = join(process.cwd(), 'package.json');
// Jest maps every Expo import to the root copy. Use Node's physical resolution
// in a subprocess so this regression does not pass because of that test-only map.
function resolveFrom(origin: string, moduleName: string) {
  return execFileSync(
    process.execPath,
    [
      '-e',
      "const {createRequire}=require('node:module'); process.stdout.write(createRequire(process.argv[1]).resolve(process.argv[2]));",
      origin,
      moduleName,
    ],
    { encoding: 'utf8' },
  );
}

it.each(['ios', 'android', 'web'])(
  'resolves Expo runtime and HMR subpaths from the project on %s',
  (platform) => {
    // The real peer-resolved @expo/ui dependency can resolve a different physical
    // Expo copy. Both imports must still select the one native startup initializes.
    const context: Context = {
      originModulePath: resolveFrom(join(process.cwd(), 'packages/ui/package.json'), '@expo/ui'),
      resolveRequest: (origin, moduleName) => ({
        type: 'sourceFile',
        filePath: resolveFrom(origin.originModulePath, moduleName),
      }),
    };
    for (const moduleName of ['expo', 'expo/src/async-require/hmr.ts']) {
      const result = config.resolver.resolveRequest(context, moduleName, platform);
      expect(result.filePath).toBe(resolveFrom(projectOrigin, moduleName));
    }
  },
);
it('preserves the requesting package context for ordinary dependencies', () => {
  const resolveRequest = jest.fn(() => ({ type: 'sourceFile' as const, filePath: '/native.js' }));
  const context = { originModulePath: '/package/index.js', resolveRequest };
  expect(config.resolver.resolveRequest(context, 'react-native', 'ios').filePath).toBe(
    '/native.js',
  );
  expect(resolveRequest).toHaveBeenCalledWith(context, 'react-native', 'ios');
});

it.each(['ios', 'android'])('resolves Pi Vertex to the Google web SDK on %s', (platform) => {
  const originModulePath = realpathSync(
    join(process.cwd(), 'node_modules/@earendil-works/pi-ai/dist/api/google-vertex.js'),
  );
  const context = {
    originModulePath,
    resolveRequest: () => {
      throw new Error('The native resolver cannot resolve @google/genai/web');
    },
  };
  const result = config.resolver.resolveRequest(context, '@google/genai/web', platform);
  // Resolve Pi's installed dependency, rather than assuming it is hoisted at the app root.
  const nodeEntry = resolveFrom(originModulePath, '@google/genai');
  expect(result).toEqual({
    type: 'sourceFile',
    filePath: realpathSync(join(dirname(nodeEntry), '../web/index.mjs')),
  });
});

it('preserves web platform resolution for the Google web SDK', () => {
  const resolveRequest = jest.fn(() => ({ type: 'sourceFile' as const, filePath: '/web.js' }));
  const context = { originModulePath: '/package/index.js', resolveRequest };
  expect(config.resolver.resolveRequest(context, '@google/genai/web', 'web').filePath).toBe(
    '/web.js',
  );
  expect(resolveRequest).toHaveBeenCalledWith(context, '@google/genai/web', 'web');
});

it.each(['ios', 'android'])(
  'keeps the Vertex SDK on its host-injected auth path on %s',
  (platform) => {
    const sdk = resolveFrom(projectOrigin, '@anthropic-ai/vertex-sdk/client');
    const resolveRequest = jest.fn(() => ({
      type: 'sourceFile' as const,
      filePath: '/node-auth.js',
    }));
    const context = { originModulePath: sdk, resolveRequest };
    const result = config.resolver.resolveRequest(context, 'google-auth-library', platform);
    expect(result.filePath).toBe(join(dirname(sdk), 'google-auth.native.js'));
    expect(resolveRequest).not.toHaveBeenCalled();
    const { GoogleAuth } = jest.requireActual<{ GoogleAuth: new () => unknown }>(result.filePath);
    expect(() => new GoogleAuth()).toThrow('host-provided authClient');
  },
);

const expoRequire = createRequire(require.resolve('expo/package.json'));
const metroRequire = createRequire(expoRequire.resolve('@expo/metro-config/package.json'));
const { resolve: metroResolve } = jest.requireActual<{
  resolve: (
    context: Record<string, unknown>,
    moduleName: string,
    platform: string,
  ) => { type: string; filePath?: string };
}>(metroRequire.resolve('metro-resolver'));

it.each(['ios', 'android', 'web'])(
  'forces ESM condition for @earendil-works imports when inlineRequires drops isESMImport on %s',
  (platform) => {
    const resolveRequest = jest.fn(() => ({ type: 'sourceFile' as const, filePath: '/esm.js' }));
    const cjsContext: Context = {
      originModulePath: join(process.cwd(), 'src/backend/ai/agent/runtime/pi/piModelResolver.ts'),
      isESMImport: false,
      resolveRequest,
    };
    const moduleName = '@earendil-works/pi-ai/providers/google-vertex.models';
    config.resolver.resolveRequest(cjsContext, moduleName, platform);
    expect(resolveRequest).toHaveBeenCalledWith(
      { ...cjsContext, isESMImport: true },
      moduleName,
      platform,
    );

    resolveRequest.mockClear();
    const esmContext: Context = { ...cjsContext, isESMImport: true };
    config.resolver.resolveRequest(esmContext, moduleName, platform);
    expect(resolveRequest).toHaveBeenCalledWith(esmContext, moduleName, platform);
  },
);

it.each(['android', 'ios', 'web'])(
  'resolves @earendil-works/pi-ai provider model exports without fallback warnings on %s when isESMImport is false',
  (platform) => {
    const piAiRoot = realpathSync('node_modules/@earendil-works/pi-ai');
    const packageJson: { name: string; exports: Record<string, unknown> } = JSON.parse(
      readFileSync(join(piAiRoot, 'package.json'), 'utf8'),
    );
    const warnings: string[] = [];
    const baseResolverContext = {
      originModulePath: join(process.cwd(), 'src/backend/ai/agent/runtime/pi/piModelResolver.ts'),
      allowHaste: false,
      assetExts: new Set<string>(),
      customResolverOptions: {},
      disableHierarchicalLookup: true,
      extraNodeModules: { '@earendil-works/pi-ai': piAiRoot },
      isESMImport: false,
      nodeModulesPaths: [],
      dev: false,
      mainFields: ['react-native', 'browser', 'main'],
      preferNativePlatform: true,
      sourceExts: ['js', 'json', 'ts', 'tsx'],
      unstable_conditionNames: ['react-native'],
      unstable_conditionsByPlatform: { web: ['browser'] },
      unstable_enablePackageExports: true,
      unstable_incrementalResolution: false,
      unstable_logWarning: (message: string) => warnings.push(message),
      doesFileExist: (path: string) => statSync(path, { throwIfNoEntry: false })?.isFile() ?? false,
      fileSystemLookup: (path: string) => {
        const stat = statSync(path, { throwIfNoEntry: false });
        return stat
          ? { exists: true, type: stat.isDirectory() ? 'd' : 'f', realPath: realpathSync(path) }
          : { exists: false };
      },
      getPackage: (path: string) => (path === join(piAiRoot, 'package.json') ? packageJson : null),
      getPackageForModule: (path: string) =>
        path.startsWith(`${piAiRoot}${sep}`)
          ? { rootPath: piAiRoot, packageJson, packageRelativePath: relative(piAiRoot, path) }
          : null,
      resolveAsset: () => null,
      resolveHasteModule: () => null,
      resolveHastePackage: () => null,
    };
    const context: Context = {
      ...baseResolverContext,
      resolveRequest: (resolvedContext, moduleName, targetPlatform) =>
        metroResolve(
          resolvedContext as unknown as Record<string, unknown>,
          moduleName,
          targetPlatform,
        ) as { type: 'sourceFile'; filePath: string },
    };

    for (const [specifier, target] of [
      [
        '@earendil-works/pi-ai/providers/google-vertex.models',
        'dist/providers/google-vertex.models.js',
      ],
      ['@earendil-works/pi-ai/providers/google.models', 'dist/providers/google.models.js'],
    ] as const) {
      expect(config.resolver.resolveRequest(context, specifier, platform)).toEqual({
        type: 'sourceFile',
        filePath: realpathSync(join(piAiRoot, target)),
      });
    }
    expect(warnings).toEqual([]);
  },
);
