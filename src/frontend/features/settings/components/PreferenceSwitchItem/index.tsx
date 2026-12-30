import { Section, useToast, type SectionItemPressProps } from '@cherrystudio/ui/components';
import { useState } from 'react';

import { usePreference } from '@/frontend/data/hooks';
import { useI18n, type TextKey } from '@/frontend/i18n';
import type {
  PreferenceKeyType,
  PreferenceSchema,
  PreferenceUpdateOptions,
} from '@/shared/data/preference';

type BooleanPreferenceKey = {
  [K in PreferenceKeyType]: PreferenceSchema[K] extends boolean ? K : never;
}[PreferenceKeyType];

/** Each setting keeps its persistence policy while sharing save state and failure feedback. */
export function PreferenceSwitchItem({
  preferenceKey,
  labelKey,
  descriptionKey,
  failedKey,
  options,
  testID,
  ...pressProps
}: SectionItemPressProps & {
  preferenceKey: BooleanPreferenceKey;
  labelKey: TextKey;
  descriptionKey?: TextKey;
  failedKey: TextKey;
  options?: PreferenceUpdateOptions;
  testID?: string;
}) {
  const { t } = useI18n();
  const { toast } = useToast();
  const [value, setValue] = usePreference(preferenceKey);
  const [isSaving, setIsSaving] = useState(false);
  const label = t(labelKey);
  const description = descriptionKey ? t(descriptionKey) : undefined;
  const change = async (next: boolean) => {
    setIsSaving(true);
    try {
      await setValue(next, options);
    } catch {
      toast.show({ label: t(failedKey), variant: 'danger' });
    } finally {
      setIsSaving(false);
    }
  };
  return (
    <Section.SwitchItem
      {...pressProps}
      accessibilityLabel={label}
      accessibilityHint={description}
      description={description}
      disabled={isSaving}
      label={label}
      onValueChange={(next) => void change(next)}
      testID={testID}
      value={value}
    />
  );
}
PreferenceSwitchItem.sectionItem = true as const;
