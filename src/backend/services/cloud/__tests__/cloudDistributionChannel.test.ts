import {
  isCloudDistributionChannel,
  resolveCloudDistributionChannel,
} from '@/shared/contracts/cloudDistributionChannel';

test.each([
  ['ios', 'production-ios'],
  ['android', 'production-google-play'],
  ['android', 'production-apk'],
  ['android', 'production-domestic-stores'],
])('uses the native %s distribution %s before a development override', (platform, channel) => {
  expect(isCloudDistributionChannel(channel)).toBe(true);
  expect(
    resolveCloudDistributionChannel({
      platform,
      updateChannel: channel,
      developmentChannel: 'production-apk',
    }),
  ).toBe(channel);
});

test.each([
  ['ios', 'test-ios', 'production-ios'],
  ['android', 'test-apk', 'production-apk'],
  ['android', 'test-google-play', 'production-google-play'],
])(
  'maps test build update channel %s/%s to canonical %s ahead of development override',
  (platform, updateChannel, expected) => {
    expect(isCloudDistributionChannel(updateChannel)).toBe(false);
    expect(
      resolveCloudDistributionChannel({
        platform,
        updateChannel,
        developmentChannel: 'production-domestic-stores',
      }),
    ).toBe(expected);
  },
);

test.each([null, undefined, 'development', 'preview'])(
  'allows a valid local override when the native channel is %s',
  (updateChannel) => {
    expect(
      resolveCloudDistributionChannel({
        platform: 'android',
        updateChannel,
        developmentChannel: 'production-domestic-stores',
      }),
    ).toBe('production-domestic-stores');
    expect(
      resolveCloudDistributionChannel({
        platform: 'ios',
        updateChannel,
        developmentChannel: 'production-apk',
      }),
    ).toBeNull();
    expect(
      resolveCloudDistributionChannel({
        platform: 'android',
        updateChannel,
        developmentChannel: 'unexpected',
      }),
    ).toBeNull();
    expect(resolveCloudDistributionChannel({ platform: 'android', updateChannel })).toBeNull();
  },
);

test.each([
  ['android', 'production-ios'],
  ['ios', 'production-apk'],
  ['ios', 'production-google-play'],
  ['ios', 'production-domestic-stores'],
  ['web', 'production-apk'],
  ['android', 'production'],
  ['android', 'production-unknown'],
  ['android', 'test-ios'],
  ['ios', 'test-apk'],
  ['ios', 'test-google-play'],
  ['web', 'test-apk'],
  ['android', 'test-unknown'],
])(
  'fails closed on %s with native channel %s even with a valid override',
  (platform, updateChannel) => {
    expect(
      resolveCloudDistributionChannel({
        platform,
        updateChannel,
        developmentChannel: 'production-apk',
      }),
    ).toBeNull();
  },
);
