import { Button, ContentState, Section } from '@cherrystudio/ui/components';
import { ScrollPage } from '@cherrystudio/ui/layout';

import { useInfiniteQuery } from '@/frontend/data';
import { useI18n } from '@/frontend/i18n';

/** A receipt survives job retention and can still explain a permanently removed file. */
export function VideoHistory({ onOpen }: { onOpen(id: string): void }) {
  const { t, format } = useI18n();
  const history = useInfiniteQuery('/creations', { query: { kind: 'video' } });
  const records = history.pages.flatMap((page) => page.items);
  return (
    <ScrollPage gap="group" testID="video-history">
      {records.length ? (
        <Section>
          {records.map((item) => (
            <Section.Item
              key={item.id}
              label={item.prompt || item.modelId || item.providerId}
              description={[
                !item.files.output.length ? t('filePreview.unavailable') : undefined,
                item.modelId ?? item.providerId,
                format.dateTime(new Date(item.createdAt)),
              ]
                .filter(Boolean)
                .join(' · ')}
              onPress={() => onOpen(item.id)}
              showChevron
            />
          ))}
        </Section>
      ) : !history.isLoading && !history.error ? (
        <ContentState.Empty title={t('videoStudio.noHistory')} />
      ) : null}
      {history.isLoading ? <ContentState.Loading /> : null}
      {history.error ? (
        <ContentState.Error
          title={t('library.loadFailed')}
          primaryAction={{ children: t('common.retry'), onPress: () => void history.refresh() }}
        />
      ) : null}
      {history.hasNext ? (
        <Button
          variant="ghost"
          loading={history.isLoadingMore}
          onPress={() => void history.loadNext()}
        >
          <Button.Label>{t('appSearch.loadMore')}</Button.Label>
        </Button>
      ) : null}
    </ScrollPage>
  );
}
