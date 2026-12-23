import type { Interpolations } from './interpolations.generated';

type CatalogKey = keyof typeof import('./locales/en-us.json');
type PluralStem<Key> = Key extends `${infer Stem}_other` ? Stem : never;
type PluralKey = PluralStem<CatalogKey>;

/** Components taking a label alone cannot supply interpolation values. */
export type TextKey = Exclude<CatalogKey, keyof Interpolations | `${PluralKey}_${'one' | 'other'}`>;
export type TranslationKey = TextKey | keyof Interpolations;

export type TranslationValues<Key extends keyof Interpolations> = {
  [Name in Interpolations[Key]]: Name extends 'count' ? number : string | number;
};

export type Translate = {
  (key: TextKey): string;
  <Key extends keyof Interpolations>(key: Key, values: TranslationValues<NoInfer<Key>>): string;
};
