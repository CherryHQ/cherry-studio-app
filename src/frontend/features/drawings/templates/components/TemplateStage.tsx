import { Gallery, type GalleryStageHandle } from '@cherrystudio/ui/components';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { useFocusedBackPress } from '@/frontend/appShell/navigation';
import { useComposerActions } from '@/frontend/components/Composer';

import type { PaintingTemplateOrigin } from '../../utils/paintingTemplateOrigin';
import {
  PAINTING_TEMPLATE_CATEGORIES,
  type PaintingTemplate,
  type PaintingTemplateCategory,
} from '../../utils/paintingTemplates';
import { TemplateUsePanel } from './TemplateUsePanel';

type Category = 'all' | PaintingTemplateCategory;

const categoryLabelKeys = {
  all: 'painting.templates.category.all',
  cute: 'painting.templates.category.cute',
  illustration: 'painting.templates.category.illustration',
  portrait: 'painting.templates.category.portrait',
  poster: 'painting.templates.category.poster',
  space: 'painting.templates.category.space',
} as const satisfies Record<Category, string>;

export function TemplateStage({
  initialTemplateId,
  onClose,
  origin,
  templates,
}: {
  initialTemplateId: string | undefined;
  onClose: () => void;
  origin: PaintingTemplateOrigin | undefined;
  templates: readonly PaintingTemplate[];
}) {
  const { t } = useTranslation();
  const stage = useRef<GalleryStageHandle>(null);
  const { clearAttachments } = useComposerActions();
  // A route pushed from the stage, such as provider setup, keeps back for itself.
  useFocusedBackPress(() => stage.current?.back());

  return (
    <Gallery.Stage
      ref={stage}
      items={templates}
      categories={(['all', ...PAINTING_TEMPLATE_CATEGORIES] as const).map((value) => ({
        value,
        label: t(categoryLabelKeys[value]),
        testID: `painting-template-category-${value}`,
      }))}
      initialId={initialTemplateId}
      origin={origin ? { ...origin, id: origin.templateId } : undefined}
      onClose={onClose}
      onExitPanel={clearAttachments}
      actionLabel={t('painting.templates.use')}
      backLabel={t('common.back')}
      actionTestID="painting-template-use"
      backTestID="painting-template-use-back"
      renderPanel={(item) => <TemplateUsePanel key={item.id} template={item} />}
    />
  );
}
