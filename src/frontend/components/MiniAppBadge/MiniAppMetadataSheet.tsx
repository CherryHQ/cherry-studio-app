import {
  BottomSheet,
  Button,
  Chip,
  IconPickerBottomSheet,
  Input,
  Section,
  SheetContent,
  TextField,
} from '@cherrystudio/ui/components';
import { Inline } from '@cherrystudio/ui/layout';
import { type ReactNode, useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  MINI_APP_BADGE_TONES,
  MINI_APP_ICON_IDS,
  MINI_APP_MAX_DESCRIPTION_LENGTH,
  MINI_APP_MAX_NAME_LENGTH,
  type MiniAppBadgeTone,
  type MiniAppIconId,
} from '@/shared/miniApps';

import { MiniAppBadge } from './MiniAppBadge';
import {
  MINI_APP_ICON_LABEL_KEYS,
  MINI_APP_TONE_LABEL_KEYS,
  getMiniAppIconComponent,
} from './miniAppIcons';

export type MiniAppMetadataDraft = {
  name: string;
  description: string;
  icon: MiniAppIconId;
  tone: MiniAppBadgeTone;
  pinnedToMore: boolean;
};

export type MiniAppMetadataSheetProps = {
  title: string;
  submitLabel: string;
  initialValues: MiniAppMetadataDraft;
  topFields?: ReactNode;
  afterDescriptionFields?: ReactNode;
  onClose: () => void;
  onSubmit: (draft: MiniAppMetadataDraft) => Promise<void>;
  testIDs?: {
    sheet?: string;
    submit?: string;
    name?: string;
    description?: string;
    iconTrigger?: string;
    iconSheet?: string;
    pinSwitch?: string;
    tonePrefix?: string;
  };
};

/** Shared bottom-sheet form for creating or editing Mini App metadata without nested card chrome. */
export function MiniAppMetadataSheet({
  afterDescriptionFields,
  initialValues,
  onClose,
  onSubmit,
  submitLabel,
  testIDs,
  title,
  topFields,
}: MiniAppMetadataSheetProps) {
  const { t } = useTranslation();

  const [name, setName] = useState(initialValues.name);
  const [description, setDescription] = useState(initialValues.description);
  const [icon, setIcon] = useState<MiniAppIconId>(initialValues.icon);
  const [tone, setTone] = useState<MiniAppBadgeTone>(initialValues.tone);
  const [pinnedToMore, setPinnedToMore] = useState(initialValues.pinnedToMore);
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const trimmedName = name.trim();
  const canSave = trimmedName.length > 0 && !isSaving;

  const iconItems = useMemo(
    () =>
      MINI_APP_ICON_IDS.map((id) => {
        const Icon = getMiniAppIconComponent(id);
        return {
          value: id,
          label: t(MINI_APP_ICON_LABEL_KEYS[id]),
          renderIcon: ({ size }: { size: number }) => <Icon size={Math.round(size * 0.55)} />,
        };
      }),
    [t],
  );

  const handleSave = useCallback(async () => {
    if (!canSave) return;
    setIsSaving(true);
    try {
      await onSubmit({
        name: trimmedName,
        description: description.trim(),
        icon,
        tone,
        pinnedToMore,
      });
    } finally {
      setIsSaving(false);
    }
  }, [canSave, description, icon, onSubmit, pinnedToMore, tone, trimmedName]);

  return (
    <>
      <BottomSheet
        avoidKeyboard
        onClose={onClose}
        open
        size="large"
        testID={testIDs?.sheet}
        title={title}
        footer={
          <Button disabled={!canSave} onPress={() => void handleSave()} testID={testIDs?.submit}>
            {submitLabel}
          </Button>
        }
      >
        <SheetContent layout="form">
          <SheetContent.Fields>
            {topFields}

            <TextField label={t('miniApps.fields.name')} required>
              <Input
                maxLength={MINI_APP_MAX_NAME_LENGTH}
                onChangeText={setName}
                placeholder={t('miniApps.fields.namePlaceholder')}
                testID={testIDs?.name}
                value={name}
              />
            </TextField>

            <TextField label={t('miniApps.fields.description')}>
              <Input
                maxLength={MINI_APP_MAX_DESCRIPTION_LENGTH}
                onChangeText={setDescription}
                placeholder={t('miniApps.fields.descriptionPlaceholder')}
                testID={testIDs?.description}
                value={description}
              />
            </TextField>

            {afterDescriptionFields}

            <Section variant="plain">
              <Section.Item
                inset="none"
                label={t('miniApps.fields.icon')}
                leading={<MiniAppBadge icon={icon} tone={tone} />}
                onPress={() => setIconPickerOpen(true)}
                testID={testIDs?.iconTrigger}
                trailing={<Section.Value>{t(MINI_APP_ICON_LABEL_KEYS[icon])}</Section.Value>}
              />
              <Section.SwitchItem
                description={t('miniApps.fields.pinToMoreDescription')}
                inset="none"
                label={t('miniApps.fields.pinToMore')}
                onValueChange={setPinnedToMore}
                testID={testIDs?.pinSwitch}
                value={pinnedToMore}
              />
            </Section>

            <TextField label={t('miniApps.fields.tone')}>
              <Inline gap="compact" wrap>
                {MINI_APP_BADGE_TONES.map((candidate) => (
                  <Chip.Selectable
                    key={candidate}
                    onSelectedChange={() => setTone(candidate)}
                    selected={tone === candidate}
                    testID={testIDs?.tonePrefix ? `${testIDs.tonePrefix}-${candidate}` : undefined}
                  >
                    {t(MINI_APP_TONE_LABEL_KEYS[candidate])}
                  </Chip.Selectable>
                ))}
              </Inline>
            </TextField>
          </SheetContent.Fields>
        </SheetContent>
      </BottomSheet>

      <IconPickerBottomSheet
        items={iconItems}
        onClose={() => setIconPickerOpen(false)}
        onSelect={setIcon}
        open={iconPickerOpen}
        selectedValue={icon}
        size="medium"
        testID={testIDs?.iconSheet}
        title={t('miniApps.fields.icon')}
      />
    </>
  );
}
