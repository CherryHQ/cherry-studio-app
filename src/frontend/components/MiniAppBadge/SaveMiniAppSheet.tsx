import { Input, Tabs, TextField, useToast } from '@cherrystudio/ui/components';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useMiniAppActions, useMiniAppBySourceFile } from '@/frontend/hooks/miniApps';
import {
  DEFAULT_MINI_APP_ICON,
  DEFAULT_MINI_APP_TONE,
  MINI_APP_MAX_SUMMARY_LENGTH,
  type MiniAppRecord,
} from '@/shared/miniApps';

import { type MiniAppMetadataDraft, MiniAppMetadataSheet } from './MiniAppMetadataSheet';

export type SaveMiniAppSheetProps = {
  open: boolean;
  fileEntryId: string;
  defaultName: string;
  onClose: () => void;
  onSaved?: (app: MiniAppRecord) => void;
};

const SAVE_TEST_IDS = {
  sheet: 'save-mini-app-sheet',
  submit: 'save-mini-app-submit',
  name: 'save-mini-app-name-input',
  description: 'save-mini-app-description-input',
  iconTrigger: 'save-mini-app-icon-picker-trigger',
  iconSheet: 'save-mini-app-icon-sheet',
  pinSwitch: 'save-mini-app-pin-switch',
  tonePrefix: 'save-mini-app-tone',
} as const;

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
  const [summary, setSummary] = useState('');

  const isUpdate = Boolean(existingApp && mode === 'update');
  const existingAppId = existingApp?.id;

  const initialValues = useMemo<MiniAppMetadataDraft>(
    () => ({
      name: existingApp ? existingApp.name : defaultName,
      description: existingApp?.description ?? '',
      icon: existingApp?.icon ?? DEFAULT_MINI_APP_ICON,
      tone: existingApp?.tone ?? DEFAULT_MINI_APP_TONE,
      pinnedToMore: existingApp?.pinnedToMore ?? true,
    }),
    [defaultName, existingApp],
  );

  const handleSubmit = useCallback(
    async (draft: MiniAppMetadataDraft) => {
      try {
        const saved = await actions.saveFromFile({
          fileEntryId,
          existingAppId: isUpdate ? existingAppId : undefined,
          ...draft,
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
      }
    },
    [actions, existingAppId, fileEntryId, isUpdate, onClose, onSaved, summary, t, toast],
  );

  return (
    <MiniAppMetadataSheet
      afterDescriptionFields={
        isUpdate ? (
          <TextField label={t('miniApps.fields.versionSummary')}>
            <Input
              maxLength={MINI_APP_MAX_SUMMARY_LENGTH}
              onChangeText={setSummary}
              placeholder={t('miniApps.fields.versionSummaryPlaceholder')}
              testID="save-mini-app-summary-input"
              value={summary}
            />
          </TextField>
        ) : undefined
      }
      initialValues={initialValues}
      onClose={onClose}
      onSubmit={handleSubmit}
      submitLabel={t(isUpdate ? 'miniApps.save.updateSubmit' : 'miniApps.save.submit')}
      testIDs={SAVE_TEST_IDS}
      title={t('miniApps.save.title')}
      topFields={
        existingApp ? (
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
            onValueChange={setMode}
            value={mode}
          />
        ) : undefined
      }
    />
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
