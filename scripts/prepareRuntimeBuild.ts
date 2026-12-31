import { join } from 'node:path';

import { writeGitHubOutputs } from './releaseLocalBuild';
import { prepareRunnerRuntime } from './runtimePlugins/prepare';

async function main() {
  const { GITHUB_OUTPUT } = process.env;
  if (!GITHUB_OUTPUT) throw new Error('Missing runner outputs');
  const { assets, catalog, channel } = await prepareRunnerRuntime();
  writeGitHubOutputs(GITHUB_OUTPUT, {
    assets,
    channel: JSON.stringify(channel),
    tag: catalog.tag,
    attachments: join(assets, catalog.tag),
  });
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
