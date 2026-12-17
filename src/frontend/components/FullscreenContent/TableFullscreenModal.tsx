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

/** Fullscreen pinch-zoom, 2D-pan, landscape-capable viewer for Markdown GFM tables. */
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
    () => ({ filename: 'table.md', mediaType: 'text/markdown', text: markdown }),
    [markdown],
  );
  const viewerProps = useFullscreenExportActions({
    csvText,
    filenameBase: 'table',
    markdownText: markdown,
    shareFallbackText,
  });

  return (
    <FullscreenContentViewer
      {...viewerProps}
      interaction="zoom-pan"
      onClose={onClose}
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
