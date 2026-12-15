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
        const relFile = toPosix(path.relative(basePath, filename));
        const resolver = getResolver(resolveRoot);

        function resolveWithRoot(specifier) {
          const direct = resolver.sync(path.dirname(filename), specifier).path;
          if (direct) return { resolvedPath: direct, ownerRoot: basePath };
          if (resolveRoot !== basePath) {
            const mirroredDir = path.dirname(path.join(resolveRoot, relFile));
            const mirrored = resolver.sync(mirroredDir, specifier).path;
            if (mirrored) return { resolvedPath: mirrored, ownerRoot: resolveRoot };
          }
          return undefined;
        }

        return createModuleLoadVisitors((node, specifier) => {
          if (!specifier || isBuiltin(specifier) || /^(?:https?|data|file):/.test(specifier)) {
            return;
          }
          if (assetsOnly) {
            const isLocal = specifier.startsWith('.') || specifier.startsWith('@/');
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
          return targets.some((target) => matchesTargetOrFrom(relFile, target));
        });

        const resolver = matchingZones.length > 0 ? getResolver(resolveRoot) : undefined;

        function resolveModulePath(specifier) {
          if (!resolver) return undefined;
          const isPathLike =
            specifier.startsWith('.') ||
            specifier.startsWith('@/') ||
            specifier.startsWith('@shared/') ||
            specifier === '@logger' ||
            specifier.startsWith('@cherrystudio/');
          if (!isPathLike) return undefined;

          const direct = resolver.sync(path.dirname(filename), specifier).path;
          if (direct) return resolveRelativeToRoot(direct, basePath, resolveRoot);

          if (resolveRoot !== basePath) {
            const mirroredDir = path.dirname(path.join(resolveRoot, relFile));
            const mirrored = resolver.sync(mirroredDir, specifier).path;
            if (mirrored) return resolveRelativeToRoot(mirrored, basePath, resolveRoot);
          }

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
