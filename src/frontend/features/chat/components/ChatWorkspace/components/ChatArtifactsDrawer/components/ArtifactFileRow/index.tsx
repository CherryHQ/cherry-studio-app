import { FileBrowserRow, FilePlaceholder } from '@cherrystudio/ui/components';
import { fileBrowserMetrics } from '@cherrystudio/ui/layout';

import { LoadedFileEntryPreview, useResolvedFile } from '@/frontend/components/FileEntryPreview';
import { useI18n } from '@/frontend/i18n';

export function ArtifactFileRow({
  fileEntryId,
  dateFormatter,
  onOpen,
}: {
  fileEntryId: string;
  dateFormatter: Intl.DateTimeFormat;
  onOpen(file: NonNullable<ReturnType<typeof useResolvedFile>['data']>): void;
}) {
  const { t } = useI18n();
  const { data, entry: storedEntry, isLoading } = useResolvedFile(fileEntryId);
  const entry = data?.entry ?? storedEntry;
  if (isLoading) return <FilePlaceholder.Row />;
  if (!entry) return null;
  return (
    <FileBrowserRow
      description={
        data
          ? t('library.modifiedAt', { date: dateFormatter.format(entry.updatedAt) })
          : t('filePreview.unavailable')
      }
      disabled={!data}
      name={entry.filename}
      onPress={() => data && onOpen(data)}
      preview={
        <LoadedFileEntryPreview
          entry={entry}
          previewUri={undefined}
          size={fileBrowserMetrics.preview}
          uri={data?.uri}
          variant="icon"
        />
      }
      testID={`chat-artifact-file-${fileEntryId}`}
    />
  );
}
