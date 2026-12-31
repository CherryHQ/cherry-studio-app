import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseEnv } from 'node:util';

import { z } from 'zod';

import {
  type EmbeddedUpdateBase,
  inspectIntegrationApk,
  withEmbeddedUpdateBase,
} from './release/androidUpdates';
import { integrationChannel, integrationProfile, otaUpdatesConfig } from './release/otaConfig';
import { exportSchema, makeDraft } from './release/otaExport';
import { externalOtaFile, withIntegrationProject } from './release/otaProject';
import { sanitizeDiagnostic } from './release/shared';

const output = resolve('.context/ota');
const apk = join(output, 'internal.apk');
const dist = join(output, 'dist');
const read = (name: string) => readFileSync(join(output, name), 'utf8').trim();
const write = (name: string, data: unknown) =>
  writeFileSync(join(output, name), JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
const revision = () => execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();

function prepare(command: 'build' | 'export', url: string, certificate: string, message: string) {
  const building = command === 'build';
  if (building && existsSync(apk)) throw new Error('Archive .context/ota before a new build.');
  if (!building && !message) throw new Error('Pass an update message after export.');
  const commitSha = revision();
  withIntegrationProject(url, certificate, (cwd, settings) => {
    if (building) {
      execFileSync(
        'pnpm',
        [
          'build:local',
          '--platform',
          'android',
          '--profile',
          integrationProfile,
          '--non-interactive',
          '--output',
          apk,
        ],
        { cwd, env: settings, stdio: 'inherit' },
      );
      writeFileSync(join(output, 'commit'), commitSha);
      return;
    }
    const env: NodeJS.ProcessEnv = {
      ...settings,
      NODE_ENV: 'production',
      EAS_BUILD_PROFILE: integrationProfile,
      EAS_BUILD_PLATFORM: 'android',
    };
    const json = (...args: string[]) =>
      JSON.parse(execFileSync(process.execPath, args, { cwd, env, encoding: 'utf8' }));
    const runtime = () =>
      json(
        'node_modules/expo-updates/bin/cli.js',
        'runtimeversion:resolve',
        '--platform',
        'android',
      ).runtimeVersion;
    const runtimeVersion = runtime();
    const exported = exportSchema.parse({
      commitSha,
      channel: integrationChannel,
      platform: 'android',
      runtimeVersion,
      expoClient: json('node_modules/expo/bin/cli', 'config', '--type', 'public', '--json'),
    });
    execFileSync(
      process.execPath,
      [
        'node_modules/expo/bin/cli',
        'export',
        '--platform',
        'android',
        '--source-maps',
        '--output-dir',
        dist,
      ],
      { cwd, env, stdio: 'inherit' },
    );
    if (runtime() !== runtimeVersion) throw new Error('Fingerprint changed during export.');
    const draft = makeDraft(dist, exported, message);
    write('dist/draft.json', draft);
    write('export.json', { ...exported, message, exportDigest: draft.exportDigest });
  });
}

// Reuse the service's publishing client, including direct asset uploads and verification proofs.
// Load role credentials only here, after the isolated build/export process has exited.
async function admin(role: 'runtime' | 'release', url: string) {
  const env = parseEnv(
    readFileSync(externalOtaFile('OTA_INTEGRATION_DIR', '.env.' + role), 'utf8'),
  );
  if (env.OTA_BASE_URL !== new URL(url).origin) {
    throw new Error('The integration admin and manifest origins do not match.');
  }
  const script = (name: string) =>
    pathToFileURL(externalOtaFile('OTA_SERVER_DIR', 'scripts/' + name)).href;
  const { otaClient } = await import(script('ota-ops.ts'));
  const request = otaClient(env.OTA_BASE_URL, env);
  return {
    request,
    upload: async (embeddedBase: EmbeddedUpdateBase) => {
      const { uploadDraft } = await import(script('upload-draft.ts'));
      return uploadDraft(join(dist, 'draft.json'), env, embeddedBase);
    },
  };
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  const url = otaUpdatesConfig(process.env.OTA_PUBLIC_MANIFEST_URL).url;
  const certificate = externalOtaFile('OTA_INTEGRATION_DIR', 'mobile/cherry-ota-integration.crt');
  mkdirSync(output, { recursive: true });
  if (command === 'build' || command === 'export') {
    return prepare(command, url, certificate, args.join(' ').trim());
  }
  if (!['register', 'distribute', 'upload', 'status'].includes(command ?? '')) {
    throw new Error(
      'Usage: pnpm ota:local build|register|distribute|export <message>|upload|status',
    );
  }
  const native = await inspectIntegrationApk(apk, read('commit'), certificate, url);
  const { channel, platform, runtimeVersion } = native;
  const query = new URLSearchParams({ channel, platform, runtimeVersion });
  if (command === 'register' || command === 'distribute') {
    const status = command === 'register' ? 'staged' : 'distributed';
    const { request } = await admin('runtime', url);
    const { runtime } = await request('/admin/v1/runtimes', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...native, status }),
    });
    if (runtime.localBuildId !== native.localBuildId || runtime.status !== status) {
      throw new Error('Unexpected registration response.');
    }
    write('runtime.json', { ...native, status });
    console.log({ runtimeVersion, status, embeddedUpdateId: native.embeddedUpdateId });
    return;
  }
  const { request, upload } = await admin('release', url);
  const { slot } = await request('/admin/v1/updates?' + query + '&limit=1');
  const active = slot?.activeSlot;
  if (command === 'status') {
    console.log({ runtimeVersion, active: active ?? null });
    return;
  }
  const info = JSON.parse(read('export.json'));
  const exported = exportSchema.parse(info);
  if (exported.runtimeVersion !== runtimeVersion)
    throw new Error('APK/export fingerprint mismatch.');
  const { runtimes } = await request('/admin/v1/runtimes?' + query + '&status=distributed');
  if (
    !runtimes.some(
      (record: Record<string, string>) =>
        record.channel === channel &&
        record.platform === platform &&
        record.runtimeVersion === runtimeVersion &&
        record.localBuildId === native.localBuildId &&
        record.embeddedUpdateId === native.embeddedUpdateId &&
        record.status === 'distributed',
    )
  ) {
    throw new Error('Deliver and confirm this exact integration APK before publishing.');
  }
  // Regenerate paths and hashes from the export rather than trusting an edited upload file.
  const draft = makeDraft(dist, exported, info.message);
  if (draft.exportDigest !== info.exportDigest) {
    throw new Error('The export changed after preparation. Run export again.');
  }
  // Two native builds can share a runtime while shipping different embedded updates.
  write('dist/draft.json', {
    ...draft,
    idempotencyKey: draft.idempotencyKey + '-' + native.embeddedUpdateId,
  });
  const { draftId, updateId, groupId, status, launchAsset } = await withEmbeddedUpdateBase(
    apk,
    native,
    upload,
  );
  const { size, patches } = z
    .object({
      sha256Hex: z.literal(draft.launchAsset.key),
      size: z.int().positive(),
      patches: z.array(z.object({ baseUpdateId: z.uuid(), size: z.int().positive() })).default([]),
    })
    .parse(launchAsset);
  console.log({ bundleBytes: size, embeddedUpdateId: native.embeddedUpdateId, patches });
  if (status === 'activated') {
    console.log({ draftId, updateId, groupId, status });
    return;
  }
  if (status !== 'ready') throw new Error('The OTA draft is not ready for activation.');
  const activation = 'activation-' + z.uuid().parse(draftId) + '.json';
  if (!existsSync(join(output, activation))) {
    write(activation, {
      idempotencyKey: 'activate-' + draftId,
      draftIds: [draftId],
      expectedCurrentGroupIds: {
        [channel + ':' + platform + ':' + runtimeVersion]:
          active?.kind === 'update' ? active.groupId : (active?.rollbackId ?? null),
      },
      sentryVerified: false,
    });
  }
  console.log({ draftId, updateId, groupId, status, activation });
}

main().catch((error) => {
  console.error(
    error instanceof Error ? sanitizeDiagnostic(error.message) : 'OTA operation failed.',
  );
  process.exitCode = 1;
});
