export type CloudBillingChannel = 'app_store' | 'google_play' | 'web_alipay' | 'web_stripe';
export type CloudBillingSurface = 'native' | 'web';

export type CloudBillingCapability = Readonly<{
  channel: CloudBillingChannel;
  surface: CloudBillingSurface;
  supportsRestore: boolean;
  manageUrl?: string;
}>;

export function resolveCloudBillingCapability({
  platform,
  currency,
}: {
  platform: string;
  currency?: string;
}): CloudBillingCapability {
  if (platform === 'ios') {
    return {
      channel: 'app_store',
      surface: 'native',
      supportsRestore: true,
      manageUrl: 'https://apps.apple.com/account/subscriptions',
    };
  }

  if (platform === 'android') {
    if (currency?.trim().toUpperCase() === 'CNY') {
      return { channel: 'web_alipay', surface: 'web', supportsRestore: false };
    }
    return {
      channel: 'google_play',
      surface: 'native',
      supportsRestore: true,
      manageUrl: 'https://play.google.com/store/account/subscriptions',
    };
  }

  return { channel: 'web_stripe', surface: 'web', supportsRestore: false };
}
