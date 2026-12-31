import {
  Button,
  ContentState,
  Gallery,
  Input,
  Tabs,
  type GalleryCardProps,
} from '@cherrystudio/ui/components';
import { PageContainer, Inline, ContentStack } from '@cherrystudio/ui/layout';
import { useIsFocused } from 'expo-router';
import { useDeferredValue, useState } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useWindowClass } from '@/frontend/appShell/layout';
import { useI18n } from '@/frontend/i18n';
import type { AssetKind } from '@/shared/data/types/videoBoard';

import { useAssetGallery } from '../../hooks/useAssetGallery';
import { useAssetImport } from '../../hooks/useAssetImport';
import type { StudioAsset } from '../../utils/assets';

export function AssetBrowser({
  onPreview,
  onChoose,
  filter: required,
  chooseLabel,
}: {
  onPreview(asset: StudioAsset): void;
  onChoose(asset: StudioAsset): void;
  chooseLabel: string;
  filter?: AssetKind;
}) {
  const { t, format } = useI18n();
  const focused = useIsFocused();
  const { bottom: bottomInset } = useSafeAreaInsets();
  const [source, setSource] = useState<'library' | 'history'>('library');
  const [filter, setFilter] = useState<AssetKind | 'all'>(required ?? 'all');
  const [search, setSearch] = useState('');
  const { items, posters, page } = useAssetGallery(source, filter, useDeferredValue(search));
  const { pick, busy } = useAssetImport((assets) => {
    if (assets.length === 1) onChoose(assets[0]);
    else {
      setSource('library');
      setSearch('');
      void page.refresh();
    }
  }, required);
  const windowClass = useWindowClass();
  const media = {
    audio: t('settings.provider.models.classification.audio'),
    image: t('library.filter.images'),
    video: t('settings.provider.models.classification.video'),
  };
  function card(item: (typeof items)[number]): GalleryCardProps {
    const uri = item.poster ?? posters.get(item.fileId);
    const choose = () => onChoose(item);
    return {
      active: focused,
      title: item.name,
      meta: [
        media[item.media],
        format.date(item.updatedAt, { month: 'short', day: 'numeric' }),
      ].join(' · '),
      cells: uri ? [{ kind: 'image', uri, key: item.fileId }] : [],
      moreCount: 0,
      menuLabel: t('common.more'),
      selectLabel: chooseLabel,
      onSelect: choose,
      onPress: () => (required ? choose() : onPreview(item)),
      items: [
        { id: 'add', label: chooseLabel, onPress: choose },
        { id: 'view', label: t('filePreview.openWith'), onPress: () => onPreview(item) },
      ],
    };
  }
  return (
    <Gallery
      title={source === 'library' ? t('videoStudio.local') : t('videoStudio.history')}
      keyExtractor={(item) => [item.creationId, item.fileId].join(':')}
      items={items}
      getCard={card}
      wide={windowClass === 'wide'}
      bottomInset={bottomInset}
      header={
        <PageContainer>
          <ContentStack gap="compact">
            {required ? (
              <Inline gap="compact" wrap>
                {required !== 'audio' ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy}
                    onPress={() => void pick('photos')}
                  >
                    <Button.Label>{t('settings.chatBackground.choose')}</Button.Label>
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onPress={() => void pick('files')}
                >
                  <Button.Label>{t('videoStudio.pickFiles')}</Button.Label>
                </Button>
              </Inline>
            ) : null}
            {required !== 'audio' ? (
              <Tabs
                value={source}
                onValueChange={(next) => {
                  setSource(next);
                  if (filter === 'audio') setFilter('all');
                }}
                items={[
                  { value: 'library', label: t('videoStudio.local') },
                  { value: 'history', label: t('videoStudio.history') },
                ]}
              />
            ) : null}
            {!required ? (
              <Tabs
                variant="pill"
                value={filter}
                onValueChange={setFilter}
                items={[
                  { value: 'all', label: t('library.filter.all') },
                  { value: 'video', label: media.video },
                  { value: 'image', label: media.image },
                  ...(source === 'library'
                    ? [{ value: 'audio' as const, label: media.audio }]
                    : []),
                ]}
              />
            ) : null}
            {source === 'library' ? (
              <Input
                accessibilityLabel={t('library.search')}
                placeholder={t('library.search')}
                value={search}
                onChangeText={setSearch}
              />
            ) : null}
          </ContentStack>
        </PageContainer>
      }
      loading={page.isLoading || page.isPlaceholderData}
      onEndReached={() => {
        if (!page.error && page.hasNext) void page.loadNext();
      }}
      loadingMoreLabel={page.isLoadingMore ? t('appSearch.loadMore') : undefined}
      error={
        page.error ? (
          <ContentState.Error
            title={t('library.loadFailed')}
            primaryAction={{ children: t('common.retry'), onPress: () => void page.refresh() }}
          />
        ) : undefined
      }
      empty={<ContentState.Empty title={t('library.empty')} />}
      testID="video-assets"
    />
  );
}
