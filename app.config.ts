import 'tsx/cjs';
import type { ConfigContext, ExpoConfig } from 'expo/config';

import reportingServices from './src/frontend/appShell/observability/reportingServices.json';
import { isCloudDistributionChannel } from './src/shared/contracts/cloudDistributionChannel';
import { resolveAndroidApkPhoneControlEnabled } from './src/shared/utils/distributionCapabilities';
import { APP_LANGUAGES } from './src/shared/utils/languages';

export default ({ config }: ConfigContext): ExpoConfig => {
  const profile = process.env.PROFILE ?? 'production';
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

  const androidPhoneControlEnabled = resolveAndroidApkPhoneControlEnabled(
    profile,
    process.env.EAS_BUILD_PROFILE,
    process.env.PHONE_CONTROL_APK_ENABLED,
  );

  const suffix = profile === 'development' ? '.dev' : profile === 'preview' ? '.preview' : '';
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
          reportingSetting === 'true' &&
          process.env.EXPO_PUBLIC_STORYBOOK_ENABLED !== 'true' &&
          service.enabled,
      ]),
    ),
  };

  return {
    ...config,
    name:
      profile === 'development'
        ? `${config.name} Dev`
        : profile === 'preview'
          ? `${config.name} Preview`
          : config.name!,
    slug: config.slug!,
    scheme: `cherrystudio${suffix.replace('.', '-')}`,
    updates: {
      ...config.updates,
      enabled: profile !== 'development' && process.env.EXPO_PUBLIC_STORYBOOK_ENABLED !== 'true',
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
    android: {
      ...config.android,
      package: `${config.android!.package}${suffix}`,
      blockedPermissions: androidPhoneControlEnabled
        ? (config.android?.blockedPermissions ?? []).filter(
            (permission) => permission !== 'android.permission.RECEIVE_BOOT_COMPLETED',
          )
        : config.android?.blockedPermissions,
    },
    plugins: [
      [
        './scripts/withAppUpdates.js',
        {
          // Profile env is shared by build submission, native generation and OTA fingerprints.
          domesticStoresEnabled: domesticStoresSetting === 'true',
          apkUpdatesEnabled:
            profile !== 'preview' &&
            apkUpdatesSetting === 'true' &&
            !['production-google-play', 'production-domestic-stores'].includes(
              process.env.EAS_BUILD_PROFILE ?? '',
            ),
        },
      ] as [string, { apkUpdatesEnabled: boolean; domesticStoresEnabled: boolean }],
      ...(profile === 'production' ? ['./scripts/withAndroidReleaseOptimization.js'] : []),
      ...(config.plugins ?? []),
      '@preeternal/react-native-file-hash',
      '@siteed/sherpa-onnx.rn',
      './plugins/withDiagnostics',
      './plugins/withCloudSigning',
      ...(profile !== 'development' ? ['./plugins/withAndroidBaselineProfile'] : []),
      './modules/crash-reporting/app.plugin.js',
      ['./scripts/withReportingAutolinking.js', { androidPhoneControlEnabled }] as [
        string,
        { androidPhoneControlEnabled: boolean },
      ],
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
      androidPhoneControl: androidPhoneControlEnabled,
      configServiceOrigin: process.env.CONFIG_SERVICE_ORIGIN,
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
