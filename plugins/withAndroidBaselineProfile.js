const fs = require('node:fs/promises');
const path = require('node:path');
const { withDangerousMod } = require('expo/config-plugins');

module.exports = function withAndroidBaselineProfile(config) {
  return withDangerousMod(config, [
    'android',
    async (mod) => {
      const directory = path.join(mod.modRequest.platformProjectRoot, 'app/src/main');
      await fs.mkdir(directory, { recursive: true });
      await fs.copyFile(
        path.join(mod.modRequest.projectRoot, 'plugins/android/baseline-prof.txt'),
        path.join(directory, 'baseline-prof.txt'),
      );
      return mod;
    },
  ]);
};
