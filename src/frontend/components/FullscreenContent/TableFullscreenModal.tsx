import { FullscreenContentViewer, Typography } from '@cherrystudio/ui/components';
import { extractMarkdownTable, formatMarkdownTableAsCsv } from '@cherrystudio/ui/markdown';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { useFullscreenExportActions } from './useFullscreenExportActions';

type TableFullscreenModalProps = {
  markdown: string;
  onClose: () => void;
  open: boolean;
  title?: string;
};

/**
 * Fullscreen pinch-zoomable, 2D-pannable, landscape-capable viewer for Markdown GFM tables.
 * Supports Copy as Markdown, Copy as CSV, Save image, and Share.
 */
export function TableFullscreenModal({
  markdown,
  onClose,
  open,
  title,
}: TableFullscreenModalProps) {
  const { t } = useTranslation();
  const parsedTable = useMemo(() => extractMarkdownTable(markdown), [markdown]);
  const csvText = useMemo(
    () => (parsedTable ? formatMarkdownTableAsCsv(parsedTable) : undefined),
    [parsedTable],
  );
  const shareFallbackText = useMemo(
    () => ({
      filename: 'table.md',
      mediaType: 'text/markdown',
      text: markdown,
    }),
    [markdown],
  );

  const exportActions = useFullscreenExportActions({
    csvText,
    filenameBase: 'table',
    markdownText: markdown,
    shareFallbackText,
  });

  return (
    <FullscreenContentViewer
      captureRef={exportActions.stageRef}
      interaction="zoom-pan"
      isSavingImage={exportActions.isSavingImage}
      isSharing={exportActions.isSharing}
      labels={exportActions.labels}
      onClose={onClose}
      onCopyCsv={exportActions.onCopyCsv}
      onCopyMarkdown={exportActions.onCopyMarkdown}
      onSaveImage={exportActions.onSaveImage}
      onShare={exportActions.onShare}
      open={open}
      testID="table-fullscreen-viewer"
      title={title ?? t('chat.fullscreen.tableTitle')}
    >
      {parsedTable ? (
        <FullscreenContentViewer.Table
          alignments={parsedTable.alignments}
          headers={parsedTable.headers}
          rows={parsedTable.rows}
        />
      ) : (
        <Typography.Body>{markdown}</Typography.Body>
      )}
    </FullscreenContentViewer>
  );
}
