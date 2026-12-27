import PlusIcon from '@cherrystudio/app-icons/icons/plus';
import { Button, ContentState, Section, Typography } from '@cherrystudio/ui/components';
import { ContentStack, ScrollPage } from '@cherrystudio/ui/layout';
import type { ReactNode } from 'react';

import { useFileEntryPages } from '@/frontend/hooks/file';
import { useI18n } from '@/frontend/i18n';
import { BOARD_EXTENSION } from '@/shared/data/types/videoBoard';

import { boardTitle, isBoard } from '../../utils/assets';

export function StudioHome({
  children,
  currentTitle,
  onResume,
  onOpen,
  busy,
}: {
  children?: ReactNode;
  currentTitle?: string;
  onResume(): void;
  onOpen(id?: string): void;
  busy: boolean;
}) {
  const { t, format } = useI18n();
  const query = useFileEntryPages({ enabled: true, search: BOARD_EXTENSION });
  const boards = query.entries.filter((item) => isBoard(item.entry));
  return (
    <ScrollPage gap="panel" testID="video-home">
      <ContentStack gap="item">
        <Typography.Heading>{t('videoStudio.board')}</Typography.Heading>
        {currentTitle ? (
          <Section>
            <Section.Item
              label={currentTitle}
              description={t('videoStudio.continue')}
              showChevron
              disabled={busy}
              onPress={onResume}
            />
          </Section>
        ) : null}
        <Button icon={<PlusIcon />} onPress={() => onOpen()} disabled={busy} testID="video-new">
          <Button.Label>{t('videoStudio.newBoard')}</Button.Label>
        </Button>
        {children}
      </ContentStack>
      {boards.length ? (
        <Section title={t('videoStudio.savedBoards')}>
          {boards.map(({ entry }) => (
            <Section.Item
              key={entry.id}
              label={boardTitle(entry)}
              description={format.dateTime(new Date(entry.updatedAt))}
              onPress={() => onOpen(entry.id)}
              disabled={busy}
              showChevron
            />
          ))}
        </Section>
      ) : !query.isLoading && !query.error ? (
        <ContentState.Empty
          title={t('videoStudio.empty')}
          description={t('videoStudio.emptyHint')}
        />
      ) : null}
      {query.isLoading || busy ? <ContentState.Loading /> : null}
      {query.error ? (
        <ContentState.Error
          title={t('library.loadFailed')}
          primaryAction={{ children: t('common.retry'), onPress: () => void query.refresh() }}
        />
      ) : null}
      {query.hasNext ? (
        <Button variant="ghost" loading={query.isLoadingMore} onPress={() => void query.loadNext()}>
          <Button.Label>{t('appSearch.loadMore')}</Button.Label>
        </Button>
      ) : null}
    </ScrollPage>
  );
}
