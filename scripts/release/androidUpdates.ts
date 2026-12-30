import { execFileSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { z } from 'zod';

import {
  defaultRunStoreCommand,
  dumpApkManifestXmlTree,
  extractAndroidUpdatesChannelFromManifest,
  inspectBranchArtifact,
} from '../distributeBranchTest';
import { integrationChannel, otaUpdatesConfig } from './otaConfig';
import { fileEvidence, SHA_RE } from './shared';

// aapt2 may wrap a PEM certificate across several lines and repeat the raw value.
export function androidUpdatesMetadata(text: string) {
  const fields = new Map<string, string>();
  for (const node of text.split(/^\s*E:\s+/m)) {
    if (!node.startsWith('meta-data')) continue;
    const name = /:name(?:\([^)]*\))?="expo\.modules\.updates\.([^"]+)"/.exec(node)?.[1];
    const raw = /:value(?:\([^)]*\))?=([\s\S]*?)(?=\n\s*A:|$)/.exec(node)?.[1]?.trim();
    const value = raw?.split(' (Raw: "')[0]?.replace(/\n[ \t]+/g, '\n');
    if (name && value) {
      fields.set(name, value.replace(/^"|"$/g, '').replaceAll('\\"', '"').replaceAll('\\n', '\n'));
    }
  }
  return fields;
}

export async function inspectIntegrationApk(
  apk: string,
  commitSha: string,
  certificatePath: string,
  manifestUrl: string,
) {
  const config = otaUpdatesConfig(manifestUrl);
  const artifact = await inspectBranchArtifact({
    kind: 'android-apk',
    artifactPath: apk,
    expectedPackage: 'com.cherryai.cherrystudio_app.ota',
  });
  const manifest = await dumpApkManifestXmlTree(defaultRunStoreCommand, apk, process.env);
  if (extractAndroidUpdatesChannelFromManifest(manifest) !== integrationChannel) {
    throw new Error('Unexpected integration APK update channel.');
  }
  const fields = androidUpdatesMetadata(manifest);
  if (fields.get('ENABLE_BSDIFF_PATCH_SUPPORT') !== String(config.enableBsdiffPatchSupport)) {
    throw new Error('Rebuild the integration APK with Expo bundle diffing enabled.');
  }
  const signing = JSON.parse(fields.get('CODE_SIGNING_METADATA') ?? '{}');
  const cert = new X509Certificate(fields.get('CODE_SIGNING_CERTIFICATE') ?? '');
  if (
    fields.get('ENABLED') !== 'true' ||
    fields.get('EXPO_UPDATE_URL') !== config.url ||
    fields.get('EXPO_UPDATES_CHECK_ON_LAUNCH') !== 'ALWAYS' ||
    !['0', '0x0'].includes(fields.get('EXPO_UPDATES_LAUNCH_WAIT_MS') ?? '') ||
    signing.keyid !== config.codeSigningMetadata.keyid ||
    signing.alg !== config.codeSigningMetadata.alg ||
    !cert.raw.equals(new X509Certificate(readFileSync(certificatePath)).raw)
  ) {
    throw new Error('The APK does not carry the expected signed OTA configuration.');
  }
  const asset = (name: string) =>
    execFileSync('unzip', ['-p', apk, 'assets/' + name], { encoding: 'utf8' }).trim();
  return {
    channel: integrationChannel,
    platform: 'android',
    runtimeVersion: z
      .string()
      .regex(/^[a-f0-9]{40}$/)
      .parse(asset('fingerprint')),
    releaseTag: 'v' + artifact.appVersion + '-ota-integration',
    appVersion: z.string().min(1).parse(artifact.appVersion),
    nativeBuildVersion: artifact.nativeBuildVersion,
    commitSha: z.string().regex(SHA_RE).parse(commitSha),
    localBuildId: artifact.sha256,
    embeddedUpdateId: z.uuid().parse(JSON.parse(asset('app.manifest')).id),
    updatesUrl: config.url,
    codeSigningKeyId: config.codeSigningMetadata.keyid,
    codeSigningCertSha256: cert.fingerprint256.replaceAll(':', '').toLowerCase(),
  };
}

export interface EmbeddedUpdateBase {
  updateId: string;
  path: string;
  sha256Hex: string;
  size: number;
}

// Expo applies the first patch to the bytes inside the installed APK. A new Metro export
// of the same commit is not guaranteed to reproduce that bundle byte for byte.
export async function withEmbeddedUpdateBase<T>(
  apk: string,
  native: Pick<
    Awaited<ReturnType<typeof inspectIntegrationApk>>,
    'localBuildId' | 'embeddedUpdateId'
  >,
  publish: (base: EmbeddedUpdateBase) => Promise<T>,
): Promise<T> {
  const entry = 'assets/index.android.bundle';
  const entries = execFileSync('unzip', ['-Z1', apk, entry], { encoding: 'utf8' });
  if (entries.trim() !== entry) throw new Error('Expected exactly one embedded Android bundle.');

  const dir = mkdtempSync(join(tmpdir(), 'cherry-ota-base-'));
  try {
    const path = join(dir, 'index.android.bundle');
    const file = openSync(path, 'wx', 0o600);
    try {
      execFileSync('unzip', ['-p', apk, entry], { stdio: ['ignore', file, 'pipe'] });
    } finally {
      closeSync(file);
    }
    const { size, sha256 } = await fileEvidence(path);
    if (!size) throw new Error('Empty embedded Android bundle.');
    if ((await fileEvidence(apk)).sha256 !== native.localBuildId) {
      throw new Error('The integration APK changed after inspection.');
    }
    return await publish({ updateId: native.embeddedUpdateId, path, sha256Hex: sha256, size });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
