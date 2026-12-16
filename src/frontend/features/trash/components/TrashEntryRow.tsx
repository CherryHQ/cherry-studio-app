import MessageSquareTextIcon from '@cherrystudio/app-icons/icons/message-square-text';
import { ArchiveList } from '@cherrystudio/ui/components';
import { avatarMetrics } from '@cherrystudio/ui/layout';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { AgentAvatar } from '@/frontend/components/Avatar';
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
  const title =
    item.kind === 'session' && !item.title.trim() ? t('session.list.untitled') : item.title;
  const metaParts: string[] = [];
  if (item.kind === 'session') {
    metaParts.push(item.subtitle?.trim() || t('trash.kind.session'));
  } else if (item.kind === 'agent') {
    metaParts.push(
      item.sessionCount && item.sessionCount > 0
        ? t('trash.agentSessions', { count: item.sessionCount })
        : t('trash.kind.agent'),
    );
  }
  metaParts.push(daysLeft);
  const meta = metaParts.join(' · ');

  return (
    <ArchiveList.Item
      testID={`trash-entry-${item.kind}-${item.id}`}
      title={title}
      description={meta}
      disabled={isPending}
      preview={<TrashLeading item={item} title={title} />}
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

function TrashLeading({ item, title }: { item: TrashItem; title: string }) {
  if (item.kind === 'agent') {
    return (
      <ArchiveList.Preview>
        <AgentAvatar
          avatar={item.avatar}
          name={title}
          size={avatarMetrics.featured}
          uri={item.avatarUri}
        />
      </ArchiveList.Preview>
    );
  }
  if (item.kind === 'session') {
    return <ArchiveList.Thumbnail icon={MessageSquareTextIcon} />;
  }
  return <TrashThumbnail item={item} />;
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
