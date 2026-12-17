import ChevronDownIcon from '@cherrystudio/app-icons/icons/chevron-down';
import {
  ActionMenu,
  BottomSheet,
  Button,
  ContentState,
  Input,
  TextField,
  useToast,
} from '@cherrystudio/ui/components';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  useMiniAppActions,
  useMiniAppBySourceFile,
  useMiniAppsList,
} from '@/frontend/hooks/miniApps';
import { miniAppErrorMessage } from '@/frontend/utils/miniAppFeedback';
import {
  DEFAULT_MINI_APP_ICON,
  DEFAULT_MINI_APP_TONE,
  MINI_APP_MAX_SUMMARY_LENGTH,
  type MiniAppRecord,
} from '@/shared/miniApps';

import { type MiniAppMetadataDraft, MiniAppMetadataSheet } from './MiniAppMetadataSheet';

type MiniAppSource = { fileEntryId: string; html?: never } | { html: string; fileEntryId?: never };

export type SaveMiniAppSheetProps = MiniAppSource & {
  open: boolean;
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
  apps,
  defaultName,
  matchedApp,
  onClose,
  onSaved,
  ...source
}: SaveMiniAppSheetProps & {
  apps: MiniAppRecord[];
  matchedApp: MiniAppRecord | null;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const actions = useMiniAppActions();
  const [existingApp, setExistingApp] = useState(matchedApp);
  const [summary, setSummary] = useState('');

  const isUpdate = existingApp !== null;
  const existingAppId = existingApp?.id;
  const targetLabel = (app: MiniAppRecord) =>
    `${app.name} · ${t('miniApps.save.modeUpdate', { version: app.currentVersion + 1 })}`;
  const selectTarget = (app: MiniAppRecord | null) => {
    if (existingAppId === app?.id) return;
    setExistingApp(app);
    setSummary('');
  };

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
        const input = { ...draft, existingAppId, summary: summary.trim() || undefined };
        const saved =
          source.fileEntryId !== undefined
            ? await actions.saveFromFile({ ...input, fileEntryId: source.fileEntryId })
            : await actions.saveHtml({ ...input, html: source.html });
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
          label: miniAppErrorMessage(t, error, t('miniApps.save.failed')),
          variant: 'danger',
        });
      }
    },
    [actions, existingAppId, source, isUpdate, onClose, onSaved, summary, t, toast],
  );

  return (
    <MiniAppMetadataSheet
      key={existingAppId ?? 'new'}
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
        apps.length ? (
          <TextField label={t('miniApps.save.modeLabel')}>
            <ActionMenu
              items={[
                {
                  id: 'new',
                  checked: !existingApp,
                  label: t('miniApps.save.modeNew'),
                  onPress: () => selectTarget(null),
                },
                ...apps.map((app) => ({
                  id: 'update-' + app.id,
                  checked: existingAppId === app.id,
                  label: targetLabel(app),
                  onPress: () => selectTarget(app),
                })),
              ]}
            >
              <Button variant="secondary" icon={<ChevronDownIcon />} testID="save-mini-app-target">
                {existingApp ? targetLabel(existingApp) : t('miniApps.save.modeNew')}
              </Button>
            </ActionMenu>
          </TextField>
        ) : undefined
      }
    />
  );
}

function SaveMiniAppTargets(props: SaveMiniAppSheetProps) {
  const { t } = useTranslation();
  const apps = useMiniAppsList();
  const match = useMiniAppBySourceFile(props.fileEntryId);
  if (!apps.data || (props.fileEntryId && match.data === undefined)) {
    return (
      <BottomSheet open onClose={props.onClose} title={t('miniApps.save.title')} size="medium">
        {apps.isError || match.isError ? (
          <ContentState.Error
            title={miniAppErrorMessage(t, apps.error ?? match.error, t('miniApps.loadFailed'))}
            primaryAction={{
              children: t('common.retry'),
              onPress: () => {
                if (apps.isError) void apps.refetch();
                if (match.isError) void match.refetch();
              },
            }}
          />
        ) : (
          <ContentState.Loading title={t('miniApps.loading')} />
        )}
      </BottomSheet>
    );
  }
  return <SaveMiniAppSheetForm {...props} apps={apps.data} matchedApp={match.data ?? null} />;
}

/** Only open sheets observe the catalog. Inline HTML has no file lineage to infer a target from. */
export function SaveMiniAppSheet(props: SaveMiniAppSheetProps) {
  return props.open ? <SaveMiniAppTargets key={props.fileEntryId} {...props} /> : null;
}
