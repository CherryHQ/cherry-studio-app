export const CLOUD_DISTRIBUTION_CHANNELS = [
  'production-ios',
  'production-google-play',
  'production-apk',
  'production-domestic-stores',
] as const;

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
  const channel =
    !updateChannel || updateChannel === 'preview' || updateChannel === 'development'
      ? developmentChannel
      : updateChannel;
  if (!isCloudDistributionChannel(channel)) return null;
  return platform === (channel === 'production-ios' ? 'ios' : 'android') ? channel : null;
}
