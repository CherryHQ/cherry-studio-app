import {
  MINI_APP_BADGE_TONES,
  MINI_APP_ICON_IDS,
  MINI_APP_MAX_DESCRIPTION_LENGTH,
  MINI_APP_MAX_NAME_LENGTH,
  type MiniAppBadgeTone,
  type MiniAppIconId,
  type MiniAppRecord,
} from '@cherrystudio/mini-apps';
import {
  BottomSheet,
  Button,
  Chip,
  IconPickerBottomSheet,
  Input,
  Section,
  SheetContent,
  TextField,
  useToast,
} from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  MINI_APP_ICON_LABEL_KEYS,
  MINI_APP_TONE_LABEL_KEYS,
  MiniAppBadge,
  getMiniAppIconComponent,
} from '@/frontend/components/MiniAppBadge';
import { useMiniAppActions } from '@/frontend/hooks/miniApps';

export type MiniAppEditSheetProps = {
  app: MiniAppRecord | null;
  onClose: () => void;
};

function MiniAppEditSheetForm({ app, onClose }: { app: MiniAppRecord; onClose: () => void }) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const actions = useMiniAppActions();

  const [name, setName] = useState(app.name);
  const [description, setDescription] = useState(app.description);
  const [icon, setIcon] = useState<MiniAppIconId>(app.icon);
  const [tone, setTone] = useState<MiniAppBadgeTone>(app.tone);
  const [pinnedToMore, setPinnedToMore] = useState(app.pinnedToMore);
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
      await actions.updateMetadata(app.id, {
        name: trimmedName,
        description: description.trim(),
        icon,
        tone,
        pinnedToMore,
      });
      toast.show({ label: t('miniApps.edit.savedToast'), variant: 'success' });
      onClose();
    } catch (error) {
      toast.show({
        label: error instanceof Error ? error.message : t('miniApps.edit.failed'),
        variant: 'danger',
      });
    } finally {
      setIsSaving(false);
    }
  }, [
    actions,
    app.id,
    canSave,
    description,
    icon,
    onClose,
    pinnedToMore,
    t,
    toast,
    tone,
    trimmedName,
  ]);

  return (
    <>
      <BottomSheet
        avoidKeyboard
        onClose={onClose}
        open
        size="large"
        testID="mini-app-edit-sheet"
        title={t('miniApps.edit.title')}
        footer={
          <Button
            disabled={!canSave}
            onPress={() => void handleSave()}
            testID="mini-app-edit-submit"
          >
            {t('common.save')}
          </Button>
        }
      >
        <SheetContent layout="form">
          <SheetContent.Fields>
            <TextField label={t('miniApps.fields.name')} required>
              <Input
                maxLength={MINI_APP_MAX_NAME_LENGTH}
                onChangeText={setName}
                placeholder={t('miniApps.fields.namePlaceholder')}
                testID="mini-app-edit-name"
                value={name}
              />
            </TextField>

            <TextField label={t('miniApps.fields.description')}>
              <Input
                maxLength={MINI_APP_MAX_DESCRIPTION_LENGTH}
                onChangeText={setDescription}
                placeholder={t('miniApps.fields.descriptionPlaceholder')}
                testID="mini-app-edit-description"
                value={description}
              />
            </TextField>

            <Section>
              <Section.Item
                label={t('miniApps.fields.icon')}
                leading={<MiniAppBadge icon={icon} tone={tone} />}
                onPress={() => setIconPickerOpen(true)}
                trailing={<Section.Value>{t(MINI_APP_ICON_LABEL_KEYS[icon])}</Section.Value>}
              />
              <Section.SwitchItem
                description={t('miniApps.fields.pinToMoreDescription')}
                label={t('miniApps.fields.pinToMore')}
                onValueChange={setPinnedToMore}
                value={pinnedToMore}
              />
            </Section>

            <ContentStack gap="compact">
              <TextField label={t('miniApps.fields.tone')}>
                <Inline gap="compact" wrap>
                  {MINI_APP_BADGE_TONES.map((candidate) => (
                    <Chip.Selectable
                      key={candidate}
                      onSelectedChange={() => setTone(candidate)}
                      selected={tone === candidate}
                    >
                      {t(MINI_APP_TONE_LABEL_KEYS[candidate])}
                    </Chip.Selectable>
                  ))}
                </Inline>
              </TextField>
            </ContentStack>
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
        title={t('miniApps.fields.icon')}
      />
    </>
  );
}

/** Controlled sheet for editing saved Mini App name, badge, description, and More Hub pinning. */
export function MiniAppEditSheet({ app, onClose }: MiniAppEditSheetProps) {
  if (!app) return null;
  return <MiniAppEditSheetForm key={`${app.id}:${app.updatedAt}`} app={app} onClose={onClose} />;
}
