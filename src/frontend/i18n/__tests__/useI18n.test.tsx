import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useI18n } from '..';
import { loadLocaleCatalog } from '../resources';

test('binds copy and locale to the provider while previewing another language independently', async () => {
  const runtime = createInstance();
  await runtime.init({
    lng: 'en-US',
    fallbackLng: false,
    keySeparator: false,
    resources: {
      'en-US': { translation: loadLocaleCatalog('en-US') },
      'zh-CN': { translation: loadLocaleCatalog('zh-CN') },
    },
  });
  let current!: ReturnType<typeof useI18n>;
  function Reader() {
    current = useI18n();
    return null;
  }
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(
      <I18nextProvider i18n={runtime}>
        <Reader />
      </I18nextProvider>,
    );
  });
  try {
    expect(current.ready).toBe(true);
    expect(current.locale).toBe('en-US');
    const original = current.format;
    expect(current.t('cloud.remainingPercent', { percent: '25%' })).toBe('25% remaining');
    expect(current.t('settings.voice.preview.sample', { locale: 'zh-Hant' })).toBe(
      loadLocaleCatalog('zh-TW')['settings.voice.preview.sample'],
    );
    expect(runtime.language).toBe('en-US');
    await act(async () => {
      await runtime.changeLanguage('zh-CN');
    });
    expect(current.locale).toBe('zh-CN');
    expect(current.format).not.toBe(original);
    const date = new Date('2026-01-02T00:00:00Z');
    expect(current.format.dateTime(date)).toBe(date.toLocaleString('zh-CN'));
    expect(current.t('chat.sources.count', { count: 2 })).toContain('2 个来源');
    expect(current.t('settings.voice.preview.sample', { locale: 'unknown' })).toBe(
      loadLocaleCatalog('zh-CN')['settings.voice.preview.sample'],
    );
  } finally {
    act(() => tree.unmount());
  }
});
