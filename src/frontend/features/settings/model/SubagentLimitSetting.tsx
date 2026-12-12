import {
  OptionPickerBottomSheet,
  Section,
  useToast,
  type SectionItemPressProps,
} from '@cherrystudio/ui/components';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { usePreference } from '@/frontend/data/hooks';

const choices = {
  parallelism: [1, 2, 3, 4, 5, 6],
  max_turns: [6, 12, 24, 48, 96],
};

export function SubagentLimitSetting({
  name,
  ...pressProps
}: SectionItemPressProps & { name: keyof typeof choices }) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [value, setValue] = usePreference(`agent.subagents.${name}` as const);
  const [open, setOpen] = useState(false);
  const title = t(
    name === 'parallelism'
      ? 'settings.model.subagent.parallelism'
      : 'settings.model.subagent.turns',
  );
  return (
    <>
      <Section.SelectItem
        {...pressProps}
        label={title}
        value={String(value)}
        onPress={() => setOpen(true)}
        testID={`settings-subagent-${name}`}
      />
      <OptionPickerBottomSheet<string>
        open={open}
        onClose={() => setOpen(false)}
        title={title}
        size="medium"
        selectedValue={String(value)}
        options={choices[name].map((limit) => ({ value: String(limit), label: String(limit) }))}
        onValueChange={(next) => {
          void setValue(Number(next)).catch(() =>
            toast.show({ label: t('settings.model.saveFailed'), variant: 'danger' }),
          );
        }}
      />
    </>
  );
}
SubagentLimitSetting.sectionItem = true as const;
