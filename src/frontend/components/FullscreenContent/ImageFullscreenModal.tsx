import { FullscreenContentViewer } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

import { useFullscreenExportActions } from './useFullscreenExportActions';

type ImageFullscreenModalProps = {
  onClose: () => void;
  open: boolean;
  source: string;
  title?: string;
};

/**
 * Fullscreen pinch-zoom viewer for inline tool images (such as base64 MCP image blocks) that do
 * not have a managed FileEntry record for the route-based FileImageViewer.
 */
export function ImageFullscreenModal({ onClose, open, source, title }: ImageFullscreenModalProps) {
  const { t } = useTranslation();
  const exportActions = useFullscreenExportActions({
    filenameBase: 'tool-image',
  });
  const resolvedTitle = title ?? t('chat.fullscreen.imageTitle');

  return (
    <FullscreenContentViewer
      captureRef={exportActions.stageRef}
      interaction="zoom-pan"
      isSavingImage={exportActions.isSavingImage}
      isSharing={exportActions.isSharing}
      labels={exportActions.labels}
      onClose={onClose}
      onSaveImage={exportActions.onSaveImage}
      onShare={exportActions.onShare}
      open={open}
      testID="image-fullscreen-viewer"
      title={resolvedTitle}
    >
      <FullscreenContentViewer.Media accessibilityLabel={resolvedTitle} source={source} />
    </FullscreenContentViewer>
  );
}
