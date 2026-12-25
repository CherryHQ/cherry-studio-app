import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { z } from 'zod';

import {
  planRuntimePlugins,
  RuntimeAssetSchema,
  RuntimeCatalogSchema,
  RuntimeLinuxSchema,
  RuntimeToolSchema,
  type RuntimeAsset,
  type RuntimeTarget,
} from '../../src/backend/services/runtimePlugins/catalog';

const filename = RuntimeAssetSchema.shape.name.refine(
  (name) => !['catalog.json', 'recipe.json', 'workspace-runner.json'].includes(name.toLowerCase()),
);
const packageName = filename.regex(/\.apk$/);
const pinnedPackage = RuntimeAssetSchema.extend({
  tag: z.enum(['alpine-v3.24-main', 'alpine-v3.24-community']),
  name: packageName,
});
const Recipe = z.strictObject({
  tag: RuntimeAssetSchema.shape.tag,
  releases: z
    .array(
      z.discriminatedUnion('kind', [
        RuntimeLinuxSchema.extend({ host: filename, kernel: filename, rootfs: filename }),
        RuntimeToolSchema.extend({
          packages: z.array(z.union([packageName, pinnedPackage])).min(1),
        }),
      ]),
    )
    .min(1),
});

type RuntimeChannel = RuntimeTarget & {
  hosts: string[];
  catalogs: RuntimeAsset[];
};

/** Stage release attachments and a separate build-time trust root from reviewed local inputs. */
export function stageRuntime(
  input: string,
  output: string,
  generated?: { inputsDigest: string; previous?: RuntimeChannel },
) {
  const { tag: prefix, releases } = Recipe.parse(
    JSON.parse(readFileSync(join(input, 'recipe.json'), 'utf8')),
  );
  let tag = prefix;
  if (generated) {
    // The pinned inputs fix the recipe, kernel and packages. The checkout supplies the host.
    for (const item of releases) {
      if (item.kind === 'linux' && (item.host !== 'host.js' || item.kernel !== 'kernel.wasm'))
        throw new Error('Automatic builds require the generated Linux host and kernel');
    }
    const digest = createHash('sha256')
      .update(generated.inputsDigest)
      .update(readFileSync(join(input, 'host.js')))
      .digest('hex');
    tag = `${prefix}-${digest}`;
  }
  const directory = join(output, tag);
  const files = new Map<string, RuntimeAsset>();

  function pin(name: string, data: Buffer) {
    const asset = RuntimeAssetSchema.parse({
      tag,
      name,
      bytes: data.length,
      sha256: createHash('sha256').update(data).digest('hex'),
    });
    writeFileSync(join(directory, name), data, { flag: 'wx' });
    return asset;
  }

  function reference(name: string) {
    const existing = files.get(name);
    if (existing) return existing;
    const path = join(input, name);
    if (!lstatSync(path).isFile()) throw new Error('Expected a regular file');
    const asset = pin(name, readFileSync(path));
    files.set(name, asset);
    return asset;
  }

  // Own only this new release directory. Never replace an existing catalog or trust root.
  mkdirSync(output, { recursive: true });
  mkdirSync(directory);
  try {
    const catalog = RuntimeCatalogSchema.parse({
      format: 1,
      releases: releases.map((item) =>
        item.kind === 'linux'
          ? {
              ...item,
              host: reference(item.host),
              kernel: reference(item.kernel),
              rootfs: reference(item.rootfs),
            }
          : {
              ...item,
              packages: item.packages.map((pkg) =>
                typeof pkg === 'string' ? reference(pkg) : pkg,
              ),
            },
      ),
    });
    const bases = catalog.releases.filter((release) => release.kind === 'linux');
    const base = bases[0];
    if (!base) throw new Error('Linux base is required');
    const { protocol, architecture, kernelAbi } = base;
    const target = { protocol, architecture, kernelAbi };
    for (const { id, version } of catalog.releases)
      planRuntimePlugins(catalog, [{ id, version }], target);
    const manifest = pin('catalog.json', Buffer.from(JSON.stringify(catalog)));
    const previous = generated?.previous;
    if (
      previous &&
      (previous.protocol !== protocol ||
        previous.architecture !== architecture ||
        previous.kernelAbi !== kernelAbi)
    )
      throw new Error('Retained runtime channel is incompatible');
    const channel = {
      ...target,
      hosts: [...new Set([...bases.map((item) => item.host.sha256), ...(previous?.hosts ?? [])])],
      catalogs: [manifest, ...(previous?.catalogs ?? [])],
    };
    writeFileSync(join(output, 'workspace-runner.json'), JSON.stringify(channel), { flag: 'wx' });
    return channel;
  } catch (error) {
    rmSync(directory, { recursive: true, force: true });
    throw error;
  }
}
