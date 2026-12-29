import { sha256HexOfText } from '@/shared/utils/sha256';

import type { RuntimeAsset, RuntimeCatalog, RuntimePluginPin, RuntimeRelease } from './manifest';

export {
  RuntimeAssetSchema,
  RuntimeCatalogSchema,
  RuntimeLinuxSchema,
  RuntimeToolSchema,
  RuntimePluginPinSchema,
} from './manifest';
export type { RuntimeAsset, RuntimeCatalog, RuntimePluginPin, RuntimeRelease } from './manifest';

// Pre-recipe disks use the full catalog digest in both the directory key and the
// journal. Keep their identities only for the exact recipe shipped in those builds.
const originalDiskCatalogs = new Set([
  '3125732f1bd62d69b0d8992110ef24a0544287d442bbcdff3d370060c2a7af88',
  'e0dba95da770f87da05f57f99db7e2495a71cb2b6afd7449c61cbf7ad069f909',
  '650b19ef8ca4ac6858ff4b0ebf4f4fbcc4269c70c62ab5ccfd88ff189fcfed3d',
  '579b69c73bf2474602ace8bdfc73ed2c8c58106778db2903c5fcf40b72e5bee9',
  'fd670be4d851903c72ae8fe16188d261ca138c5f483d20948bd305884ca1de76',
  '0623e7cfa929a01dffa6137839f74b3d5359d5a9b380ed03e8a3bcb91e15300c',
]);

export function matchesOriginalDisk(digest: string, recipe: string) {
  return (
    originalDiskCatalogs.has(digest) &&
    recipe === 'f5037cc91f99641c65149dac8ac1ea13de3b334cd74202e0c9d4bcb612b923be'
  );
}

// Only derive a disk pin from a verified catalog. Host code and the generated release
// labels change independently of the kernel, root filesystem and tool archives.
export function diskRecipe(current: RuntimeCatalog) {
  const releases = current.releases.map((item) => {
    if (item.kind !== 'linux') return item;
    return {
      ...item,
      host: undefined,
      kernel: { ...item.kernel, tag: undefined },
      rootfs: { ...item.rootfs, tag: undefined },
    };
  });
  return sha256HexOfText(JSON.stringify({ ...current, releases }));
}

/** Guest capabilities reported by the engine. The phone CPU alone cannot establish compatibility. */
export type RuntimeTarget = {
  protocol: number;
  architecture: string;
  kernelAbi: number;
};

export class RuntimePlanError extends Error {
  constructor(
    readonly code:
      | 'empty'
      | 'missing'
      | 'duplicate'
      | 'cycle'
      | 'conflict'
      | 'incompatible'
      | 'invalid-asset',
    readonly pluginId?: string,
  ) {
    super(code);
    this.name = 'RuntimePlanError';
  }
}

function key(pin: RuntimePluginPin) {
  return `${pin.id}@${pin.version}`;
}

function releaseAssets(release: RuntimeRelease) {
  return release.kind === 'linux'
    ? [release.host, release.kernel, release.rootfs]
    : release.packages;
}

/** Resolve exact builds in install order. Each tool chain must terminate at one pinned Linux build. */
export function planRuntimePlugins(
  catalog: RuntimeCatalog,
  requested: readonly RuntimePluginPin[],
  target: RuntimeTarget,
) {
  if (!requested.length) throw new RuntimePlanError('empty');
  const available = new Map<string, RuntimeRelease>();
  for (const release of catalog.releases) {
    if (available.has(key(release))) throw new RuntimePlanError('duplicate', release.id);
    available.set(key(release), release);
  }

  const selected = new Map<string, RuntimeRelease>();
  const visiting = new Set<string>();
  function visit(pin: RuntimePluginPin) {
    const release = available.get(key(pin));
    if (!release) throw new RuntimePlanError('missing', pin.id);
    const existing = selected.get(pin.id);
    if (existing && existing !== release) throw new RuntimePlanError('conflict', pin.id);
    if (visiting.has(pin.id)) throw new RuntimePlanError('cycle', pin.id);
    if (existing) return;
    visiting.add(pin.id);
    if (release.kind === 'tool') {
      for (const dependency of release.requires) visit(dependency);
    } else if (
      target.protocol !== release.protocol ||
      target.architecture !== release.architecture ||
      target.kernelAbi !== release.kernelAbi
    ) {
      throw new RuntimePlanError('incompatible', release.id);
    }
    visiting.delete(pin.id);
    selected.set(pin.id, release);
  }
  for (const pin of requested) visit(pin);

  const assets = new Map<string, RuntimeAsset>();
  const published = new Map<string, string>();
  let bytes = 0;
  let extraDiskBytes: number | null = 0;
  for (const release of selected.values()) {
    if (release.conflicts.some((id) => selected.has(id)))
      throw new RuntimePlanError('conflict', release.id);
    const names = new Set<string>();
    for (const asset of releaseAssets(release)) {
      const path = `${asset.tag}/${asset.name}`;
      const digest = published.get(path);
      const previous = assets.get(asset.sha256);
      if (
        names.has(asset.name) ||
        (digest && digest !== asset.sha256) ||
        (previous && previous.bytes !== asset.bytes)
      ) {
        throw new RuntimePlanError('invalid-asset', release.id);
      }
      names.add(asset.name);
      published.set(path, asset.sha256);
      if (previous) continue;
      assets.set(asset.sha256, asset);
      bytes += asset.bytes;
    }
    extraDiskBytes =
      extraDiskBytes === null || release.extraDiskBytes === null
        ? null
        : extraDiskBytes + release.extraDiskBytes;
    if (!Number.isSafeInteger(bytes + (extraDiskBytes ?? 0)))
      throw new RuntimePlanError('invalid-asset', release.id);
  }
  return { releases: [...selected.values()], assets: [...assets.values()], bytes, extraDiskBytes };
}

export type RuntimePluginPlan = ReturnType<typeof planRuntimePlugins>;
