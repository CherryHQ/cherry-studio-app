import { APP_LANGUAGES } from '@/shared/utils/languages';

import {
  CHERRY_LEGAL_LINKS,
  getLegalLinkUrl,
  type LegalLinkKey,
  resolveLegalSite,
} from '../legalLinks';

describe('resolveLegalSite', () => {
  it('prioritizes explicit region over currency and language', () => {
    expect(resolveLegalSite({ region: 'cn', currency: 'USD', language: 'en-US' })).toBe('cn');
    expect(resolveLegalSite({ region: 'CN', currency: 'USD', language: 'en-US' })).toBe('cn');
    expect(resolveLegalSite({ region: 'global', currency: 'CNY', language: 'zh-CN' })).toBe(
      'global',
    );
    expect(resolveLegalSite({ region: 'us', currency: 'CNY', language: 'zh-CN' })).toBe('global');
  });

  it('uses currency when region is absent', () => {
    expect(resolveLegalSite({ currency: 'CNY', language: 'en-US' })).toBe('cn');
    expect(resolveLegalSite({ currency: 'cny', language: 'en-US' })).toBe('cn');
    expect(resolveLegalSite({ currency: 'USD', language: 'zh-CN' })).toBe('global');
    expect(resolveLegalSite({ currency: 'usd', language: 'zh-CN' })).toBe('global');
    expect(resolveLegalSite({ currency: 'EUR', language: 'zh-CN' })).toBe('cn');
  });

  it('falls back to language when neither region nor CNY/USD currency is provided', () => {
    expect(resolveLegalSite({ language: 'zh-CN' })).toBe('cn');
    expect(resolveLegalSite({ language: 'zh-Hans' })).toBe('cn');
    expect(resolveLegalSite({ language: 'zh-Hans-CN' })).toBe('cn');
    expect(resolveLegalSite({ language: 'zh-TW' })).toBe('global');
    expect(resolveLegalSite({ language: 'en-US' })).toBe('global');
    expect(resolveLegalSite({ language: 'ja-JP' })).toBe('global');
    expect(resolveLegalSite({ language: 'not-a-language' })).toBe('global');
    expect(resolveLegalSite()).toBe('global');
  });
});

describe('getLegalLinkUrl', () => {
  const keys: LegalLinkKey[] = [
    'legalCenter',
    'privacyPolicy',
    'termsOfService',
    'accountPrivacyPolicy',
    'subscriptionTerms',
    'subscriptionQuotaDetails',
  ];

  it.each(keys)('returns exact domestic URL for %s', (key) => {
    expect(getLegalLinkUrl(key, { region: 'cn' })).toBe(CHERRY_LEGAL_LINKS.cn[key]);
  });

  it.each(keys)('returns exact global URL for %s', (key) => {
    expect(getLegalLinkUrl(key, { region: 'global' })).toBe(CHERRY_LEGAL_LINKS.global[key]);
  });

  it('points to expected legal and subscription benefit URLs', () => {
    expect(getLegalLinkUrl('legalCenter', { region: 'cn' })).toBe('https://cherryai.com.cn/legal');
    expect(getLegalLinkUrl('privacyPolicy', { region: 'cn' })).toBe(
      'https://cherryai.com.cn/legal/cherrystudio/privacy',
    );
    expect(getLegalLinkUrl('termsOfService', { region: 'cn' })).toBe(
      'https://cherryai.com.cn/legal/cherrystudio/terms',
    );
    expect(getLegalLinkUrl('accountPrivacyPolicy', { region: 'cn' })).toBe(
      'https://cherryai.com.cn/legal/cherrystudio/account-privacy',
    );
    expect(getLegalLinkUrl('subscriptionTerms', { region: 'cn' })).toBe(
      'https://cherryai.com.cn/legal/cherrystudio/subscription-terms',
    );
    expect(getLegalLinkUrl('subscriptionQuotaDetails', { region: 'cn' })).toBe(
      'https://cherryai.com.cn/subscription#plus-rates-title',
    );

    expect(getLegalLinkUrl('legalCenter', { region: 'global' })).toBe('https://cherryai.com/legal');
    expect(getLegalLinkUrl('privacyPolicy', { region: 'global' })).toBe(
      'https://cherryai.com/legal/cherrystudio/privacy',
    );
    expect(getLegalLinkUrl('termsOfService', { region: 'global' })).toBe(
      'https://cherryai.com/legal/cherrystudio/terms',
    );
    expect(getLegalLinkUrl('accountPrivacyPolicy', { region: 'global' })).toBe(
      'https://cherryai.com/legal/cherrystudio/account-privacy',
    );
    expect(getLegalLinkUrl('subscriptionTerms', { region: 'global' })).toBe(
      'https://cherryai.com/legal/flash/subscription-terms',
    );
    expect(getLegalLinkUrl('subscriptionQuotaDetails', { region: 'global' })).toBe(
      'https://cherryai.com/subscription/usage',
    );
  });

  it('resolves a valid HTTPS URL for every supported language', () => {
    for (const { value } of APP_LANGUAGES) {
      expect(getLegalLinkUrl('privacyPolicy', { language: value })).toMatch(/^https:\/\//);
      expect(getLegalLinkUrl('subscriptionTerms', { language: value })).toMatch(/^https:\/\//);
    }
  });
});
