import {
  DEFAULT_MINI_APP_ICON,
  DEFAULT_MINI_APP_TONE,
  MINI_APP_BADGE_TONES,
  MINI_APP_ICON_IDS,
  MINI_APP_MAX_DESCRIPTION_LENGTH,
  MINI_APP_MAX_NAME_LENGTH,
  MINI_APP_MAX_SUMMARY_LENGTH,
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
  Tabs,
  TextField,
  useToast,
} from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useMiniAppActions, useMiniAppBySourceFile } from '@/frontend/hooks/miniApps';

import { MiniAppBadge } from './MiniAppBadge';
import {
  MINI_APP_ICON_LABEL_KEYS,
  MINI_APP_TONE_LABEL_KEYS,
  getMiniAppIconComponent,
} from './miniAppIcons';

export type SaveMiniAppSheetProps = {
  open: boolean;
  fileEntryId: string;
  defaultName: string;
  onClose: () => void;
  onSaved?: (app: MiniAppRecord) => void;
};

function SaveMiniAppSheetForm({
  defaultName,
  existingApp,
  fileEntryId,
  onClose,
  onSaved,
}: {
  defaultName: string;
  existingApp: MiniAppRecord | null;
  fileEntryId: string;
  onClose: () => void;
  onSaved?: (app: MiniAppRecord) => void;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const actions = useMiniAppActions();

  const [mode, setMode] = useState<'new' | 'update'>(existingApp ? 'update' : 'new');
  const [name, setName] = useState(existingApp ? existingApp.name : defaultName);
  const [description, setDescription] = useState(existingApp?.description ?? '');
  const [summary, setSummary] = useState('');
  const [icon, setIcon] = useState<MiniAppIconId>(existingApp?.icon ?? DEFAULT_MINI_APP_ICON);
  const [tone, setTone] = useState<MiniAppBadgeTone>(existingApp?.tone ?? DEFAULT_MINI_APP_TONE);
  const [pinnedToMore, setPinnedToMore] = useState(existingApp?.pinnedToMore ?? true);
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const isUpdate = Boolean(existingApp && mode === 'update');
  const existingAppId = existingApp?.id;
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
      const saved = await actions.saveFromFile({
        fileEntryId,
        existingAppId: isUpdate ? existingAppId : undefined,
        name: trimmedName,
        description: description.trim(),
        icon,
        tone,
        pinnedToMore,
        summary: summary.trim() || undefined,
      });
      toast.show({
        label: t(isUpdate ? 'miniApps.save.updatedToast' : 'miniApps.save.savedToast', {
          name: saved.name,
        }),
        variant: 'success',
      });
      onClose();
      onSaved?.(saved);
    } catch (error) {
      toast.show({
        label: error instanceof Error ? error.message : t('miniApps.save.failed'),
        variant: 'danger',
      });
    } finally {
      setIsSaving(false);
    }
  }, [
    actions,
    canSave,
    description,
    existingAppId,
    fileEntryId,
    icon,
    isUpdate,
    onClose,
    onSaved,
    pinnedToMore,
    summary,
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
        testID="save-mini-app-sheet"
        title={t('miniApps.save.title')}
        footer={
          <Button
            disabled={!canSave}
            onPress={() => void handleSave()}
            testID="save-mini-app-submit"
          >
            {t(isUpdate ? 'miniApps.save.updateSubmit' : 'miniApps.save.submit')}
          </Button>
        }
      >
        <SheetContent layout="form">
          <SheetContent.Fields>
            {existingApp ? (
              <Tabs
                accessibilityLabel={t('miniApps.save.modeLabel')}
                items={[
                  {
                    value: 'update',
                    label: t('miniApps.save.modeUpdate', {
                      version: existingApp.currentVersion + 1,
                    }),
                    testID: 'save-mini-app-mode-update',
                  },
                  {
                    value: 'new',
                    label: t('miniApps.save.modeNew'),
                    testID: 'save-mini-app-mode-new',
                  },
                ]}
                onValueChange={(next) => setMode(next)}
                value={mode}
              />
            ) : null}

            <TextField label={t('miniApps.fields.name')} required>
              <Input
                maxLength={MINI_APP_MAX_NAME_LENGTH}
                onChangeText={setName}
                placeholder={t('miniApps.fields.namePlaceholder')}
                testID="save-mini-app-name-input"
                value={name}
              />
            </TextField>

            <TextField label={t('miniApps.fields.description')}>
              <Input
                maxLength={MINI_APP_MAX_DESCRIPTION_LENGTH}
                onChangeText={setDescription}
                placeholder={t('miniApps.fields.descriptionPlaceholder')}
                testID="save-mini-app-description-input"
                value={description}
              />
            </TextField>

            {isUpdate ? (
              <TextField label={t('miniApps.fields.versionSummary')}>
                <Input
                  maxLength={MINI_APP_MAX_SUMMARY_LENGTH}
                  onChangeText={setSummary}
                  placeholder={t('miniApps.fields.versionSummaryPlaceholder')}
                  testID="save-mini-app-summary-input"
                  value={summary}
                />
              </TextField>
            ) : null}

            <Section>
              <Section.Item
                label={t('miniApps.fields.icon')}
                leading={<MiniAppBadge icon={icon} tone={tone} />}
                onPress={() => setIconPickerOpen(true)}
                testID="save-mini-app-icon-picker-trigger"
                trailing={<Section.Value>{t(MINI_APP_ICON_LABEL_KEYS[icon])}</Section.Value>}
              />
              <Section.SwitchItem
                description={t('miniApps.fields.pinToMoreDescription')}
                label={t('miniApps.fields.pinToMore')}
                onValueChange={setPinnedToMore}
                testID="save-mini-app-pin-switch"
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
                      testID={`save-mini-app-tone-${candidate}`}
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
        testID="save-mini-app-icon-sheet"
        title={t('miniApps.fields.icon')}
      />
    </>
  );
}

/** Controlled sheet that turns any standalone HTML file into a persistent offline Mini App. */
export function SaveMiniAppSheet({
  defaultName,
  fileEntryId,
  onClose,
  onSaved,
  open,
}: SaveMiniAppSheetProps) {
  const existingQuery = useMiniAppBySourceFile(fileEntryId, open);

  if (!open) return null;

  return (
    <SaveMiniAppSheetForm
      key={`${fileEntryId}:${existingQuery.data?.id ?? 'new'}`}
      defaultName={defaultName}
      existingApp={existingQuery.data ?? null}
      fileEntryId={fileEntryId}
      onClose={onClose}
      onSaved={onSaved}
    />
  );
}
