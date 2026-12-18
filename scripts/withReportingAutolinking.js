const { withPodfile, withSettingsGradle } = require('expo/config-plugins');
const services = require('../src/frontend/appShell/observability/reportingServices.json');

const phoneControl = '@cherrystudio/phone-control';

// Exclude native modules by distribution before app startup.
// Only rewrite the managed template call (or our own previous output); reject custom calls.
module.exports = (config, { androidPhoneControlEnabled } = {}) => {
  const reporting = config.extra?.reporting;
  const isProduction =
    reporting?.environment === 'production' && process.env.EXPO_PUBLIC_STORYBOOK_ENABLED !== 'true';
  const excluded = Object.entries(services)
    .filter(
      ([name, service]) =>
        service.nativePackage &&
        !(isProduction && service.enabled && reporting?.services?.[name] === true),
    )
    .map(([, service]) => service.nativePackage);

  const iosExcluded = [...excluded, phoneControl];
  const androidExcluded = androidPhoneControlEnabled === true ? excluded : iosExcluded;

  config = withPodfile(config, (mod) => {
    const call =
      /^([\t ]*)use_expo_modules!(?:\(exclude: \[[^\n]*\]\) # cherry-reporting)?[\t ]*$/m;
    if (!call.test(mod.modResults.contents)) {
      throw new Error('Reporting autolinking requires the managed use_expo_modules! Podfile call.');
    }
    mod.modResults.contents = mod.modResults.contents.replace(
      call,
      (_, indent) =>
        `${indent}use_expo_modules!(exclude: ${JSON.stringify(iosExcluded)}) # cherry-reporting`,
    );
    return mod;
  });

  return withSettingsGradle(config, (mod) => {
    const call =
      /^(?:[\t ]*expoAutolinking\.exclude = [^\n]* \/\/ cherry-reporting\n)?([\t ]*)expoAutolinking\.useExpoModules\(\)[\t ]*$/m;
    if (mod.modResults.language !== 'groovy' || !call.test(mod.modResults.contents)) {
      throw new Error(
        'Reporting autolinking requires the managed expoAutolinking.useExpoModules() Gradle call.',
      );
    }
    mod.modResults.contents = mod.modResults.contents.replace(call, (_, indent) => {
      const exclusion = androidExcluded.length
        ? `${indent}expoAutolinking.exclude = (expoAutolinking.exclude ?: []) + ${JSON.stringify(androidExcluded)} // cherry-reporting\n`
        : '';
      return `${exclusion}${indent}expoAutolinking.useExpoModules()`;
    });
    return mod;
  });
};
