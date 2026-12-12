/** Expo config owns the build flag. Native availability must still be checked at runtime. */
export function isAndroidApkPhoneControlEnabled(
  platform: string,
  extra?: Readonly<Record<string, unknown>> | null,
): boolean {
  return platform === 'android' && extra?.androidPhoneControl === true;
}

const ALLOWED_APK_BUILD_PROFILES = new Set([
  'development',
  'preview',
  'production',
  'production-test',
]);

/** Only named APK profiles may opt in. Local development also works without an EAS profile. */
export function resolveAndroidApkPhoneControlEnabled(
  profile: string,
  buildProfile: string | undefined,
  setting: string | undefined,
): boolean {
  if (buildProfile) return ALLOWED_APK_BUILD_PROFILES.has(buildProfile) && setting === 'true';
  return setting === 'true' || (profile === 'development' && setting !== 'false');
}
