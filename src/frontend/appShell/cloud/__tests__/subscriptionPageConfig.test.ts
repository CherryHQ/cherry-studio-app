import type { CloudSubscriptionPageConfig } from '@/shared/contracts/cloud';

import {
  interpolateSubscriptionCta,
  resolveLocalizedPageText,
  resolveSubscriptionPageView,
} from '../subscriptionPageConfig';

describe('subscriptionPageConfig', () => {
  test('resolves localized text for zh-CN, en, and fallback locales', () => {
    const text = { 'zh-CN': '立即订阅', en: 'Subscribe Now' };
    expect(resolveLocalizedPageText(text, 'zh-CN')).toBe('立即订阅');
    expect(resolveLocalizedPageText(text, 'zh-Hans-CN')).toBe('立即订阅');
    expect(resolveLocalizedPageText(text, 'en-US')).toBe('Subscribe Now');
    expect(resolveLocalizedPageText({ 'zh-CN': '仅中文' }, 'en-US')).toBe('仅中文');
    expect(resolveLocalizedPageText('  Plain text  ', 'en-US')).toBe('Plain text');
  });

  test('interpolates CTA templates and withholds output if {{price}} is missing', () => {
    expect(
      interpolateSubscriptionCta('Unlock {{plan}} · {{price}}', {
        plan: 'Cherry Pro',
        price: '$29.99/mo',
      }),
    ).toBe('Unlock Cherry Pro · $29.99/mo');
    expect(
      interpolateSubscriptionCta('Subscribe {{price}}', {
        plan: 'Cherry Plus',
        price: undefined,
      }),
    ).toBeUndefined();
    expect(
      interpolateSubscriptionCta('Upgrade to {{plan}}', {
        plan: 'Cherry Plus',
      }),
    ).toBe('Upgrade to Cherry Plus');
  });

  test('merges plan_overrides cleanly on top of base config', () => {
    const config: CloudSubscriptionPageConfig = {
      version: 1,
      background: {
        image_url: 'https://cdn.example.com/bg.png',
        color: { light: '#ffffff', dark: '#000000' },
        overlay_opacity: 0.65,
      },
      header: { title: { 'zh-CN': '订阅', en: 'Subscription' } },
      hero: {
        image_url: 'https://cdn.example.com/default-hero.png',
        image_aspect_ratio: 1.78,
        badge: { 'zh-CN': '基础推荐', en: 'Popular' },
        subtitle: { 'zh-CN': '默认副标题', en: 'Default subtitle' },
      },
      sections: [
        {
          id: 'hl',
          type: 'highlights',
          items: [{ icon: 'check', text: { 'zh-CN': '基础权益', en: 'Base perk' } }],
        },
        { id: 'al', type: 'allowances', visible: true },
      ],
      cta: {
        label_template: { 'zh-CN': '订阅 {{price}}', en: 'Subscribe {{price}}' },
        variant: 'default',
        shape: 'pill',
        background_color: { light: '#ff5757', dark: '#ff5757' },
      },
      plan_overrides: {
        pro: {
          badge: { 'zh-CN': '旗舰推荐', en: 'Best Value' },
          hero_image_url: 'https://cdn.example.com/pro-hero.png',
          cta_label_template: { 'zh-CN': '升级 Pro · {{price}}', en: 'Go Pro · {{price}}' },
          highlights: [{ icon: 'sparkles', text: { 'zh-CN': '专属高配额', en: 'Pro limits' } }],
        },
      },
    };

    const plusView = resolveSubscriptionPageView({ config, planId: 'plus', language: 'en-US' });
    expect(plusView.hero?.badge).toBe('Popular');
    expect(plusView.hero?.imageUrl).toBe('https://cdn.example.com/default-hero.png');
    expect(plusView.cta?.labelTemplate).toBe('Subscribe {{price}}');
    expect(plusView.sections[0]).toEqual({
      id: 'hl',
      type: 'highlights',
      items: [{ icon: 'check', text: 'Base perk' }],
    });

    const proView = resolveSubscriptionPageView({ config, planId: 'pro', language: 'zh-CN' });
    expect(proView.headerTitle).toBe('订阅');
    expect(proView.hero?.badge).toBe('旗舰推荐');
    expect(proView.hero?.subtitle).toBe('默认副标题');
    expect(proView.hero?.imageUrl).toBe('https://cdn.example.com/pro-hero.png');
    expect(proView.cta?.labelTemplate).toBe('升级 Pro · {{price}}');
    expect(proView.sections[0]).toEqual({
      id: 'hl',
      type: 'highlights',
      items: [{ icon: 'sparkles', text: '专属高配额' }],
    });
  });
});
