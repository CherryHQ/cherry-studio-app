import { useWatermarkAppearance } from '@cherrystudio/ui/layout';
import { useCallback } from 'react';

import { useI18n } from '@/frontend/i18n';
import type { ExportWatermark, ExportWatermarkStyle } from '@/shared/contracts/fileExport';

import { EXPORT_BRAND, EXPORT_BRAND_LOGOS } from './exportBrand';
import { useExportWatermarkStyle } from './useExportWatermarkStyle';

export function useExportWatermark(
  style?: ExportWatermarkStyle,
  surface: 'white' | 'card' = 'white',
) {
  const resolvedStyle = useExportWatermarkStyle(style);
  const { t } = useI18n();
  const { background, foreground, brandColor, logoTheme } = useWatermarkAppearance(surface);
  const logoDataUrl = EXPORT_BRAND_LOGOS[logoTheme];
  // Document capture observes this value; unrelated screen renders must not restart it.
  return useCallback((): ExportWatermark => {
    switch (resolvedStyle) {
      case 'none':
        return { kind: 'none' };
      case 'cherry':
        return {
          kind: 'cherry',
          signature: {
            ...EXPORT_BRAND,
            logoDataUrl,
            background,
            foreground,
            brandColor,
            downloadLabel: t(
              surface === 'card'
                ? 'fileExport.watermark.scanToDownload'
                : 'fileExport.watermark.download',
            ),
            downloadLinkLabel: t('fileExport.watermark.downloadLink'),
          },
        };
    }
  }, [resolvedStyle, background, foreground, brandColor, logoDataUrl, surface, t]);
}
