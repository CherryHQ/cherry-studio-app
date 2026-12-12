import { BackgroundPressExclusion, Image, TactilePressable } from '@cherrystudio/ui/components';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';

import { openExternalUrl } from '@/frontend/utils/openExternalUrl';

import { getFaviconUrls, type WebSource } from './webSource';

type WebSourceCardProps = {
  source: WebSource;
};

export function WebSourceCard({ source }: WebSourceCardProps) {
  const { t } = useTranslation();
  const citationNumber = source.citationNumber;
  const openLabel = t('chat.webSearch.openResult', {
    domain: source.siteName,
    title: source.title ?? source.siteName,
  });
  const accessibilityLabel = citationNumber
    ? `${t('chat.sources.title')} ${citationNumber}. ${openLabel}`
    : openLabel;

  return (
    <BackgroundPressExclusion>
      <TactilePressable
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="link"
        className="rounded-2xl border-continuous bg-background-subtle active:bg-secondary-active"
        contentClassName="gap-2.5 px-3 py-4"
        onPress={() => void openExternalUrl(source.url)}
      >
        <View className="flex-row items-center gap-1.5">
          <WebSourceFavicon key={source.url} source={source} />
          <Text
            className="min-w-0 flex-1 font-medium text-muted-foreground text-xs"
            numberOfLines={1}
          >
            {source.siteName}
          </Text>
          {source.publishedDate ? (
            <Text className="shrink-0 text-muted-foreground text-xs">{source.publishedDate}</Text>
          ) : null}
        </View>
        <View className="gap-1">
          {source.title ? (
            <Text className="font-medium text-foreground text-sm" numberOfLines={2}>
              {source.title}
            </Text>
          ) : null}
          {source.content ? (
            <Text className="text-muted-foreground text-xs" numberOfLines={3}>
              {source.content}
            </Text>
          ) : null}
        </View>
      </TactilePressable>
    </BackgroundPressExclusion>
  );
}

type FaviconStatus = 'failed' | 'loaded' | 'loading';

export function WebSourceFavicon({ source }: { source: WebSource }) {
  const faviconUrls = getFaviconUrls(source);
  const [sourceIndex, setSourceIndex] = useState(0);
  const [status, setStatus] = useState<FaviconStatus>(
    faviconUrls.length > 0 ? 'loading' : 'failed',
  );
  const faviconUrl = faviconUrls[sourceIndex];
  const fallbackInitial = source.siteName.charAt(0).toUpperCase() || '?';

  const handleError = () => {
    if (sourceIndex < faviconUrls.length - 1) {
      setSourceIndex(sourceIndex + 1);
      setStatus('loading');
      return;
    }

    setStatus('failed');
  };

  return (
    <View
      accessibilityElementsHidden
      // Favicons are site artwork drawn for light pages; a dark mark on the dark theme fill vanishes.
      className={`relative size-5 shrink-0 items-center justify-center overflow-hidden rounded-full border border-border border-continuous ${
        status === 'loaded' ? 'bg-constant-white' : 'bg-secondary'
      }`}
      importantForAccessibility="no-hide-descendants"
    >
      {status !== 'loaded' ? (
        <Text className="font-semibold text-foreground-tertiary text-xs">{fallbackInitial}</Text>
      ) : null}
      {faviconUrl && status !== 'failed' ? (
        <Image
          accessible={false}
          cachePolicy="memory-disk"
          contentFit="contain"
          onDisplay={() => setStatus('loaded')}
          onError={handleError}
          recyclingKey={faviconUrl}
          source={{ uri: faviconUrl }}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
    </View>
  );
}
