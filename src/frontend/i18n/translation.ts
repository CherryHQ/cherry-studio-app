import type { Interpolations } from './interpolations.generated';

type CatalogKey = keyof typeof import('./locales/en-us.json');
type PluralStem<Key> = Key extends `${infer Stem}_other` ? Stem : never;
type PluralKey = PluralStem<CatalogKey>;

/** Components taking a label alone cannot supply interpolation values. */
export type TextKey = Exclude<CatalogKey, keyof Interpolations | `${PluralKey}_${'one' | 'other'}`>;
export type TranslationKey = TextKey | keyof Interpolations;

export type TranslationValues<Key extends keyof Interpolations> = {
  [Name in Interpolations[Key]]: Name extends 'count'
    ? number
    : Name extends 'percent' | 'progress'
      ? string
      : string | number;
};

// Plugin IDs arrive at runtime. A dynamic path still has to match a known
// plain catalog entry. Reject arbitrary strings and misspelled suffixes.
type CatalogPattern<Key extends string> = Key extends `${string}.${string}`
  ? [Extract<TextKey, Key>] extends [never]
    ? never
    : Key
  : never;

export type Translate = {
  (key: TextKey): string;
  (key: TextKey, options: { locale: string } | { defaultValue: string }): string;
  <const Key extends string>(key: Key & CatalogPattern<NoInfer<Key>>): string;
  <Key extends keyof Interpolations>(
    key: Key,
    values: TranslationValues<NoInfer<Key>> & { defaultValue?: string },
  ): string;
};
