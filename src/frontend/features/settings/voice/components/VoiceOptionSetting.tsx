import {
  OptionPickerBottomSheet,
  Section,
  type OptionPickerOption,
  type SectionItemPressProps,
} from '@cherrystudio/ui/components';
import { useState } from 'react';

export function VoiceOptionSetting<T extends string>({
  description,
  disabled,
  label,
  onRetry,
  onValueChange,
  options,
  value,
  ...pressProps
}: SectionItemPressProps & {
  description?: string;
  disabled?: boolean;
  label: string;
  onRetry?: () => void;
  onValueChange: (value: T) => void;
  options: readonly OptionPickerOption<T>[];
  value: T;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Section.SelectItem
        {...pressProps}
        description={description}
        disabled={disabled}
        label={label}
        onPress={onRetry ?? (() => setOpen(true))}
        value={options.find((option) => option.value === value)?.label ?? value}
      />
      <OptionPickerBottomSheet
        onClose={() => setOpen(false)}
        onValueChange={onValueChange}
        open={open}
        options={options}
        selectedValue={value}
        size="medium"
        title={label}
      />
    </>
  );
}
VoiceOptionSetting.sectionItem = true as const;
