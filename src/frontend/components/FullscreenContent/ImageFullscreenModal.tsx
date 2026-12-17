import { FullscreenContentViewer } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

import { useFullscreenExportActions } from './useFullscreenExportActions';

type ImageFullscreenModalProps = {
  onClose: () => void;
  open: boolean;
  source: string;
  title?: string;
};

/** Fullscreen pinch-zoom viewer for inline tool images without a managed FileEntry record. */
export function ImageFullscreenModal({ onClose, open, source, title }: ImageFullscreenModalProps) {
  const { t } = useTranslation();
  const viewerProps = useFullscreenExportActions({ filenameBase: 'tool-image' });
  const resolvedTitle = title ?? t('chat.fullscreen.imageTitle');

  return (
    <FullscreenContentViewer
      {...viewerProps}
      interaction="zoom-pan"
      onClose={onClose}
      open={open}
      testID="image-fullscreen-viewer"
      title={resolvedTitle}
    >
      <FullscreenContentViewer.Media accessibilityLabel={resolvedTitle} source={source} />
    </FullscreenContentViewer>
  );
}
