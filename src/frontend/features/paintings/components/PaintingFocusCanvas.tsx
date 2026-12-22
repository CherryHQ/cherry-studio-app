import { AnnotatedImage } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

import { isSvgMediaType } from '@/shared/utils/imageFileTypes';

import type { PaintingAnnotation } from '../utils/paintingAnnotations';

type PaintingFocusCanvasProps = {
  accessibilityLabel: string;
  annotations: readonly PaintingAnnotation[];
  canAnnotate: boolean;
  imageCount: number;
  mediaType: string;
  onAddAnnotation: (x: number, y: number) => void;
  onRemoveAnnotation: (id: number) => void;
  onSelectAnnotation: (id: number) => void;
  onSwipe: (direction: 1 | -1) => void;
  selectedAnnotationId: number | null;
  uri: string;
};

/** Keep notes and image identity in the editor. The viewport only receives display coordinates. */
export function PaintingFocusCanvas({ mediaType, ...props }: PaintingFocusCanvasProps) {
  const { t } = useTranslation();
  const dynamic =
    mediaType.split(';')[0].trim().toLowerCase() === 'image/gif' || isSvgMediaType(mediaType);
  return (
    <AnnotatedImage
      {...props}
      decode={dynamic ? 'native' : 'screen'}
      annotationLabel={(number) => t('painting.editor.annotation', { number })}
      annotationHint={t('painting.focus.annotationHint')}
      unavailableLabel={t('painting.focus.imageUnavailable')}
    />
  );
}
