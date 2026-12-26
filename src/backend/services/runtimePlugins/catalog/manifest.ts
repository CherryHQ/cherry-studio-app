import { z } from 'zod';

const Identifier = z.string().regex(/^[a-z0-9][a-z0-9._-]*$/);
const ReleaseSegment = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._+-]*$/);

export const RuntimePluginPinSchema = z.strictObject({
  id: Identifier,
  version: ReleaseSegment,
});

/** Release asset names are single segments. No mirror can supply a URL or local path. */
export const RuntimeAssetSchema = z.strictObject({
  tag: ReleaseSegment,
  name: ReleaseSegment,
  bytes: z.int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});

const Release = RuntimePluginPinSchema.extend({
  publisher: z.string().min(1),
  license: z.string().min(1),
  conflicts: z.array(Identifier).default([]),
  extraDiskBytes: z.int().nonnegative().nullable(),
  // Commands run as argument vectors inside the guest after installation.
  checks: z.array(z.array(z.string().min(1)).min(1)).min(1),
});

export const RuntimeLinuxSchema = Release.extend({
  kind: z.literal('linux'),
  id: z.literal('linux'),
  protocol: z.int().positive(),
  architecture: Identifier,
  libc: Identifier,
  kernelAbi: z.int().positive(),
  host: RuntimeAssetSchema,
  kernel: RuntimeAssetSchema,
  rootfs: RuntimeAssetSchema,
});

export const RuntimeToolSchema = Release.extend({
  kind: z.literal('tool'),
  id: Identifier.refine((id) => id !== 'linux'),
  requires: z.array(RuntimePluginPinSchema).min(1),
  packages: z.array(RuntimeAssetSchema).min(1),
});

/** Only for release manifests authenticated by the distribution owner. Project packages are separate. */
export const RuntimeCatalogSchema = z.strictObject({
  format: z.literal(1),
  releases: z.array(z.discriminatedUnion('kind', [RuntimeLinuxSchema, RuntimeToolSchema])).min(1),
});

export type RuntimeAsset = z.infer<typeof RuntimeAssetSchema>;
export type RuntimePluginPin = z.infer<typeof RuntimePluginPinSchema>;
export type RuntimeCatalog = z.infer<typeof RuntimeCatalogSchema>;
export type RuntimeRelease = RuntimeCatalog['releases'][number];
