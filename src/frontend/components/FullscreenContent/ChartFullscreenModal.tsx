import {
  BarChart,
  FullscreenContentViewer,
  LineChart,
  Typography,
} from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { formatSeriesAsCsv, formatSeriesAsMarkdownTable } from '@cherrystudio/ui/markdown';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useFullscreenExportActions } from './useFullscreenExportActions';

export type FullscreenChartPoint = {
  key: string;
  label: string;
  value: number;
};

type ChartFullscreenModalProps = {
  kind: 'BarChart' | 'LineChart';
  onClose: () => void;
  open: boolean;
  points: readonly FullscreenChartPoint[];
  title: string;
};

/**
 * Fullscreen pinch-zoomable, landscape-capable viewer for GenerativeUI BarChart and LineChart
 * outputs with Markdown/CSV data export, Save image, and Share.
 */
export function ChartFullscreenModal({
  kind,
  onClose,
  open,
  points,
  title,
}: ChartFullscreenModalProps) {
  const { t } = useTranslation();
  const [selectedIndex, setSelectedIndex] = useState<number>();
  const validIndex =
    selectedIndex !== undefined && selectedIndex < points.length ? selectedIndex : undefined;
  const activePoint = points[validIndex ?? points.length - 1];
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
    () => ({
      filename: 'chart.csv',
      mediaType: 'text/csv',
      text: csvText,
    }),
    [csvText],
  );

  const exportActions = useFullscreenExportActions({
    csvText,
    filenameBase: 'chart',
    markdownText,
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
              onSelectIndex={setSelectedIndex}
              points={points}
              selectedIndex={validIndex}
              size="expanded"
            />
          </>
        )}
      </ContentStack>
    </FullscreenContentViewer>
  );
}
