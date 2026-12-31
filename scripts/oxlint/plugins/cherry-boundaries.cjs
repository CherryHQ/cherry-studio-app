const fs = require('node:fs');
const { isBuiltin } = require('node:module');
const path = require('node:path');
const { ResolverFactory } = require('oxc-resolver');

const resolverCache = new Map();
const realRootCache = new Map();

const TS_EXTENSION_ALIAS = {
  '.js': ['.ts', '.tsx', '.d.ts', '.js', '.jsx'],
  '.jsx': ['.tsx', '.ts', '.d.ts', '.jsx', '.js'],
  '.mjs': ['.mts', '.d.mts', '.mjs'],
  '.cjs': ['.cts', '.d.cts', '.cjs'],
};

const STATIC_ASSET_EXT_RE =
  /\.(?:css|sql|png|jpe?g|webp|gif|svg|ico|avif|heic|html|txt|md|ttf|otf|woff2?|mp3|wav|m4a|caf|aac|mp4|mov|webm|pdf|db|bin|zip|ya?ml|xml)$/i;

function getRealRoot(dir) {
  let real = realRootCache.get(dir);
  if (!real) {
    try {
      real = fs.realpathSync.native(dir);
    } catch {
      real = path.resolve(dir);
    }
    realRootCache.set(dir, real);
  }
  return real;
}

function getResolver(resolveRoot) {
  let resolver = resolverCache.get(resolveRoot);
  if (!resolver) {
    resolver = new ResolverFactory({
      conditionNames: ['react-native', 'node', 'import', 'require', 'default'],
      extensions: [
        '.ios.ts',
        '.ios.tsx',
        '.android.ts',
        '.android.tsx',
        '.native.ts',
        '.native.tsx',
        '.ts',
        '.tsx',
        '.d.ts',
        '.mts',
        '.cts',
        '.mjs',
        '.cjs',
        '.js',
        '.jsx',
        '.json',
      ],
      extensionAlias: TS_EXTENSION_ALIAS,
      tsconfig: { configFile: path.join(resolveRoot, 'tsconfig.json') },
    });
    resolverCache.set(resolveRoot, resolver);
  }
  return resolver;
}

function toPosix(filePath) {
  return filePath.split(path.sep).join('/');
}

function staticString(node) {
  if (!node) return undefined;
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) {
    const cooked = node.quasis[0]?.value?.cooked;
    return typeof cooked === 'string' ? cooked : undefined;
  }
  return undefined;
}

function isInsideOrEqual(candidate, prefix) {
  const normalized = prefix.replace(/^\.\//, '').replace(/\/+$/, '');
  if (!normalized || normalized === '.') return true;
  return candidate === normalized || candidate.startsWith(`${normalized}/`);
}

function matchesTargetOrFrom(candidate, matcher) {
  const normalized = matcher.replace(/^\.\//, '').replace(/\/+$/, '');
  if (!normalized || normalized === '.') return true;
  if (/[*?{}()[\]!]/.test(normalized)) {
    return path.posix.matchesGlob(candidate, normalized);
  }
  return candidate === normalized || candidate.startsWith(`${normalized}/`);
}

function matchesPatternGlob(specifier, glob) {
  if (specifier === glob) return true;
  if (path.posix.matchesGlob(specifier, glob)) return true;
  // path.posix.matchesGlob treats leading `..` segments specially for `**/...` patterns.
  if (glob.startsWith('**/')) {
    const tailGlob = glob.slice(3);
    const segments = specifier.split('/');
    for (let index = 0; index < segments.length; index += 1) {
      if (segments[index] === '..' || segments[index] === '.') continue;
      const suffix = segments.slice(index).join('/');
      if (suffix === tailGlob || path.posix.matchesGlob(suffix, tailGlob)) return true;
    }
  }
  return false;
}

function createModuleLoadVisitors(onModuleLoad) {
  return {
    ImportDeclaration(node) {
      if (typeof node.source?.value === 'string') onModuleLoad(node, node.source.value);
    },
    ExportNamedDeclaration(node) {
      if (typeof node.source?.value === 'string') onModuleLoad(node, node.source.value);
    },
    ExportAllDeclaration(node) {
      if (typeof node.source?.value === 'string') onModuleLoad(node, node.source.value);
    },
    ImportExpression(node) {
      const value = staticString(node.source);
      if (value !== undefined) onModuleLoad(node, value);
    },
    TSImportEqualsDeclaration(node) {
      if (node.moduleReference?.type === 'TSExternalModuleReference') {
        const value = staticString(node.moduleReference.expression);
        if (value !== undefined) onModuleLoad(node, value);
      }
    },
    TSImportType(node) {
      const value = staticString(node.source ?? node.argument?.literal);
      if (value !== undefined) onModuleLoad(node, value);
    },
    CallExpression(node) {
      if (node.callee.type !== 'Identifier' || node.callee.name !== 'require') return;
      const value = staticString(node.arguments[0]);
      if (value !== undefined) onModuleLoad(node, value);
    },
  };
}

function propertyName(node) {
  const property = node.property ?? node.key;
  return node.computed ? staticString(property) : (property.name ?? property.value);
}

function httpGuidance(file) {
  if (file.startsWith('src/frontend/') || file.startsWith('src/app/'))
    return 'Use Data API hooks for resources or useBackendModule() for workflows. See docs/references/architecture-overview.md#request-routing.';
  if (/^src\/(shared|backend\/(data|core)|bootstrap\/preboot)\//.test(file))
    return 'Keep network I/O in the owning backend service. Pass validated data into this layer. See docs/guides/extending.md#add-an-external-request.';
  if (file.startsWith('src/backend/ai/agent/runtime/'))
    return 'Use the injected transport. Bind the model client in piModelResolver.ts or account access in PiProviderAccountAdapter.ts. See src/backend/ai/README.md.';
  return 'Use createHttpClient for finite requests or createFetchBridge for a fetch-based SDK from @/backend/services/http. See src/backend/services/http/README.md for stream owners.';
}

function frontendCapabilityVisitors(context) {
  const file = toPosix(path.relative(context.options[0].basePath, context.filename));
  const providerSettings = 'src/frontend/features/settings/provider/';
  const providerConfiguration = 'src/frontend/components/ProviderConfiguration/';
  const picker = file.startsWith('src/frontend/components/ModelPicker/');
  const miniApps = file.startsWith('src/frontend/features/miniApps/');
  const names = new Map();
  const localName = (node) => names.get(node.name) ?? node.name;
  const report = (node, message) => context.report({ node, message });
  const reportedSignIns = new Set();
  const reportSignIn = (node) => {
    if (reportedSignIns.has(node)) return;
    reportedSignIns.add(node);
    report(node, 'Use ProviderAccountSection to start and confirm provider sign-in.');
  };
  const reportWrite = (node) =>
    report(node, 'Use useProviderActions or useModelActions so writes refresh the catalog.');
  function checkBackendModule(node, key) {
    if (key === 'providers' && file !== 'src/frontend/appShell/account/useProviderAccount.ts') {
      for (const method of ['begin', 'signIn']) {
        memberPathTracker(context, reportSignIn).followValue(node, ['accounts', method]);
      }
    }
    if (file === 'src/frontend/data/providers/useCatalogActions.ts') return;
    if (key === 'providers') {
      memberPathTracker(context, reportWrite).followValue(node, ['enable']);
      memberPathTracker(context, reportWrite).followValue(node, ['importPreset']);
    } else if (key === 'models') {
      memberPathTracker(context, reportWrite).followValue(node, ['reconcile']);
    }
  }
  const isRouteOrFeature = file.startsWith('src/app/') || file.startsWith('src/frontend/features/');
  const composerEditingHooks = [
    'useComposerPresentationState',
    'useOptionalComposerPresentationState',
  ];
  const reportComposerEditingState = (node) =>
    report(
      node,
      'Keep composer editing-state subscriptions inside shared composer components (src/frontend/components/Composer); read a stable signal or isolate updates in a leaf component.',
    );
  const reportKeyboardController = (node) =>
    report(
      node,
      'Use CherryUI keyboard layout primitives (KeyboardForm, KeyboardSpacer, ConversationFrame) instead of importing keyboard animation or layout APIs directly; only KeyboardController and KeyboardEvents are permitted in app code.',
    );
  const modules = createModuleLoadVisitors((node, source) => {
    const isTypeOnlyLoad =
      node.type === 'TSImportType' || node.importKind === 'type' || node.exportKind === 'type';
    if (source === 'expo-clipboard' && file !== 'src/frontend/hooks/useClipboard.ts') {
      report(node, 'Use useClipboard for writes and readClipboard for reads.');
    }
    if (!isTypeOnlyLoad) {
      if (source.startsWith('react-native-keyboard-controller/')) {
        reportKeyboardController(node);
      } else if (source === 'react-native-keyboard-controller') {
        if (node.type === 'ImportDeclaration' || node.type === 'ExportNamedDeclaration') {
          for (const specifier of node.specifiers ?? []) {
            if (specifier.importKind === 'type' || specifier.exportKind === 'type') continue;
            const importedName = (specifier.imported ?? specifier.local)?.name;
            const isAllowedNamed =
              (specifier.type === 'ImportSpecifier' || specifier.type === 'ExportSpecifier') &&
              (importedName === 'KeyboardController' || importedName === 'KeyboardEvents');
            if (!isAllowedNamed) reportKeyboardController(specifier);
          }
        } else {
          reportKeyboardController(node);
        }
      }

      if (
        isRouteOrFeature &&
        (source === '@/frontend/components/Composer' ||
          source.startsWith('@/frontend/components/Composer/') ||
          /(?:^|\/)Composer(?:\/|$)/.test(source))
      ) {
        if (node.type === 'ImportDeclaration' || node.type === 'ExportNamedDeclaration') {
          for (const specifier of node.specifiers ?? []) {
            if (specifier.importKind === 'type' || specifier.exportKind === 'type') continue;
            if (specifier.type === 'ImportNamespaceSpecifier') {
              for (const hook of composerEditingHooks) {
                memberPathTracker(context, reportComposerEditingState).followBinding(
                  specifier.local,
                  [hook],
                );
              }
            } else {
              const importedName = (specifier.imported ?? specifier.local)?.name;
              if (composerEditingHooks.includes(importedName)) {
                reportComposerEditingState(specifier);
              }
            }
          }
        } else if (node.type === 'TSImportEqualsDeclaration') {
          for (const hook of composerEditingHooks) {
            memberPathTracker(context, reportComposerEditingState).followBinding(node.id, [hook]);
          }
        } else if (node.type === 'CallExpression' || node.type === 'ImportExpression') {
          for (const hook of composerEditingHooks) {
            memberPathTracker(context, reportComposerEditingState).followValue(node, [hook]);
          }
        }
      }
    }
    for (const specifier of node.specifiers ?? []) {
      const name = (specifier.imported ?? specifier.local)?.name;
      if (specifier.imported) names.set(specifier.local.name, name);
      if (
        source === 'react-native' &&
        name === 'AppState' &&
        file !== 'src/frontend/utils/appLifecycle.ts'
      ) {
        report(
          specifier,
          'Use usePageVisibility for pages or observeAppLifecycle for application events.',
        );
      }
      if (
        name === 'useProviderAccount' &&
        file !== 'src/frontend/appShell/account/index.ts' &&
        file !== providerConfiguration + 'components/ProviderAccountSection/index.tsx'
      ) {
        report(
          specifier,
          'Render ProviderAccountSection so first sign-in keeps its setup intent during credential refresh.',
        );
      }
      if (
        !picker &&
        (name === 'MODEL_SELECTIONS' ||
          name === 'getAvailableCloudSubscriptionModelIds' ||
          name === 'matchesModelTypeFilter' ||
          (name === 'cloudUseForModel' &&
            file !== 'src/frontend/appShell/cloud/cloudModelOffers.ts'))
      ) {
        report(
          specifier,
          'Pass purpose to ModelPickerDrawer, useSelectedModelItem, useModelPickerData or getSubscriptionModelIds.',
        );
      }
      if (
        (name === 'prepareSharedFile' || name === 'useSaveImagesToPhotos') &&
        source.endsWith('/fileExport') &&
        !file.startsWith('src/frontend/appShell/fileExport/') &&
        !file.startsWith('src/frontend/appShell/sharing/') &&
        !file.startsWith('src/frontend/features/sharing/')
      ) {
        report(
          specifier,
          'Use useFileActions from @/frontend/appShell/sharing to export or save files.',
        );
      }
    }
  });

  return {
    ...modules,
    CallExpression(node) {
      modules.CallExpression(node);
      const { callee } = node;
      const name = callee.type === 'MemberExpression' ? propertyName(callee) : localName(callee);
      if (name === 'useBackendModule' || name === 'useOptionalBackendModule') {
        const key = staticString(node.arguments[0]);
        checkBackendModule(node, key);
        if (
          key === 'permissions' &&
          file !== 'src/frontend/hooks/devicePermission/useDeviceAccess.ts' &&
          file !== 'src/frontend/hooks/useDevicePermissionStatuses.ts'
        ) {
          report(
            node,
            'Use useDeviceAccess for actions or useDevicePermissionStatuses for status lists.',
          );
        }
      }
      if (
        name === 'useMutation' &&
        /^\/(providers|models)(\/|$)/.test(staticString(node.arguments[1])) &&
        !file.startsWith('src/frontend/data/providers/')
      ) {
        report(
          node,
          'Use the typed catalog hooks in @/frontend/data/providers/useCatalogMutations or useDeleteProvider.',
        );
      }
    },
    MemberExpression(node) {
      const name = propertyName(node);
      if (
        /^(preview|install)From(Url|Html|File)$/.test(name) &&
        file !== 'src/frontend/hooks/miniApps/useMiniAppInstaller.ts'
      ) {
        report(node, 'Use useMiniAppInstaller to preview and install the same reviewed input.');
      }
      if (
        name === 'provisionProvider' &&
        file !== providerSettings + 'detail/hooks/useProviderAutoSync.ts'
      ) {
        report(node, 'Use useProviderAutoSync for initial provider setup.');
      }
      if (
        (file.startsWith(providerSettings) || file.startsWith(providerConfiguration)) &&
        (name === 'signIn' || name === 'begin') &&
        (node.object.name === 'accounts' ||
          (node.object.type === 'MemberExpression' && propertyName(node.object) === 'accounts'))
      ) {
        reportSignIn(node);
      }
    },
    JSXOpeningElement(node) {
      if (!miniApps || localName(node.name.property ?? node.name) !== 'ModelPickerDrawer') return;
      const purpose = node.attributes.find(
        (attribute) => attribute.name?.name === 'purpose',
      )?.value;
      if (staticString(purpose?.expression ?? purpose) !== 'miniApp') {
        report(
          node,
          'Use purpose="miniApp" for MiniApp slots so selection matches save and execution.',
        );
      }
    },
  };
}

function directHttpVisitors(context) {
  const { basePath, expoFetchOwners, globalFetchOwner } = context.options[0];
  const file = toPosix(path.relative(basePath, context.filename));
  const report = (node) => context.report({ node, message: httpGuidance(file) });
  const isTransport = (name) => name === 'fetch' || name === 'XMLHttpRequest';

  // Inspect references, not spellings. SDK adapters accept a local fetch and use typeof fetch.
  function checkGlobal({ identifier, resolved }) {
    if (resolved?.defs.length) return;
    const { name, parent } = identifier;
    if (parent.type === 'TSTypeQuery' || parent.type === 'TSQualifiedName') return;
    if (isTransport(name)) return report(identifier);
    if (parent.type === 'MemberExpression' && parent.object === identifier) {
      const property = propertyName(parent);
      if (name === 'globalThis' && property === 'fetch' && file === globalFetchOwner) return;
      if (isTransport(property)) report(parent);
    }
    const pattern =
      parent.type === 'VariableDeclarator' && parent.init === identifier
        ? parent.id
        : parent.type === 'AssignmentExpression' && parent.right === identifier
          ? parent.left
          : undefined;
    if (pattern?.type === 'ObjectPattern') {
      for (const property of pattern.properties) {
        if (property.type === 'Property' && isTransport(propertyName(property))) report(property);
      }
    }
  }

  return {
    ...createModuleLoadVisitors((node, source) => {
      if (/^axios(?:\/|$)/.test(source) && !file.startsWith('src/backend/services/http/'))
        report(node);
      if (/^expo\/fetch(?:[./]|$)/.test(source) && !expoFetchOwners.includes(file)) report(node);
    }),
    Program(node) {
      if (!/\b(?:fetch|XMLHttpRequest)\b/.test(context.sourceCode.text)) return;
      const scope = context.sourceCode.getScope(node);
      const names = ['fetch', 'XMLHttpRequest', 'globalThis', 'window', 'global', 'self'];
      for (const name of names) {
        for (const reference of scope.set.get(name)?.references ?? []) checkGlobal(reference);
      }
      // The configured environment may leave a host global unresolved.
      for (const reference of scope.through) {
        if (names.includes(reference.identifier.name)) checkGlobal(reference);
      }
    },
  };
}

// Resolving a runtime by name bypasses import boundaries. Only direct, typed data dependencies
// and the coordinator that fences Data API deletes belong in this layer.
const dataDependencies = new Set([
  'DbService',
  'CacheService',
  'PreferenceService',
  'ResourceScopeCoordinator',
]);

function dataServiceAccess(context) {
  const report = (node) =>
    context.report({
      node,
      message:
        'Pass workflow decisions into data services. Resolve only data dependencies through application.get().',
    });
  return createModuleLoadVisitors((node, source) => {
    if (!/(?:^|\/)core\/application(?:\/index(?:\.[cm]?[jt]s)?)?\/?$/.test(source)) return;
    if (node.importKind === 'type' || node.exportKind === 'type' || node.type === 'TSImportType')
      return;
    if (node.type !== 'ImportDeclaration') return report(node);
    for (const specifier of node.specifiers) {
      if (specifier.importKind === 'type') continue;
      if (specifier.imported?.name !== 'application') {
        report(specifier);
        continue;
      }
      const [binding] = context.sourceCode.getDeclaredVariables(specifier);
      for (const { identifier } of binding?.references ?? []) {
        const access = identifier.parent;
        const call = access.parent;
        if (
          access.type !== 'MemberExpression' ||
          access.object !== identifier ||
          (access.computed ? staticString(access.property) : access.property.name) !== 'get' ||
          call.type !== 'CallExpression' ||
          call.callee !== access ||
          !dataDependencies.has(staticString(call.arguments[0]))
        )
          report(identifier);
      }
    }
  });
}

// Follow a known module member through local aliases, destructuring and lazy loaders.
// A binding can expose several guarded members, so each path has its own visited set.
function memberPathTracker(context, report, recordField) {
  const { sourceCode } = context;
  const visited = new Set();
  function followBinding(target, path) {
    if (path.length === 0) return report(target);
    if (target.type === 'ObjectPattern') {
      for (const property of target.properties) {
        if (property.type === 'Property' && propertyName(property) === path[0])
          followBinding(property.value, path.slice(1));
      }
    } else if (
      target.type === 'PropertyDefinition' ||
      (target.type === 'MemberExpression' && target.object.type === 'ThisExpression')
    ) {
      recordField?.(target, path);
    } else if (target.type === 'Identifier') {
      for (let scope = sourceCode.getScope(target); scope; scope = scope.upper) {
        const binding = scope.set.get(target.name);
        if (!binding) continue;
        if (visited.has(binding)) return;
        visited.add(binding);
        for (const ref of binding.references) {
          if (ref.isRead()) followValue(ref.identifier, path);
        }
        return;
      }
    }
  }

  function followValue(node, path) {
    if (path.length === 0) return report(node);
    const parent = node.parent;
    if (
      ['TSAsExpression', 'TSNonNullExpression', 'ChainExpression', 'AwaitExpression'].includes(
        parent.type,
      )
    ) {
      followValue(parent, path);
    } else if (
      parent.type === 'MemberExpression' &&
      parent.object === node &&
      propertyName(parent) === path[0]
    ) {
      followValue(parent, path.slice(1));
    } else if (parent.type === 'PropertyDefinition' && parent.value === node) {
      followBinding(parent, path);
    } else if (parent.type === 'VariableDeclarator' && parent.init === node) {
      followBinding(parent.id, path);
    } else if (parent.type === 'AssignmentExpression' && parent.right === node) {
      followBinding(parent.left, path);
    } else if (parent.type === 'ReturnStatement' || parent.type === 'ArrowFunctionExpression') {
      // A lazy native loader exposes the module to callers of the function.
      const fn =
        parent.type === 'ArrowFunctionExpression'
          ? parent
          : sourceCode
              .getAncestors(parent)
              .findLast((ancestor) => ancestor.type.includes('Function'));
      if (fn?.parent.type === 'VariableDeclarator') followBinding(fn.parent.id, ['()', ...path]);
      else if (fn?.id) followBinding(fn.id, ['()', ...path]);
    } else if (parent.type === 'CallExpression' && parent.callee === node && path[0] === '()') {
      followValue(parent, path.slice(1));
    }
  }

  return { followBinding, followValue };
}

// Follow only the two native exports. Speech and media permissions use the same method name.
function systemPromptVisitors(context) {
  const { sourceCode } = context;
  const fields = new Map();
  const fieldReads = [];
  const fieldOwner = (node) =>
    sourceCode.getAncestors(node).findLast((parent) => parent.type === 'ClassBody');
  const report = (node) =>
    context.report({
      node,
      message:
        'Request system permissions through DevicePermissions or Backend.permissions to serialize prompts.',
    });

  const { followBinding, followValue } = memberPathTracker(context, report, (target, path) => {
    const owner = fieldOwner(target);
    const name = propertyName(target);
    if (!owner || !name) return;
    if (!fields.has(owner)) fields.set(owner, new Map());
    fields.get(owner).set(name, path);
  });

  return {
    ...createModuleLoadVisitors((node, source) => {
      if (source !== 'expo-notifications' && source !== 'react-native') return;
      const path =
        source === 'expo-notifications'
          ? ['requestPermissionsAsync']
          : ['PermissionsAndroid', 'request'];
      if (node.type === 'ImportDeclaration' && node.importKind !== 'type') {
        for (const specifier of node.specifiers) {
          if (specifier.importKind === 'type') continue;
          const imported = specifier.imported?.name ?? specifier.imported?.value;
          if (!imported || imported === 'default') followBinding(specifier.local, path);
          else if (imported === path[0]) followBinding(specifier.local, path.slice(1));
        }
      } else if (
        node.type === 'ExportNamedDeclaration' &&
        node.exportKind !== 'type' &&
        path.length === 1
      ) {
        for (const specifier of node.specifiers) {
          if (specifier.exportKind !== 'type' && specifier.local.name === path[0])
            report(specifier);
        }
      } else if (node.type === 'TSImportEqualsDeclaration') followBinding(node.id, path);
      else if (node.type === 'CallExpression' || node.type === 'ImportExpression')
        followValue(node, path);
    }),
    MemberExpression(node) {
      if (node.object.type === 'ThisExpression' && node.parent.type === 'MemberExpression')
        fieldReads.push(node);
    },
    'Program:exit'() {
      if (!fields.size) return;
      for (const node of fieldReads) {
        const path = fields.get(fieldOwner(node))?.get(propertyName(node));
        if (path) followValue(node, path);
      }
    },
  };
}

const PARENT_RELATIVE_ASSETS_RE = /^\.\.\/(?:[^/]+\/)*assets\//;

function resolveRelativeToRoot(resolved, basePath, resolveRoot) {
  const fromBase = toPosix(path.relative(basePath, resolved));
  if (fromBase && !fromBase.startsWith('../') && fromBase !== '..') return fromBase;
  if (resolveRoot && resolveRoot !== basePath) {
    const fromResolveRoot = toPosix(path.relative(resolveRoot, resolved));
    if (fromResolveRoot && !fromResolveRoot.startsWith('../') && fromResolveRoot !== '..') {
      return fromResolveRoot;
    }
  }
  return undefined;
}

function fileResolver(filename, basePath, resolveRoot) {
  const relFile = toPosix(path.relative(basePath, filename));
  const resolver = getResolver(resolveRoot);

  return function resolveWithRoot(specifier) {
    const direct = resolver.sync(path.dirname(filename), specifier).path;
    if (direct) return { resolvedPath: direct, ownerRoot: basePath };
    if (resolveRoot !== basePath) {
      const mirroredDir = path.dirname(path.join(resolveRoot, relFile));
      const mirrored = resolver.sync(mirroredDir, specifier).path;
      if (mirrored) return { resolvedPath: mirrored, ownerRoot: resolveRoot };
    }
    return undefined;
  };
}

function isLazyLoad(context, node) {
  const binding = node.parent;
  const query = binding.id?.typeAnnotation?.typeAnnotation;
  const type = query?.exprName;
  const source = staticString(node.arguments[0]);
  if (
    node.arguments.length !== 1 ||
    !source ||
    node.arguments[0].type !== 'Literal' ||
    node.optional ||
    binding.type !== 'VariableDeclarator' ||
    binding.init !== node ||
    binding.parent.kind !== 'const' ||
    query?.type !== 'TSTypeQuery' ||
    type?.type !== 'TSImportType' ||
    type.qualifier ||
    staticString(type.source ?? type.argument?.literal) !== source
  )
    return false;

  const functions = context.sourceCode
    .getAncestors(node)
    .filter((parent) =>
      ['ArrowFunctionExpression', 'FunctionExpression', 'FunctionDeclaration'].includes(
        parent.type,
      ),
    );
  if (functions.length !== 2) return false;
  const [factory, callback] = functions;
  const owner = callback.parent;
  const file = toPosix(context.filename);
  if (file.endsWith('/data/api/registry/index.ts')) {
    return (
      factory.id?.name === 'createLazyDataApiRoutes' &&
      owner.type === 'Property' &&
      owner.key.name === 'load' &&
      !owner.computed &&
      owner.kind === 'init' &&
      owner.parent.parent.type === 'ArrayExpression' &&
      owner.parent.parent.parent.key?.name === 'lazyGroups'
    );
  }
  const isDataFactory = file.endsWith('/composition/dataServices/index.ts');
  if (factory.id?.name !== (isDataFactory ? 'createDataServices' : 'createBackend')) return false;
  if (owner.type === 'Property' && owner.kind === 'get') {
    const container = owner.parent.parent;
    return isDataFactory
      ? container.type === 'ReturnStatement'
      : container.type === 'Property' &&
          !container.computed &&
          ['backend', 'dataApiDependencies'].includes(container.key.name) &&
          container.parent.parent.type === 'ReturnStatement';
  }
  return (
    file.endsWith('/composition/workflows/index.ts') &&
    owner.type === 'CallExpression' &&
    owner.callee.type === 'Identifier' &&
    owner.callee.name === 'deferModule' &&
    owner.arguments[0] === callback
  );
}

function checkRowTypes(context, program) {
  const tables = [];
  const types = new Map();
  for (const statement of program.body) {
    if (statement.type !== 'ExportNamedDeclaration') continue;
    const declaration = statement.declaration;
    if (declaration?.type === 'TSTypeAliasDeclaration') {
      types.set(declaration.id.name, declaration.typeAnnotation);
    } else if (declaration?.type === 'VariableDeclaration') {
      for (const { id, init } of declaration.declarations) {
        if (
          id.type === 'Identifier' &&
          init?.type === 'CallExpression' &&
          init.callee.name === 'sqliteTable'
        )
          tables.push(id);
      }
    }
  }
  for (const table of tables) {
    const stem = table.name[0].toUpperCase() + table.name.slice(1).replace(/Table$/, '');
    for (const [name, property] of [
      [`${stem}Row`, '$inferSelect'],
      [`Insert${stem}Row`, '$inferInsert'],
    ]) {
      const query = types.get(name);
      const target = query?.exprName;
      if (
        query?.type === 'TSTypeQuery' &&
        target.type === 'TSQualifiedName' &&
        target.left.name === table.name &&
        target.right.name === property
      )
        continue;
      context.report({
        node: table,
        message: `Export ${name} as typeof ${table.name}.${property}`,
      });
    }
  }
}

function findCaseMismatch(resolvedPath, rootDir) {
  const realRoot = getRealRoot(rootDir);
  const rel = toPosix(path.relative(rootDir, resolvedPath));
  if (!rel || rel.startsWith('../') || rel === '..' || rel.startsWith('node_modules/')) {
    return undefined;
  }
  let realPath;
  try {
    realPath = fs.realpathSync.native(resolvedPath);
  } catch {
    return undefined;
  }
  const normalizedResolved = path.join(realRoot, ...rel.split('/'));
  if (
    normalizedResolved.toLowerCase() === realPath.toLowerCase() &&
    normalizedResolved !== realPath
  ) {
    return toPosix(path.relative(realRoot, realPath));
  }
  return undefined;
}

module.exports = {
  meta: { name: 'cherry-boundaries' },
  rules: {
    'no-direct-http': {
      meta: {
        type: 'problem',
        schema: [
          {
            type: 'object',
            properties: {
              basePath: { type: 'string' },
              expoFetchOwners: { type: 'array', items: { type: 'string' } },
              globalFetchOwner: { type: 'string' },
            },
            required: ['basePath', 'expoFetchOwners', 'globalFetchOwner'],
            additionalProperties: false,
          },
        ],
      },
      create: directHttpVisitors,
    },
    'frontend-capability-owners': {
      meta: {
        type: 'problem',
        schema: [
          {
            type: 'object',
            properties: { basePath: { type: 'string' } },
            required: ['basePath'],
            additionalProperties: false,
          },
        ],
      },
      create: frontendCapabilityVisitors,
    },
    'no-manual-catalog-refresh': {
      meta: { type: 'problem', schema: [] },
      create(context) {
        return {
          MemberExpression(node) {
            if (['invalidateQueries', 'refetchQueries'].includes(propertyName(node))) {
              context.report({
                node,
                message:
                  'Use the committed catalog change notification. Refresh queries in the data layer.',
              });
            }
          },
        };
      },
    },
    'data-service-access': {
      meta: { type: 'problem', schema: [] },
      create: dataServiceAccess,
    },
    'no-direct-system-prompt': {
      meta: { type: 'problem', schema: [] },
      create: systemPromptVisitors,
    },
    'typed-lazy-require': {
      meta: { type: 'problem', schema: [] },
      create(context) {
        const report = (node) =>
          context.report({
            node,
            message:
              'Use a const with a matching typeof import() in a deferred backend factory, service getter or route loader.',
          });
        return {
          CallExpression(node) {
            if (
              node.callee.type === 'Identifier' &&
              node.callee.name === 'require' &&
              !isLazyLoad(context, node)
            )
              report(node);
          },
          TSImportEqualsDeclaration(node) {
            if (node.moduleReference.type === 'TSExternalModuleReference') report(node);
          },
        };
      },
    },
    'require-table-row-types': {
      meta: { type: 'problem', schema: [] },
      create(context) {
        return { Program: (program) => checkRowTypes(context, program) };
      },
    },
    'component-entry': {
      meta: { type: 'problem', schema: [] },
      create(context) {
        const { dir, name } = path.parse(context.filename);
        const owner = path.basename(dir);
        const ui = toPosix(context.filename).includes('/packages/ui/src/');
        const entry = name === 'index';
        const stem = name.replace(/\.(?:ios|android|native|web)$/, '');
        if (
          !entry &&
          stem === owner &&
          ['ios', 'android', 'native', 'web'].some((platform) =>
            fs.existsSync(path.join(dir, stem + '.' + platform + '.tsx')),
          ) &&
          ['index.ts', 'index.tsx'].some((file) => fs.existsSync(path.join(dir, file)))
        )
          return {};

        return {
          Program(node) {
            if (entry && ui) {
              if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(owner)) {
                context.report({
                  node,
                  message: 'Use a kebab-case directory name for a CherryUI component.',
                });
              }
              return;
            }

            // Compound surfaces and page modules may export peers under different names.
            const values = [];
            for (const statement of node.body) {
              if (
                statement.type !== 'ExportNamedDeclaration' &&
                statement.type !== 'ExportDefaultDeclaration'
              )
                continue;
              const decl = statement.declaration;
              if (decl?.type === 'FunctionDeclaration' || decl?.type === 'ClassDeclaration') {
                if (decl.id) values.push(decl.id);
              } else if (decl?.type === 'VariableDeclaration') {
                for (const { id } of decl.declarations)
                  if (id.type === 'Identifier') values.push(id);
              }
            }
            const primary = values.length === 1 && /^[A-Z]/.test(values[0].name) ? values[0] : null;
            if (!entry) {
              if (ui ? name.startsWith('use-') : !primary && !/^[A-Z]/.test(stem)) return;
              context.report({
                node,
                message:
                  'Give the component its own ' +
                  (ui ? stem : (primary?.name ?? stem)) +
                  '/index.tsx. Keep platform variants beside a single directory entry.',
              });
            } else if (
              primary &&
              primary.name !== owner &&
              (/^[A-Z]/.test(owner) || path.basename(path.dirname(dir)) === 'components')
            ) {
              context.report({
                node: primary,
                message:
                  'Name this component directory ' + primary.name + ' to match its primary export.',
              });
            }
          },
        };
      },
    },
    'unique-module-entry': {
      meta: { type: 'problem', schema: [] },
      create(context) {
        // Check both sides so incremental lint also catches a new sibling beside an old entry.
        const { dir, name, ext } = path.parse(context.filename);
        const candidates =
          name === 'index'
            ? [path.join(dir, ext === '.ts' ? 'index.tsx' : 'index.ts'), dir + '.ts', dir + '.tsx']
            : ['index.ts', 'index.tsx'].map((entry) => path.join(dir, name, entry));
        const conflict = candidates.find((file) => fs.existsSync(file));
        if (!conflict) return {};
        return {
          Program(node) {
            context.report({
              node,
              message: `Conflicting module entry ${toPosix(path.relative(dir, conflict))}. Keep one index.ts or index.tsx and remove the shadowing file.`,
            });
          },
        };
      },
    },
    'no-self-index': {
      meta: {
        type: 'problem',
        schema: [
          {
            type: 'object',
            properties: { basePath: { type: 'string' }, resolveRoot: { type: 'string' } },
            additionalProperties: false,
          },
        ],
      },
      create(context) {
        const { basePath = process.cwd(), resolveRoot = basePath } = context.options[0] ?? {};
        const relative = toPosix(path.relative(basePath, context.filename));
        const resolve = fileResolver(context.filename, basePath, resolveRoot);
        return createModuleLoadVisitors((node, specifier) => {
          if (!/^(?:\.{1,2}(?:\/|$)|@(?:ui)?\/)/.test(specifier)) return;
          const match = resolve(specifier);
          if (!match || !/^index\.tsx?$/.test(path.basename(match.resolvedPath))) return;
          const target = resolveRelativeToRoot(match.resolvedPath, basePath, resolveRoot);
          if (target && isInsideOrEqual(relative, path.posix.dirname(target))) {
            context.report({
              node,
              message:
                'Import a sibling or shared implementation directly. Do not import the current or parent module entry.',
            });
          }
        });
      },
    },
    'no-export-all': {
      meta: { type: 'problem', schema: [] },
      create(context) {
        return {
          ExportAllDeclaration(node) {
            context.report({
              node,
              message:
                'Star re-exports eagerly load their modules during startup. Use named re-exports so Metro can load modules on first use.',
            });
          },
        };
      },
    },
    'no-parent-relative-assets': {
      meta: { type: 'problem', schema: [] },
      create(context) {
        return createModuleLoadVisitors((node, specifier) => {
          if (PARENT_RELATIVE_ASSETS_RE.test(specifier)) {
            context.report({
              node,
              message: 'Use @/assets/... instead of traversing parent directories to load assets.',
            });
          }
        });
      },
    },
    'no-unresolved': {
      meta: {
        type: 'problem',
        schema: [
          {
            type: 'object',
            properties: {
              basePath: { type: 'string' },
              resolveRoot: { type: 'string' },
              assetsOnly: { type: 'boolean' },
            },
            additionalProperties: false,
          },
        ],
      },
      create(context) {
        const option = context.options[0] ?? {};
        const basePath = option.basePath ? path.resolve(option.basePath) : process.cwd();
        const resolveRoot = option.resolveRoot ? path.resolve(option.resolveRoot) : basePath;
        const assetsOnly = Boolean(option.assetsOnly);
        const filename = context.filename;
        const resolveWithRoot = fileResolver(filename, basePath, resolveRoot);

        return createModuleLoadVisitors((node, specifier) => {
          if (!specifier || isBuiltin(specifier) || /^(?:https?|data|file):/.test(specifier)) {
            return;
          }
          if (assetsOnly) {
            const isLocal =
              specifier.startsWith('.') ||
              specifier.startsWith('@/') ||
              specifier.startsWith('@ui/');
            if (!isLocal || !STATIC_ASSET_EXT_RE.test(specifier)) return;
          }
          const match = resolveWithRoot(specifier);
          if (!match) {
            context.report({
              node,
              message: `Unable to resolve path to module '${specifier}'.`,
            });
            return;
          }
          const actualRelativePath = findCaseMismatch(match.resolvedPath, match.ownerRoot);
          if (actualRelativePath) {
            context.report({
              node,
              message: `Casing of '${specifier}' does not match the underlying filesystem path '${actualRelativePath}'.`,
            });
          }
        });
      },
    },
    'no-restricted-paths': {
      meta: {
        type: 'problem',
        schema: [
          {
            type: 'object',
            properties: {
              basePath: { type: 'string' },
              resolveRoot: { type: 'string' },
              patterns: { type: 'array' },
              zones: { type: 'array' },
            },
            additionalProperties: false,
          },
        ],
      },
      create(context) {
        const option = context.options[0] ?? {};
        const basePath = option.basePath ? path.resolve(option.basePath) : process.cwd();
        const resolveRoot = option.resolveRoot ? path.resolve(option.resolveRoot) : basePath;
        const patterns = option.patterns ?? [];
        const zones = option.zones ?? [];
        const filename = context.filename;
        const relFile = toPosix(path.relative(basePath, filename));

        const compiledPatterns = patterns.map((pattern) => ({
          ...pattern,
          compiledRegex: pattern.regex ? new RegExp(pattern.regex) : undefined,
        }));

        const matchingZones = zones.filter((zone) => {
          const targets = Array.isArray(zone.target) ? zone.target : [zone.target];
          return (
            targets.some((target) => matchesTargetOrFrom(relFile, target)) &&
            !zone.excludeTargets?.some((target) => matchesTargetOrFrom(relFile, target))
          );
        });

        const resolve =
          matchingZones.length > 0 ? fileResolver(filename, basePath, resolveRoot) : undefined;

        function resolveModulePath(specifier) {
          if (!resolve) return undefined;
          const isPathLike =
            specifier.startsWith('.') ||
            specifier.startsWith('@/') ||
            specifier.startsWith('@shared/') ||
            specifier.startsWith('@ui/') ||
            specifier === '@logger' ||
            specifier.startsWith('@cherrystudio/');
          if (!isPathLike) return undefined;

          const match = resolve(specifier);
          if (match) return resolveRelativeToRoot(match.resolvedPath, basePath, resolveRoot);

          // Relative targets may refer to directories or non-existent probe siblings.
          if (specifier.startsWith('.')) {
            const lexical = path.resolve(path.dirname(path.join(resolveRoot, relFile)), specifier);
            return resolveRelativeToRoot(lexical, basePath, resolveRoot);
          }

          return undefined;
        }

        return createModuleLoadVisitors((node, specifier) => {
          for (const pattern of compiledPatterns) {
            if (pattern.compiledRegex && pattern.compiledRegex.test(specifier)) {
              context.report({ node, message: pattern.message });
              return;
            }
            if (
              pattern.group &&
              pattern.group.some((glob) => matchesPatternGlob(specifier, glob))
            ) {
              context.report({ node, message: pattern.message });
              return;
            }
          }

          if (matchingZones.length === 0) return;
          const relTarget = resolveModulePath(specifier);
          if (!relTarget) return;

          for (const zone of matchingZones) {
            const froms = Array.isArray(zone.from) ? zone.from : [zone.from];
            for (const fromEntry of froms) {
              if (!matchesTargetOrFrom(relTarget, fromEntry)) continue;
              const baseFrom = fromEntry.replace(/^\.\//, '').replace(/\/+$/, '');
              const exempted = (zone.except ?? []).some((exceptEntry) => {
                const joined = toPosix(path.posix.join(baseFrom, exceptEntry));
                return isInsideOrEqual(relTarget, joined) || matchesTargetOrFrom(relTarget, joined);
              });
              if (!exempted) {
                context.report({ node, message: zone.message });
                return;
              }
            }
          }
        });
      },
    },
  },
};
