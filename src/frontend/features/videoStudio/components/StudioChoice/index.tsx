import {
  OptionPickerBottomSheet,
  Section,
  type OptionPickerValue,
} from '@cherrystudio/ui/components';
import { useState } from 'react';

import { useI18n } from '@/frontend/i18n';

export function StudioChoice<T extends OptionPickerValue>({
  title,
  values,
  value,
  label,
  onSelect,
  optional,
}: {
  title: string;
  values: readonly T[];
  value: T | undefined;
  label?: (v: T) => string;
  onSelect: (value: T | undefined) => void;
  optional?: boolean;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const display = (v: T | '') =>
    v === '' ? t('painting.settings.option.default') : label ? label(v as T) : String(v);
  if (!values.length && value === undefined) return null;
  const options = [...(optional ? ['' as const] : []), ...values].map((v) => ({
    value: v,
    label: display(v),
  }));
  return (
    <>
      <Section.Item
        label={title}
        trailing={<Section.Value>{display(value ?? '')}</Section.Value>}
        onPress={() => setOpen(true)}
        showChevron
      />
      {open ? (
        <OptionPickerBottomSheet<T | ''>
          open
          title={title}
          size="compact"
          options={options}
          selectedValue={value ?? ''}
          onClose={() => setOpen(false)}
          onValueChange={(next) => onSelect(next === '' ? undefined : (next as T))}
        />
      ) : null}
    </>
  );
}
