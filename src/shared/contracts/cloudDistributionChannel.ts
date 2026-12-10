export const CLOUD_DISTRIBUTION_CHANNELS = [
  'production-ios',
  'production-google-play',
  'production-apk',
  'production-domestic-stores',
] as const;

const TEST_DISTRIBUTION_CHANNEL_ALIASES: Readonly<Record<string, CloudDistributionChannel>> = {
  'test-ios': 'production-ios',
  'test-google-play': 'production-google-play',
  'test-apk': 'production-apk',
};

export type CloudDistributionChannel = (typeof CLOUD_DISTRIBUTION_CHANNELS)[number];

export function isCloudDistributionChannel(value: unknown): value is CloudDistributionChannel {
  return CLOUD_DISTRIBUTION_CHANNELS.some((channel) => channel === value);
}

export function resolveCloudDistributionChannel({
  platform,
  updateChannel,
  developmentChannel,
}: {
  platform: string;
  updateChannel: string | null | undefined;
  developmentChannel?: unknown;
}): CloudDistributionChannel | null {
  const normalizedUpdateChannel =
    updateChannel && Object.hasOwn(TEST_DISTRIBUTION_CHANNEL_ALIASES, updateChannel)
      ? TEST_DISTRIBUTION_CHANNEL_ALIASES[updateChannel]
      : updateChannel;
  const channel =
    !normalizedUpdateChannel ||
    normalizedUpdateChannel === 'preview' ||
    normalizedUpdateChannel === 'development'
      ? developmentChannel
      : normalizedUpdateChannel;
  if (!isCloudDistributionChannel(channel)) return null;
  return platform === (channel === 'production-ios' ? 'ios' : 'android') ? channel : null;
}
