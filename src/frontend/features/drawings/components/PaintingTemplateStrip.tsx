import {
  ContentState,
  Image,
  Spinner,
  TactilePressable,
  Typography,
} from '@cherrystudio/ui/components';
import { layoutSpacing, ContentStack } from '@cherrystudio/ui/layout';
import { LegendList } from '@legendapp/list/react-native';
import { useRouter } from 'expo-router';
import { useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { View, type ViewInstance } from 'react-native';

import { isAcross, useFoldRegion, useWindowClass } from '@/frontend/appShell/layout';

import { usePaintingTemplates } from '../hooks/usePaintingTemplates';
import { setPaintingTemplateOrigin } from '../utils/paintingTemplateOrigin';
import type { PaintingTemplate } from '../utils/paintingTemplates';
import { GallerySectionHeader } from './GallerySectionHeader';

const contentContainerStyle = { paddingHorizontal: layoutSpacing.pageGutter };

function TemplateSeparator() {
  return <View className="w-2" />;
}

function templateKey(template: PaintingTemplate) {
  return template.id;
}

/** One compact row of templates; a card or "All" opens the template stage. */
export function PaintingTemplateStrip() {
  const { t } = useTranslation();
  const router = useRouter();
  const windowClass = useWindowClass();
  const fold = useFoldRegion();
  const isWideUnfolded = windowClass === 'wide' && !(fold && !isAcross(fold));
  const cardWidth = isWideUnfolded ? 132 : 100;
  const cardHeight = isWideUnfolded ? 176 : 134;
  const templates = usePaintingTemplates();
  const openStage = useCallback(
    (templateId?: string) =>
      router.push({ params: templateId ? { templateId } : {}, pathname: '/drawings/templates' }),
    [router],
  );

  return (
    <ContentStack gap="item">
      <GallerySectionHeader
        action={{
          label: t('painting.templates.all'),
          onPress: () => openStage(),
          testID: 'painting-templates-all',
        }}
        title={t('painting.templates.title')}
      />
      {templates.data ? (
        <LegendList
          contentContainerStyle={contentContainerStyle}
          data={templates.data}
          estimatedItemSize={cardWidth}
          extraData={cardWidth}
          horizontal
          ItemSeparatorComponent={TemplateSeparator}
          keyExtractor={templateKey}
          recycleItems={false}
          renderItem={({ item }) => (
            <TemplateCard
              cardHeight={cardHeight}
              cardWidth={cardWidth}
              onOpen={openStage}
              template={item}
            />
          )}
          showsHorizontalScrollIndicator={false}
          testID="painting-template-strip"
        />
      ) : templates.isPending ? (
        <View className="items-center justify-center" style={{ height: cardHeight }}>
          <Spinner
            accessibilityLabel={t('painting.templates.loading')}
            accessibilityRole="progressbar"
          />
        </View>
      ) : (
        <View className="px-4 py-2">
          <ContentState.Error
            primaryAction={{ children: t('common.retry'), onPress: () => void templates.refetch() }}
            title={t('painting.templates.loadFailed')}
          />
        </View>
      )}
    </ContentStack>
  );
}

function TemplateCard({
  cardHeight,
  cardWidth,
  onOpen,
  template,
}: {
  cardHeight: number;
  cardWidth: number;
  onOpen: (templateId: string) => void;
  template: PaintingTemplate;
}) {
  const { t } = useTranslation();
  const imageRef = useRef<ViewInstance>(null);
  const open = () => {
    const image = imageRef.current;
    if (!image) {
      onOpen(template.id);
      return;
    }
    // The stage grows the card out of where it sits now.
    image.measureInWindow((x, y, width, height) => {
      setPaintingTemplateOrigin({ height, templateId: template.id, width, x, y });
      onOpen(template.id);
    });
  };

  return (
    <TactilePressable
      accessibilityLabel={t('painting.templates.item', { title: template.title })}
      accessibilityRole="button"
      className="active:opacity-75"
      contentClassName="gap-1.5"
      onPress={open}
      style={{ width: cardWidth }}
      testID={`painting-template-${template.id}`}
    >
      <View
        className="overflow-hidden rounded-xl border border-border-subtle bg-secondary"
        ref={imageRef}
        style={{ height: cardHeight }}
      >
        <Image
          cachePolicy="memory-disk"
          contentFit="cover"
          source={template.preview}
          className="size-full"
        />
      </View>
      <Typography.Compact emphasis="medium" numberOfLines={1}>
        {template.title}
      </Typography.Compact>
    </TactilePressable>
  );
}
