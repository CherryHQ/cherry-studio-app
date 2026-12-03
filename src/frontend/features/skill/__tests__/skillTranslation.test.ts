import { CacheService, cacheService } from '@/frontend/data/CacheService';

import {
  getCachedSkillTranslationLanguage,
  MAX_SKILL_TRANSLATION_CHARACTERS,
  MAX_SKILL_TRANSLATION_ENTRIES,
  skillTranslationQueryOptions,
} from '../skillTranslation';

jest.mock('@/frontend/data/CacheService', () => {
  const actual = jest.requireActual('@/frontend/data/CacheService');
  const storage = actual.createInMemoryKvStorage();
  return { ...actual, cacheService: new actual.CacheService(storage), testStorage: storage };
});

const input = { contentHash: 'revision-a', language: 'zh-CN' as const, text: '# Read me' };
const translated = '# 使用说明\n\n保留 `code`。';

beforeEach(() => {
  jest
    .requireMock('@/frontend/data/CacheService')
    .cacheService.deletePersist('skills.translations');
});

test('restores a saved document after cache reconstruction without translating again', async () => {
  const skills = { translate: jest.fn().mockResolvedValue(translated) };
  const context = { signal: new AbortController().signal };
  expect(getCachedSkillTranslationLanguage(input.contentHash)).toBeUndefined();
  await skillTranslationQueryOptions(skills, input).queryFn(context);

  const cache = jest.requireMock('@/frontend/data/CacheService');
  cache.cacheService = new CacheService(cache.testStorage);
  expect(getCachedSkillTranslationLanguage(input.contentHash)).toBe('zh-CN');
  const reopened = skillTranslationQueryOptions(skills, input);
  expect(reopened.initialData()).toBe(translated);
  expect(await reopened.queryFn(context)).toBe(translated);
  expect(skills.translate).toHaveBeenCalledTimes(1);
});

test('keeps translations separate for different content and languages', async () => {
  const skills = { translate: jest.fn().mockResolvedValue(translated) };
  const context = { signal: new AbortController().signal };
  await skillTranslationQueryOptions(skills, input).queryFn(context);

  const updated = skillTranslationQueryOptions(skills, { ...input, contentHash: 'revision-b' });
  const french = skillTranslationQueryOptions(skills, { ...input, language: 'fr-FR' });
  expect(updated.initialData()).toBeUndefined();
  expect(getCachedSkillTranslationLanguage('revision-b')).toBeUndefined();
  expect(french.initialData()).toBeUndefined();
  skills.translate.mockResolvedValueOnce('# Lisez-moi');
  await french.queryFn(context);
  expect(skills.translate).toHaveBeenLastCalledWith(
    { text: input.text, language: 'fr-FR' },
    context,
  );
  expect(french.initialData()).toBe('# Lisez-moi');
  expect(getCachedSkillTranslationLanguage(input.contentHash)).toBe('fr-FR');
  expect(skillTranslationQueryOptions(skills, input).initialData()).toBe(translated);
});

test('failed translations do not leave a saved document', async () => {
  const skills = { translate: jest.fn().mockRejectedValue(new Error('offline')) };
  const options = skillTranslationQueryOptions(skills, input);
  await expect(options.queryFn({ signal: new AbortController().signal })).rejects.toThrow(
    'offline',
  );
  expect(options.initialData()).toBeUndefined();
  expect(getCachedSkillTranslationLanguage(input.contentHash)).toBeUndefined();
});

test('ignores empty or unsupported cached targets when restoring a language', () => {
  jest.requireMock('@/frontend/data/CacheService').cacheService.setPersist('skills.translations', {
    'revision-a:zh-CN': translated,
    'revision-a:fr-FR': '  ',
    'revision-a:unsupported': '# Translation',
    'revision-b:ja-JP': '# 別の文書',
  });
  expect(getCachedSkillTranslationLanguage(input.contentHash)).toBe('zh-CN');
});

test('prunes invalid entries and evicts the oldest translations at the entry cap', async () => {
  const entries = Array.from({ length: MAX_SKILL_TRANSLATION_ENTRIES }, (_, index) => [
    `revision-${index}:en-US`,
    'translated',
  ]);
  cacheService.setPersist(
    'skills.translations',
    Object.fromEntries([
      ...entries,
      ['empty:en-US', '   '],
      ['missing-language', 'translated'],
      ['unsupported:nl-NL', 'translated'],
      ['malformed:en-US', 42],
    ]),
  );
  const translation = { translate: jest.fn().mockResolvedValue(translated) };
  await skillTranslationQueryOptions(translation, input).queryFn({
    signal: new AbortController().signal,
  });
  expect(Object.keys(cacheService.getPersist('skills.translations'))).toEqual([
    ...entries.slice(1).map(([key]) => key),
    'revision-a:zh-CN',
  ]);
});

test('retains the newest translations at the character cap', async () => {
  const recent = 'r'.repeat(MAX_SKILL_TRANSLATION_CHARACTERS - translated.length);
  cacheService.setPersist('skills.translations', {
    'old:en-US': 'old',
    'recent:en-US': recent,
  });
  const translation = { translate: jest.fn().mockResolvedValue(translated) };
  const context = { signal: new AbortController().signal };
  await skillTranslationQueryOptions(translation, input).queryFn(context);
  expect(Object.entries(cacheService.getPersist('skills.translations'))).toEqual([
    ['recent:en-US', recent],
    ['revision-a:zh-CN', translated],
  ]);
});

test('returns an oversized translation without persisting it or replacing saved translations', async () => {
  const saved = { 'revision-a:zh-CN': translated, 'other:en-US': 'previous translation' };
  cacheService.setPersist('skills.translations', saved);
  const oversized = 'x'.repeat(MAX_SKILL_TRANSLATION_CHARACTERS + 1);
  const translation = { translate: jest.fn().mockResolvedValue(oversized) };
  const options = skillTranslationQueryOptions(translation, { ...input, language: 'fr-FR' });

  expect(await options.queryFn({ signal: new AbortController().signal })).toBe(oversized);
  expect(options.initialData()).toBeUndefined();
  expect(cacheService.getPersist('skills.translations')).toEqual(saved);
  expect(getCachedSkillTranslationLanguage(input.contentHash)).toBe('zh-CN');
});

test('moves a saved target to the end when an in-flight translation replaces it', async () => {
  const translation = { translate: jest.fn().mockResolvedValue(translated) };
  const completed = skillTranslationQueryOptions(translation, input).queryFn({
    signal: new AbortController().signal,
  });
  cacheService.setPersist('skills.translations', {
    'revision-a:zh-CN': 'previous text',
    'revision-a:fr-FR': 'another target',
  });
  await completed;

  expect(Object.keys(cacheService.getPersist('skills.translations'))).toEqual([
    'revision-a:fr-FR',
    'revision-a:zh-CN',
  ]);
  expect(getCachedSkillTranslationLanguage(input.contentHash)).toBe('zh-CN');
});
