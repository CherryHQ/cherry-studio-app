import type { AppLanguage } from '@/shared/utils/languages';

export type TranslationCatalog = Record<string, string>;

// Lazy require keeps every supported language bundled offline in Metro while
// avoiding parsing unused locale JSON catalogs during startup.
const localeLoaders: Record<AppLanguage, () => TranslationCatalog> = {
  'de-DE': () => require('./locales/de-de.json') as TranslationCatalog,
  'el-GR': () => require('./locales/el-gr.json') as TranslationCatalog,
  'en-US': () => require('./locales/en-us.json') as TranslationCatalog,
  'es-ES': () => require('./locales/es-es.json') as TranslationCatalog,
  'fr-FR': () => require('./locales/fr-fr.json') as TranslationCatalog,
  'it-IT': () => require('./locales/it-it.json') as TranslationCatalog,
  'ja-JP': () => require('./locales/ja-jp.json') as TranslationCatalog,
  'pt-PT': () => require('./locales/pt-pt.json') as TranslationCatalog,
  'ro-RO': () => require('./locales/ro-ro.json') as TranslationCatalog,
  'ru-RU': () => require('./locales/ru-ru.json') as TranslationCatalog,
  'tr-TR': () => require('./locales/tr-tr.json') as TranslationCatalog,
  'vi-VN': () => require('./locales/vi-vn.json') as TranslationCatalog,
  'zh-CN': () => require('./locales/zh-cn.json') as TranslationCatalog,
  'zh-TW': () => require('./locales/zh-tw.json') as TranslationCatalog,
};

export function loadLocaleCatalog(language: AppLanguage): TranslationCatalog {
  return localeLoaders[language]();
}
