import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

import { writeGitHubOutputs } from './releaseLocalBuild';
import { prepareRuntimeBuild } from './runtimePlugins/prepare';

async function main() {
  const { CHERRY_RUNTIME_INPUT_SHA256, GITHUB_OUTPUT, RUNNER_TEMP, XDG_CACHE_HOME } = process.env;
  if (!GITHUB_OUTPUT || !RUNNER_TEMP)
    throw new Error('Missing runner outputs or temporary directory');
  const cache = resolve(
    XDG_CACHE_HOME || join(homedir(), '.cache'),
    'cherry-studio-app/runtime-inputs',
  );
  const { assets, catalog, channel } = await prepareRuntimeBuild(
    cache,
    CHERRY_RUNTIME_INPUT_SHA256 || undefined,
    resolve(RUNNER_TEMP),
  );
  writeGitHubOutputs(GITHUB_OUTPUT, {
    assets,
    channel: JSON.stringify(channel),
    tag: catalog.tag,
    attachments: join(assets, catalog.tag),
  });
  console.log('Workspace release', catalog.tag);
  console.log('Current host SHA-256', channel.hosts[0]);
  console.log('Catalog SHA-256', catalog.sha256);
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
