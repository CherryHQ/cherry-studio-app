import {
  BarChart,
  FullscreenContentViewer,
  LineChart,
  Typography,
} from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { formatSeriesAsCsv, formatSeriesAsMarkdownTable } from '@cherrystudio/ui/markdown';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { useFullscreenExportActions } from './useFullscreenExportActions';

type ChartFullscreenModalProps = {
  kind: 'BarChart' | 'LineChart';
  onClose: () => void;
  onSelectIndex: (index: number | undefined) => void;
  open: boolean;
  points: readonly { key: string; label: string; value: number }[];
  selectedIndex?: number;
  title: string;
};

/** Fullscreen pinch-zoom, landscape-capable viewer for GenerativeUI BarChart and LineChart. */
export function ChartFullscreenModal({
  kind,
  onClose,
  onSelectIndex,
  open,
  points,
  selectedIndex,
  title,
}: ChartFullscreenModalProps) {
  const { t } = useTranslation();
  const activePoint = points[selectedIndex ?? points.length - 1];
  const summary = activePoint ? `${activePoint.label} · ${activePoint.value}` : '';

  const headers = useMemo<readonly [string, string]>(
    () => [t('chat.fullscreen.chartLabelColumn'), title || t('chat.fullscreen.chartTitle')],
    [t, title],
  );
  const markdownText = useMemo(
    () => formatSeriesAsMarkdownTable(headers, points),
    [headers, points],
  );
  const csvText = useMemo(() => formatSeriesAsCsv(headers, points), [headers, points]);
  const shareFallbackText = useMemo(
    () => ({ filename: 'chart.csv', mediaType: 'text/csv', text: csvText }),
    [csvText],
  );
  const viewerProps = useFullscreenExportActions({
    csvText,
    filenameBase: 'chart',
    markdownText,
    shareFallbackText,
  });

  return (
    <FullscreenContentViewer
      {...viewerProps}
      interaction="zoom-pan"
      onClose={onClose}
      open={open}
      testID="chart-fullscreen-viewer"
      title={title || t('chat.fullscreen.chartTitle')}
    >
      <ContentStack gap="item" size="fullWidth">
        {kind === 'LineChart' ? (
          <LineChart accessibilityLabel={title} points={points} />
        ) : (
          <>
            {summary ? <Typography.Description>{summary}</Typography.Description> : null}
            <BarChart
              accessibilityLabel={title}
              accessibilityValueText={summary}
              formatTick={String}
              onSelectIndex={onSelectIndex}
              points={points}
              selectedIndex={selectedIndex}
              size="expanded"
            />
          </>
        )}
      </ContentStack>
    </FullscreenContentViewer>
  );
}
