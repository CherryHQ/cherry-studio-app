import { ContentState, Gallery, type GalleryOrigin } from '@cherrystudio/ui/components';
import { useRouter } from 'expo-router';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { isAcross, useFoldRegion, useWindowClass } from '@/frontend/appShell/layout';

import { usePaintingTemplates } from '../hooks/usePaintingTemplates';
import { setPaintingTemplateOrigin } from '../utils/paintingTemplateOrigin';

/** One compact row of templates; a card or "All" opens the template stage. */
export function PaintingTemplateStrip() {
  const { t } = useTranslation();
  const router = useRouter();
  const windowClass = useWindowClass();
  const fold = useFoldRegion();
  const isWideUnfolded = windowClass === 'wide' && !(fold && !isAcross(fold));
  const templates = usePaintingTemplates();
  const openStage = useCallback(
    (templateId?: string, origin?: GalleryOrigin) => {
      setPaintingTemplateOrigin(templateId && origin ? { ...origin, templateId } : undefined);
      router.push({ params: templateId ? { templateId } : {}, pathname: '/drawings/templates' });
    },
    [router],
  );
  return (
    <Gallery.Strip
      title={t('painting.templates.title')}
      action={{
        label: t('painting.templates.all'),
        onPress: () => openStage(),
        testID: 'painting-templates-all',
      }}
      wide={isWideUnfolded}
      items={templates.data}
      onOpen={openStage}
      getLabel={(item) => t('painting.templates.item', { title: item.title })}
      getTestID={(item) => `painting-template-${item.id}`}
      testID="painting-template-strip"
      loadingLabel={templates.isPending ? t('painting.templates.loading') : undefined}
      error={
        <ContentState.Error
          primaryAction={{ children: t('common.retry'), onPress: () => void templates.refetch() }}
          title={t('painting.templates.loadFailed')}
        />
      }
    />
  );
}
