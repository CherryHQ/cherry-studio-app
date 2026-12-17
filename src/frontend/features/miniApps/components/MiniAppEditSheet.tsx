import { useToast } from '@cherrystudio/ui/components';
import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import {
  type MiniAppMetadataDraft,
  MiniAppMetadataSheet,
} from '@/frontend/components/MiniAppBadge';
import { useMiniAppActions } from '@/frontend/hooks/miniApps';
import { miniAppErrorMessage } from '@/frontend/utils/miniAppFeedback';
import type { MiniAppRecord } from '@/shared/miniApps';

export type MiniAppEditSheetProps = {
  app: MiniAppRecord | null;
  onClose: () => void;
};

const EDIT_TEST_IDS = {
  sheet: 'mini-app-edit-sheet',
  submit: 'mini-app-edit-submit',
  name: 'mini-app-edit-name',
  description: 'mini-app-edit-description',
} as const;

function MiniAppEditSheetForm({ app, onClose }: { app: MiniAppRecord; onClose: () => void }) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const actions = useMiniAppActions();

  const initialValues = useMemo<MiniAppMetadataDraft>(
    () => ({
      name: app.name,
      description: app.description,
      icon: app.icon,
      tone: app.tone,
      pinnedToMore: app.pinnedToMore,
    }),
    [app.description, app.icon, app.name, app.pinnedToMore, app.tone],
  );

  const handleSubmit = useCallback(
    async (draft: MiniAppMetadataDraft) => {
      try {
        await actions.updateMetadata(app.id, draft);
        toast.show({ label: t('miniApps.edit.savedToast'), variant: 'success' });
        onClose();
      } catch (error) {
        toast.show({
          label: miniAppErrorMessage(t, error, t('miniApps.edit.failed')),
          variant: 'danger',
        });
      }
    },
    [actions, app.id, onClose, t, toast],
  );

  return (
    <MiniAppMetadataSheet
      initialValues={initialValues}
      onClose={onClose}
      onSubmit={handleSubmit}
      submitLabel={t('common.save')}
      testIDs={EDIT_TEST_IDS}
      title={t('miniApps.edit.title')}
    />
  );
}

/** Controlled sheet for editing saved Mini App name, badge, description, and More Hub pinning. */
export function MiniAppEditSheet({ app, onClose }: MiniAppEditSheetProps) {
  if (!app) return null;
  return <MiniAppEditSheetForm key={`${app.id}:${app.updatedAt}`} app={app} onClose={onClose} />;
}
