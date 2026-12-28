import { DockedPanel } from '@cherrystudio/ui/components';
import { use, useMemo } from 'react';

import { OpenRemoteSessionSheetContext } from '@/frontend/appShell/navigation/chat';
import { useOpenFileEntry } from '@/frontend/components/FileEntryPreview';
import type { DesktopTaskPipViewModel } from '@/frontend/components/Message';
import { useI18n } from '@/frontend/i18n';
import { desktopTaskPipTargetKey } from '@/shared/utils/desktopTaskPipModel';

import { ArtifactFileRow } from '../ArtifactFileRow';
import { RemoteSessionRow } from '../RemoteSessionRow';

export function DrawerSections({
  fileEntryIds,
  onClose,
  sessions,
}: {
  fileEntryIds: readonly string[];
  onClose(): void;
  sessions: readonly DesktopTaskPipViewModel[];
}) {
  const { t, format } = useI18n();
  const openSheet = use(OpenRemoteSessionSheetContext);
  const { openFileEntry } = useOpenFileEntry();
  const dateFormatter = useMemo(
    () =>
      format.dateFormatter({
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      }),
    [format],
  );

  return (
    <DockedPanel.Contents>
      {sessions.length > 0 ? (
        <DockedPanel.Section kind="tasks" title={t('chat.artifactsDrawer.remoteSection')}>
          {sessions.map((view) => (
            <RemoteSessionRow
              key={desktopTaskPipTargetKey(view)}
              view={view}
              onOpen={
                openSheet &&
                ((target) => {
                  onClose();
                  openSheet(target);
                })
              }
            />
          ))}
        </DockedPanel.Section>
      ) : null}
      {fileEntryIds.length > 0 ? (
        <DockedPanel.Section
          kind="files"
          divided={sessions.length > 0}
          title={t('chat.artifactsDrawer.artifactsSection')}
        >
          {fileEntryIds.map((fileEntryId) => (
            <ArtifactFileRow
              key={fileEntryId}
              fileEntryId={fileEntryId}
              dateFormatter={dateFormatter}
              onOpen={(file) => {
                onClose();
                openFileEntry(file);
              }}
            />
          ))}
        </DockedPanel.Section>
      ) : null}
    </DockedPanel.Contents>
  );
}
