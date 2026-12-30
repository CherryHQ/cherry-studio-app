import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, sep } from 'node:path';

import { integrationProfile, otaUpdatesConfig } from './otaConfig';

// The integration kit contains role credentials. Keep it and the trusted publishing
// scripts outside the project copied into local builds, including through symlinks.
export function externalOtaFile(variable: 'OTA_INTEGRATION_DIR' | 'OTA_SERVER_DIR', name: string) {
  const dir = process.env[variable];
  if (!dir || !isAbsolute(dir)) throw new Error(`Set ${variable} to an absolute directory.`);
  const path = realpathSync(join(dir, name));
  if (path.startsWith(realpathSync('.') + sep)) {
    throw new Error(`${variable} must point outside the app checkout.`);
  }
  return path;
}

export function withIntegrationProject(
  manifestUrl: string,
  certificate: string,
  run: (project: string, env: NodeJS.ProcessEnv) => void,
) {
  const updates = otaUpdatesConfig(manifestUrl);
  const project = realpathSync(mkdtempSync(join(tmpdir(), 'cherry-ota-')));
  try {
    // eas.json participates in the fingerprint. Build and export the same standalone snapshot,
    // with local versioning so EAS cannot allocate a remote version for the temporary app ID.
    execFileSync('rsync', [
      '-a',
      '--exclude-from=.easignore',
      '--exclude=.git',
      '--exclude=.env*',
      './',
      project + '/',
    ]);
    const cert = join(project, updates.codeSigningCertificate);
    mkdirSync(dirname(cert), { recursive: true });
    copyFileSync(certificate, cert);
    const pkgPath = join(project, 'package.json');
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
    // This copy has no Git checkout to install hooks into.
    delete pkg.scripts.prepare;
    writeFileSync(pkgPath, JSON.stringify(pkg, null, 2));
    const file = join(project, 'eas.json');
    const eas = JSON.parse(readFileSync(file, 'utf8'));
    const settings = {
      PROFILE: integrationProfile,
      OTA_PUBLIC_MANIFEST_URL: manifestUrl,
      REPORTING_ENABLED: 'false',
      APK_UPDATES_ENABLED: 'false',
      SENTRY_DISABLE_AUTO_UPLOAD: '1',
      EAS_UPDATE_UPLOAD_EMBEDDED_BUNDLE: '0',
    };
    eas.cli.appVersionSource = 'local';
    const { node, pnpm, android } = eas.build.production;
    eas.build[integrationProfile] = {
      environment: 'test',
      distribution: 'internal',
      node,
      pnpm,
      env: settings,
      android: { buildType: 'apk', withoutCredentials: true, gradleCommand: android.gradleCommand },
    };
    writeFileSync(file, JSON.stringify(eas, null, 2));
    const env: NodeJS.ProcessEnv = { ...process.env, ANYDOC_SKIP_IOS_CORE: '1' };
    for (const key of Object.keys(env)) {
      if (/^(OTA_|CF_ACCESS_|CLOUDFLARE_|SENTRY_|CHERRY_CLOUD_|MAIN_VITE_CHERRY_CLOUD_)/.test(key))
        delete env[key];
    }
    execFileSync('pnpm', ['install', '--frozen-lockfile', '--prefer-offline'], {
      cwd: project,
      env,
      stdio: 'inherit',
    });
    run(project, { ...env, ...settings, EAS_NO_VCS: '1', EAS_PROJECT_ROOT: project });
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
}
