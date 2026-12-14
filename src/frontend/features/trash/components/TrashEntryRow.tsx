import { ArchiveList } from '@cherrystudio/ui/components';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { queryKeys, useBackendModule } from '@/frontend/data';
import type { TrashItem } from '@/shared/data/api/schemas/trash';

export function TrashEntryRow({
  daysLeft,
  isPending,
  item,
  onDelete,
  onRestore,
}: {
  daysLeft: string;
  isPending: boolean;
  item: TrashItem;
  onDelete: (item: TrashItem) => void;
  onRestore: (item: TrashItem) => Promise<void>;
}) {
  const { t } = useTranslation();
  const title = item.title;
  return (
    <ArchiveList.Item
      testID={`trash-entry-${item.kind}-${item.id}`}
      title={title}
      description={daysLeft}
      disabled={isPending}
      preview={<TrashThumbnail item={item} />}
      actions={[
        {
          id: 'restore',
          label: t('trash.restore'),
          accessibilityLabel: t('trash.restoreNamed', { name: title }),
          onPress: () => void onRestore(item),
        },
        {
          destructive: true,
          id: 'delete',
          label: t('trash.deletePermanently'),
          accessibilityLabel: t('trash.deleteNamed', { name: title }),
          onPress: () => onDelete(item),
        },
      ]}
    />
  );
}

function TrashThumbnail({ item }: { item: TrashItem }) {
  const file = useBackendModule('file');
  const entryId = item.thumbnailEntryId;
  const thumbnail = useQuery({
    enabled: entryId !== null,
    networkMode: 'always',
    queryFn: async () => ({
      uri: entryId ? await file.getTrashThumbnailUri(entryId, item.deletedAt) : undefined,
    }),
    queryKey: queryKeys.files.trashThumbnailUri(entryId ?? item.id, item.deletedAt),
    retry: false,
    staleTime: Infinity,
  });

  return (
    <ArchiveList.Thumbnail
      folder={item.kind === 'folder'}
      uri={entryId ? thumbnail.data?.uri : undefined}
      recyclingKey={`${entryId}:${item.deletedAt}`}
    />
  );
}
