import type { ReactElement } from 'react';
import { Trans as RichText, useTranslation } from 'react-i18next';

import type { Interpolations } from '../interpolations.generated';
import type { TranslationKey, TranslationValues } from '../translation';

type Props<Key extends TranslationKey> = {
  i18nKey: Key;
  components: Record<string, ReactElement>;
  parent?: null;
} & (Key extends keyof Interpolations ? { values: TranslationValues<Key> } : { values?: never });

/** Only rich copy with embedded components needs a renderable translation. */
export function Trans<Key extends TranslationKey>({
  i18nKey,
  components,
  parent,
  values,
}: Props<Key>) {
  const { t } = useTranslation();
  return (
    <RichText i18nKey={i18nKey} components={components} parent={parent} t={t} values={values} />
  );
}
