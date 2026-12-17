import { useExportAppearance } from '@cherrystudio/ui/layout';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { useExportWatermark } from '@/frontend/appShell/fileExport';
import { IMAGE_LAYOUT_WIDTH } from '@/frontend/appShell/sharing/preview';
import { usePreference } from '@/frontend/data';
import type { ExportPresentation } from '@/shared/contracts/documentExport';
import type { ExportWatermarkStyle } from '@/shared/contracts/fileExport';

export function useExportPresentation(
  watermark: ExportWatermarkStyle,
  isImage: boolean,
  isMessageCard: boolean,
) {
  const { t } = useTranslation();
  const label = t('documentExport.document');
  const excerptLabel = t('sharing.imageExcerpt');
  const [fontStep] = usePreference('ui.font_size_step');
  const { colorScheme, width, typography, colors } = useExportAppearance({
    fontStep,
    imageWidth: isImage ? IMAGE_LAYOUT_WIDTH : undefined,
    isMessageCard,
  });
  const createWatermark = useExportWatermark(
    watermark,
    isImage && isMessageCard ? 'card' : 'white',
  );
  return useMemo<ExportPresentation>(
    () => ({
      colorScheme,
      width,
      typography,
      watermark: createWatermark(),
      imageFrame: isImage
        ? {
            background: colors.background,
            label,
            layout: isMessageCard ? 'single' : 'pages',
            excerptLabel,
          }
        : undefined,
      colors,
    }),
    [
      colorScheme,
      width,
      typography,
      colors,
      createWatermark,
      excerptLabel,
      isImage,
      isMessageCard,
      label,
    ],
  );
}
