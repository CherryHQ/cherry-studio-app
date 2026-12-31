import 'tsx/cjs';
import type { ConfigContext, ExpoConfig } from 'expo/config';

import { integrationProfile, otaUpdatesConfig } from './scripts/release/otaConfig';
import reportingServices from './src/frontend/appShell/observability/reportingServices.json';
import { isCloudDistributionChannel } from './src/shared/contracts/cloudDistributionChannel';
import { APP_LANGUAGES } from './src/shared/utils/languages';

export default ({ config }: ConfigContext): ExpoConfig => {
  const integration = process.env.PROFILE === integrationProfile;
  if (
    integration &&
    ((process.env.EAS_BUILD_PROFILE && process.env.EAS_BUILD_PROFILE !== integrationProfile) ||
      process.env.EAS_BUILD_PLATFORM === 'ios' ||
      process.env.EXPO_PUBLIC_STORYBOOK_ENABLED === 'true')
  ) {
    throw new Error('OTA integration requires the isolated Android profile.');
  }
  const profile = integration ? 'production' : (process.env.PROFILE ?? 'production');
  if (!['development', 'preview', 'production'].includes(profile)) {
    throw new Error(`Unknown PROFILE: ${profile}. Expected development, preview, or production.`);
  }
  const cloudDistributionChannel =
    profile === 'production' ? undefined : process.env.CLOUD_DISTRIBUTION_CHANNEL || undefined;
  if (cloudDistributionChannel && !isCloudDistributionChannel(cloudDistributionChannel)) {
    throw new Error(
      'CLOUD_DISTRIBUTION_CHANNEL must be empty or a production distribution channel.',
    );
  }
  const apkUpdatesSetting = process.env.APK_UPDATES_ENABLED ?? 'false';
  if (!['true', 'false'].includes(apkUpdatesSetting)) {
    throw new Error(`Invalid APK_UPDATES_ENABLED: ${apkUpdatesSetting}. Expected true or false.`);
  }
  const domesticStoresSetting = process.env.DOMESTIC_STORES_ENABLED ?? 'false';
  if (!['true', 'false'].includes(domesticStoresSetting)) {
    throw new Error(
      `Invalid DOMESTIC_STORES_ENABLED: ${domesticStoresSetting}. Expected true or false.`,
    );
  }
  const reportingSetting = process.env.REPORTING_ENABLED ?? 'true';
  if (!['true', 'false'].includes(reportingSetting)) {
    throw new Error(`Invalid REPORTING_ENABLED: ${reportingSetting}. Expected true or false.`);
  }

  const suffix = integration
    ? '.ota'
    : profile === 'development'
      ? '.dev'
      : profile === 'preview'
        ? '.preview'
        : '';
  const bundleIdentifier = `${config.ios!.bundleIdentifier}${suffix}`;
  const groupIdentifier = `group.${bundleIdentifier}`;
  const widgetBundleIdentifier = `${bundleIdentifier}.ExpoWidgetsTarget`;
  const extra = { ...config.extra };
  delete extra.cloudDistributionChannel;
  const eas = extra.eas;
  const reporting = {
    environment: profile,
    services: Object.fromEntries(
      Object.entries(reportingServices).map(([name, service]) => [
        name,
        profile === 'production' &&
          !integration &&
          reportingSetting === 'true' &&
          process.env.EXPO_PUBLIC_STORYBOOK_ENABLED !== 'true' &&
          service.enabled,
      ]),
    ),
  };

  return {
    ...config,
    name: integration
      ? `${config.name} OTA`
      : profile === 'development'
        ? `${config.name} Dev`
        : profile === 'preview'
          ? `${config.name} Preview`
          : config.name!,
    slug: config.slug!,
    scheme: `cherrystudio${suffix.replace('.', '-')}`,
    updates: integration
      ? otaUpdatesConfig(process.env.OTA_PUBLIC_MANIFEST_URL)
      : {
          ...config.updates,
          enabled:
            profile !== 'development' && process.env.EXPO_PUBLIC_STORYBOOK_ENABLED !== 'true',
        },
    ios: {
      ...config.ios,
      buildNumber: process.env.EAS_BUILD_IOS_BUILD_NUMBER ?? config.ios?.buildNumber,
      bundleIdentifier,
      infoPlist: {
        ...config.ios?.infoPlist,
        BGTaskSchedulerPermittedIdentifiers: [
          ...(config.ios?.infoPlist?.BGTaskSchedulerPermittedIdentifiers ?? []),
          `${bundleIdentifier}.continued-processing.*`,
        ],
      },
      entitlements: {
        ...config.ios?.entitlements,
        'com.apple.security.application-groups': [
          groupIdentifier,
          `group.${bundleIdentifier}.system-integration`,
        ],
      },
    },
    android: { ...config.android, package: `${config.android!.package}${suffix}` },
    plugins: [
      [
        './plugins/withAppUpdates',
        {
          // Profile env is shared by build submission, native generation and OTA fingerprints.
          domesticStoresEnabled: !integration && domesticStoresSetting === 'true',
          apkUpdatesEnabled:
            !integration &&
            profile !== 'preview' &&
            apkUpdatesSetting === 'true' &&
            !['production-google-play', 'production-domestic-stores'].includes(
              process.env.EAS_BUILD_PROFILE ?? '',
            ),
        },
      ] as [string, { apkUpdatesEnabled: boolean; domesticStoresEnabled: boolean }],
      ...(profile === 'production' ? ['./plugins/withAndroidReleaseOptimization'] : []),
      ...(config.plugins ?? []),
      '@preeternal/react-native-file-hash',
      '@siteed/sherpa-onnx.rn',
      './plugins/withDiagnostics',
      './plugins/withCloudSigning',
      ...(profile !== 'development' ? ['./plugins/withAndroidBaselineProfile'] : []),
      './modules/crash-reporting/app.plugin.js',
      './plugins/withReportingAutolinking',
    ]
      .filter((plugin) => {
        const name = Array.isArray(plugin) ? plugin[0] : plugin;
        return name !== '@sentry/react-native/expo' || reporting.services.sentry;
      })
      .map((plugin) => {
        if (plugin === 'expo-dev-client') {
          return [plugin, { addGeneratedScheme: profile === 'development' }];
        }
        if (plugin === 'expo-localization') {
          return [
            plugin,
            {
              supportedLocales: {
                // iOS resolves some system prompts, such as location, through this list, so it
                // must name the `.lproj` directories generated from `locales`.
                ios: Object.keys(config.locales!),
                android: APP_LANGUAGES.map(({ value }) => value),
              },
            },
          ];
        }
        if (Array.isArray(plugin) && plugin[0] === 'expo-build-properties') {
          return [
            plugin[0],
            {
              ...plugin[1],
              android: {
                ...plugin[1].android,
                enableMinifyInReleaseBuilds: profile === 'production',
                enableShrinkResourcesInReleaseBuilds: profile === 'production',
                // Compressed native libraries only help direct APK downloads; the Google Play profile opts out.
                useLegacyPackaging:
                  profile !== 'development' && process.env.ANDROID_COMPRESS_NATIVE_LIBS !== 'false',
              },
            },
          ];
        }
        if (Array.isArray(plugin) && plugin[0] === 'expo-widgets') {
          return [
            plugin[0],
            { ...plugin[1], bundleIdentifier: widgetBundleIdentifier, groupIdentifier },
          ];
        }
        return plugin;
      }),
    extra: {
      ...extra,
      ...(cloudDistributionChannel && { cloudDistributionChannel }),
      configServiceOrigin: integration ? undefined : process.env.CONFIG_SERVICE_ORIGIN,
      // Packaged builds gate on the native `production-apk` channel; only development reads the flag.
      // Native APK installation capability is separately embedded by withAppUpdates.
      isApkUpdatesEnabled: profile === 'development' && apkUpdatesSetting === 'true',
      sentryEnvironment: profile,
      reporting,
      eas: {
        ...eas,
        build: {
          ...eas?.build,
          experimental: {
            ...eas?.build?.experimental,
            ios: {
              ...eas?.build?.experimental?.ios,
              appExtensions: [
                {
                  targetName: 'ExpoWidgetsTarget',
                  bundleIdentifier: widgetBundleIdentifier,
                  entitlements: { 'com.apple.security.application-groups': [groupIdentifier] },
                },
                {
                  targetName: 'CherryShareExtension',
                  bundleIdentifier: `${bundleIdentifier}.CherryShareExtension`,
                  entitlements: {
                    'com.apple.security.application-groups': [
                      `group.${bundleIdentifier}.system-integration`,
                    ],
                  },
                },
              ],
            },
          },
        },
      },
    },
  };
};
