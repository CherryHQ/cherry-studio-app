import { cacheService } from '@/frontend/data/CacheService';
import type { TranslationModule } from '@/shared/contracts/translation';
import { APP_LANGUAGES, type AppLanguage } from '@/shared/utils/languages';

export const MAX_SKILL_TRANSLATION_ENTRIES = 50;
export const MAX_SKILL_TRANSLATION_CHARACTERS = 500_000;

function saveSkillTranslation(key: string, text: string): void {
  const saved = Object.entries(cacheService.getPersist('skills.translations') ?? {});
  const retained: [string, string][] = [];
  let characters = 0;
  if (text.trim()) {
    retained.push([key, text]);
    characters = text.length;
  }

  for (let index = saved.length - 1; index >= 0; index--) {
    const [savedKey, savedText] = saved[index];
    if (savedKey === key || typeof savedText !== 'string' || !savedText.trim()) continue;
    const separatorIndex = savedKey.lastIndexOf(':');
    const language = savedKey.slice(separatorIndex + 1);
    if (separatorIndex <= 0 || !APP_LANGUAGES.some(({ value }) => value === language)) {
      continue;
    }
    if (
      retained.length >= MAX_SKILL_TRANSLATION_ENTRIES ||
      (retained.length > 0 && characters + savedText.length > MAX_SKILL_TRANSLATION_CHARACTERS)
    ) {
      break;
    }
    retained.push([savedKey, savedText]);
    characters += savedText.length;
  }

  cacheService.setPersist('skills.translations', Object.fromEntries(retained.toReversed()));
}

/** Restore the most recently saved target for this document revision. */
export function getCachedSkillTranslationLanguage(contentHash: string): AppLanguage | undefined {
  const saved = cacheService.getPersist('skills.translations') ?? {};
  for (const [key, text] of Object.entries(saved).toReversed()) {
    if (typeof text !== 'string' || !text.trim()) continue;
    const language = APP_LANGUAGES.find(({ value }) => key === `${contentHash}:${value}`);
    if (language) return language.value;
  }
  return undefined;
}

export function skillTranslationQueryOptions(
  translation: TranslationModule,
  { contentHash, language, text }: { contentHash: string; language: AppLanguage; text: string },
) {
  const key = `${contentHash}:${language}`;
  const read = () => {
    const saved = cacheService.getPersist('skills.translations')?.[key];
    return typeof saved === 'string' && saved.trim() ? saved : undefined;
  };

  return {
    queryKey: ['skillTranslation', key],
    initialData: read,
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const saved = read();
      if (saved) return saved;

      const translated = await translation.translate({ text, language }, { signal });
      saveSkillTranslation(key, translated);
      return translated;
    },
    retry: false,
    staleTime: Infinity,
  };
}
