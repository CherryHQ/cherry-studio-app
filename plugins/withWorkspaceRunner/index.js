const fs = require('node:fs/promises');
const path = require('node:path');
const {
  IOSConfig,
  withInfoPlist,
  withXcodeProject,
  withDangerousMod,
} = require('expo/config-plugins');
const { bundleName, stageWorkspaceBase } = require('./base');

module.exports = function withWorkspaceRunner(config) {
  const channel = process.env.CHERRY_RUNTIME_CHANNEL;
  if (!channel) return config;
  const pins = JSON.parse(channel);
  function stage(projectRoot, directory) {
    const assets = process.env.CHERRY_RUNTIME_ASSETS;
    const bundle = stageWorkspaceBase(pins, assets && path.resolve(projectRoot, assets), directory);
    return JSON.stringify({ ...pins, bundle });
  }
  config = withInfoPlist(config, (mod) => {
    if (mod.modRequest.introspect) return mod;
    const { projectRoot, platformProjectRoot, projectName } = mod.modRequest;
    mod.modResults.CherryWorkspaceRunner = stage(
      projectRoot,
      path.join(platformProjectRoot, projectName),
    );
    return mod;
  });
  config = withXcodeProject(config, (mod) => {
    const groupName = mod.modRequest.projectName;
    const filepath = path.join(groupName, bundleName);
    if (!mod.modResults.hasFile(filepath)) {
      IOSConfig.XcodeUtils.addResourceFileToGroup({
        filepath,
        groupName,
        project: mod.modResults,
        isBuildFile: true,
        targetUuid: mod.modResults.getFirstTarget().uuid,
      });
    }
    return mod;
  });
  return withDangerousMod(config, [
    'android',
    async (mod) => {
      const { projectRoot, platformProjectRoot } = mod.modRequest;
      const assets = path.join(platformProjectRoot, 'app/src/main/assets');
      const metadata = stage(projectRoot, assets);
      await fs.writeFile(path.join(assets, 'workspace-runner.json'), metadata);
      return mod;
    },
  ]);
};
