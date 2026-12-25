import {
  Badge,
  Section,
  Typography,
  useToast,
  type SectionItemPressProps,
} from '@cherrystudio/ui/components';
import { Inline } from '@cherrystudio/ui/layout';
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
  badge,
  failedKey,
  options,
  testID,
  ...pressProps
}: SectionItemPressProps & {
  preferenceKey: BooleanPreferenceKey;
  labelKey: TextKey;
  badge?: string;
  failedKey: TextKey;
  options?: PreferenceUpdateOptions;
  testID?: string;
}) {
  const { t } = useI18n();
  const { toast } = useToast();
  const [value, setValue] = usePreference(preferenceKey);
  const label = t(labelKey);
  const [isSaving, setIsSaving] = useState(false);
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
      disabled={isSaving}
      {...(badge ? { accessibilityLabel: [label, badge].join(', ') } : {})}
      label={
        badge ? (
          <Inline gap="compact" size="bounded">
            <Typography.Body fit="compress">{label}</Typography.Body>
            <Badge label={badge} />
          </Inline>
        ) : (
          label
        )
      }
      onValueChange={(next) => void change(next)}
      testID={testID}
      value={value}
    />
  );
}
PreferenceSwitchItem.sectionItem = true as const;
