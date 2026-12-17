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
        plan: 'Cherry Plus',
        price: '¥19.9/月',
      }),
    ).toBe('Unlock Cherry Plus · ¥19.9/月');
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

  test('resolves only configurable visual/copy overrides without mutating native fields', () => {
    const config: CloudSubscriptionPageConfig = {
      version: 1,
      background: {
        image_url: 'https://cdn.example.com/bg.png',
        color: { light: '#fff5f5', dark: '#140c0e' },
        overlay_opacity: 0.72,
      },
      hero_image: {
        image_url: 'https://cdn.example.com/hero.png',
        aspect_ratio: 1.78,
      },
      blocks: [
        {
          id: 'hl',
          type: 'highlights',
          items: [{ icon: 'sparkles', text: { 'zh-CN': '自定义卖点', en: 'Custom highlight' } }],
        },
        {
          id: 'note-1',
          type: 'note',
          text: { 'zh-CN': '活动备注', en: 'Campaign note' },
        },
      ],
      cta: {
        label_template: { 'zh-CN': '立即订阅 · {{price}}', en: 'Subscribe · {{price}}' },
        variant: 'default',
        shape: 'pill',
        background_color: { light: '#ff5757', dark: '#ff5757' },
      },
    };

    const view = resolveSubscriptionPageView({ config, language: 'zh-CN' });
    expect(view.background).toEqual({
      imageUrl: 'https://cdn.example.com/bg.png',
      color: { light: '#fff5f5', dark: '#140c0e' },
      overlayOpacity: 0.72,
    });
    expect(view.heroImage).toEqual({
      imageUrl: 'https://cdn.example.com/hero.png',
      aspectRatio: 1.78,
    });
    expect(view.hasCustomHighlights).toBe(true);
    expect(view.blocks).toEqual([
      {
        id: 'hl',
        type: 'highlights',
        items: [{ icon: 'sparkles', text: '自定义卖点' }],
      },
      {
        id: 'note-1',
        type: 'note',
        text: '活动备注',
      },
    ]);
    expect(view.cta).toEqual({
      labelTemplate: '立即订阅 · {{price}}',
      variant: 'default',
      shape: 'pill',
      backgroundColor: { light: '#ff5757', dark: '#ff5757' },
    });
  });
});
