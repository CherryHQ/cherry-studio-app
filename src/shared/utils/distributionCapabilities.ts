/** Expo config owns the build flag. Native availability must still be checked at runtime. */
export function isAndroidApkPhoneControlEnabled(
  platform: string,
  extra?: Readonly<Record<string, unknown>> | null,
): boolean {
  return platform === 'android' && extra?.androidPhoneControl === true;
}

/** Store builds exclude Phone Control even when APK support is requested. */
export function resolveAndroidApkPhoneControlEnabled(
  profile: string,
  buildProfile: string | undefined,
  setting: string | undefined,
): boolean {
  const storeProfile = [
    'production-google-play',
    'production-test-google-play',
    'production-domestic-stores',
  ].includes(buildProfile ?? '');
  return (
    !storeProfile &&
    (setting === 'true' || (!buildProfile && profile === 'development' && setting !== 'false'))
  );
}
