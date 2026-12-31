import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, extname, resolve, sep } from 'node:path';

import { z } from 'zod';

import { integrationChannel } from './otaConfig';
import { SHA_RE } from './shared';

// Only public app metadata consumed by the running client belongs in extra.expoClient.
const publicClientSchema = z.object({
  name: z.string(),
  slug: z.string(),
  version: z.string().min(1),
  scheme: z.literal('cherrystudio-ota'),
  sdkVersion: z.string(),
  android: z.object({ package: z.literal('com.cherryai.cherrystudio_app.ota') }),
  ios: z.object({ bundleIdentifier: z.string() }),
  extra: z.object({
    isApkUpdatesEnabled: z.literal(false),
    sentryEnvironment: z.literal('production'),
    reporting: z.object({
      environment: z.literal('production'),
      services: z.record(z.string(), z.literal(false)),
    }),
    eas: z.object({ projectId: z.string() }),
    router: z.record(z.string(), z.unknown()).optional(),
  }),
});

export const exportSchema = z.object({
  channel: z.literal(integrationChannel),
  platform: z.literal('android'),
  runtimeVersion: z.string().regex(/^[a-f0-9]{40}$/),
  commitSha: z.string().regex(SHA_RE),
  expoClient: publicClientSchema,
});

export type OtaExport = z.infer<typeof exportSchema>;

const metadataSchema = z.object({
  version: z.literal(0),
  bundler: z.literal('metro'),
  fileMetadata: z.record(
    z.string(),
    z.object({
      bundle: z.string().min(1),
      assets: z.array(z.object({ path: z.string(), ext: z.string().regex(/^\.?[a-z0-9]+$/i) })),
    }),
  ),
});

const mediaTypes: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  avif: 'image/avif',
  json: 'application/json',
  ttf: 'font/ttf',
  otf: 'font/otf',
  woff: 'font/woff',
  woff2: 'font/woff2',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  mp4: 'video/mp4',
  html: 'text/html',
  xml: 'application/xml',
};

export function makeDraft(dir: string, exported: OtaExport, message: string) {
  const root = realpathSync(dir);
  const file = (path: string) => {
    const resolved = realpathSync(resolve(root, path));
    const stat = statSync(resolved);
    if (
      resolved !== resolve(root, path) ||
      !resolved.startsWith(root + sep) ||
      !stat.isFile() ||
      !stat.size
    ) {
      throw new Error(`Invalid Expo export file: ${path}`);
    }
    return resolved;
  };
  const metadata = metadataSchema.parse(JSON.parse(readFileSync(file('metadata.json'), 'utf8')));
  const platform = metadata.fileMetadata[exported.platform];
  if (!platform || !/^_expo\/static\/js\/android\/[\w.-]+\.hbc$/.test(platform.bundle))
    throw new Error('Missing Expo launch bundle.');
  // The Sentry uploader can skip a bundle with a missing map. Fail before creating a draft.
  file(platform.bundle + '.map');

  const digest = createHash('sha256');
  const add = (path: string, extension: string, launch = false) => {
    const ext = extension.replace(/^\./, '').toLowerCase();
    if (ext === 'map' || /\.map$/i.test(path)) throw new Error('Source maps are private.');
    const bytes = readFileSync(file(path));
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    // Metro embeds fileHashes in asset references. Launch bundles have no Metro asset key.
    const key = launch ? sha256 : basename(path);
    if (!launch && (path !== 'assets/' + key || !/^[a-f0-9]{32}$/.test(key))) {
      throw new Error('Unexpected Metro asset key.');
    }
    const contentType = launch
      ? 'application/javascript'
      : (mediaTypes[ext] ?? 'application/octet-stream');
    digest.update(sha256);
    return { path, key, fileExtension: '.' + ext, contentType };
  };
  const launchAsset = add(platform.bundle, extname(platform.bundle), true);
  const assets = platform.assets.map((asset) => add(asset.path, asset.ext));
  const { channel, platform: os, runtimeVersion, commitSha, expoClient } = exported;
  const body = {
    channel,
    platform: os,
    runtimeVersion,
    commitSha,
    message: z.string().trim().min(1).parse(message),
    otaLabel: expoClient.version + '+ota.' + launchAsset.key.slice(0, 12),
    expoClient,
    launchAsset,
    assets,
  };
  const exportDigest = digest.update(JSON.stringify(body)).digest('hex');
  return { ...body, exportDigest, idempotencyKey: 'draft-' + exportDigest };
}
