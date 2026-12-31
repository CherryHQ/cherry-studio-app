export const integrationProfile = 'ota-integration';
export const integrationChannel = 'production-apk';

export function otaUpdatesConfig(value: string | undefined) {
  const url = value && URL.canParse(value) ? new URL(value) : null;
  if (
    !url ||
    url.protocol !== 'https:' ||
    !url.hostname.endsWith('.workers.dev') ||
    value !== url.origin + '/v1/manifest'
  ) {
    throw new Error(
      'Expected a Workers integration OTA_PUBLIC_MANIFEST_URL ending in /v1/manifest.',
    );
  }
  return {
    enabled: true,
    url: value,
    requestHeaders: { 'expo-channel-name': integrationChannel },
    codeSigningCertificate: './certs/cherry-ota-integration.crt',
    codeSigningMetadata: { keyid: 'cherry-ota-v1', alg: 'rsa-v1_5-sha256' as const },
    checkAutomatically: 'ON_LOAD' as const,
    fallbackToCacheTimeout: 0,
    enableBsdiffPatchSupport: true,
  };
}
