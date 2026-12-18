import DownloadIcon from '@cherrystudio/app-icons/icons/download';
import ShareIcon from '@cherrystudio/app-icons/icons/share';
import {
  BottomSheet,
  Button,
  ContentState,
  ReportStoryCard,
  Tabs,
} from '@cherrystudio/ui/components';
import { ContentStack, Inline, PageContainer } from '@cherrystudio/ui/layout';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { FootprintReportDocument } from '@/shared/footprintReport';

type ReportViewMode = 'story' | 'poster';
export type FootprintReportExportMode = 'poster' | 'share';

export function FootprintReportSheet({
  report,
  hasError,
  onGenerate,
  onRetry,
  onClosed,
  onExport,
}: {
  report?: FootprintReportDocument;
  hasError: boolean;
  onGenerate?: () => void;
  onRetry: () => void;
  onClosed: () => void;
  onExport: (mode: FootprintReportExportMode, report: FootprintReportDocument) => void;
}) {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(true);
  const [viewMode, setViewMode] = useState<ReportViewMode>('story');
  const [slideIndex, setSlideIndex] = useState(0);
  const pendingAction = useRef<FootprintReportExportMode | 'generate' | undefined>(undefined);

  const handleClose = () => setIsOpen(false);
  const handleAction = (action: FootprintReportExportMode | 'generate') => {
    if (!isOpen || !report || pendingAction.current) return;
    pendingAction.current = action;
    setIsOpen(false);
  };
  const handleClosed = () => {
    const action = pendingAction.current;
    pendingAction.current = undefined;
    onClosed();
    if (!action || !report) return;
    if (action === 'generate') onGenerate?.();
    else onExport(action, report);
  };

  return (
    <BottomSheet
      open={isOpen}
      onClose={handleClose}
      onClosed={handleClosed}
      size="large"
      title={t('aiUsage.footprint.reportSheetTitle')}
      footer={
        <ContentStack gap="item">
          <Button
            disabled={!isOpen || !report || !onGenerate}
            onPress={() => handleAction('generate')}
            shape="pill"
            size="lg"
            testID="footprint-generate-ai-button"
          >
            {t('aiUsage.footprint.generateWithAi')}
          </Button>
          <Inline gap="item">
            <ContentStack size="remaining">
              <Button
                disabled={!isOpen || !report}
                haptic="light"
                icon={<DownloadIcon />}
                variant="secondary"
                onPress={() => handleAction('poster')}
                shape="pill"
                size="lg"
                testID="footprint-save-poster-button"
              >
                {t('aiUsage.footprint.saveSharePoster')}
              </Button>
            </ContentStack>
            <Button
              accessibilityLabel={t('aiUsage.footprint.shareReport')}
              disabled={!isOpen || !report}
              haptic="selection"
              icon={<ShareIcon />}
              onPress={() => handleAction('share')}
              shape="pill"
              size="lg"
              variant="secondary"
              testID="footprint-share-report-button"
            >
              {t('aiUsage.footprint.shareReport')}
            </Button>
          </Inline>
        </ContentStack>
      }
    >
      <PageContainer flex gutter="default">
        {hasError ? (
          <ContentState.Error
            title={t('aiUsage.loadError')}
            primaryAction={{ children: t('aiUsage.retry'), onPress: onRetry }}
          />
        ) : !report ? (
          <ContentState.Loading title={t('aiUsage.loading')} />
        ) : (
          <ContentStack gap="item" size="viewport">
            <Tabs
              accessibilityLabel={t('aiUsage.footprint.reportSheetTitle')}
              items={[
                {
                  value: 'story',
                  label: t('aiUsage.footprint.viewModeStory'),
                  testID: 'footprint-mode-story',
                },
                {
                  value: 'poster',
                  label: t('aiUsage.footprint.viewModePoster'),
                  testID: 'footprint-mode-poster',
                },
              ]}
              onValueChange={(next) => setViewMode(next)}
              testID="footprint-report-view-mode"
              value={viewMode}
              variant="segmented"
            />
            {viewMode === 'story' ? (
              <ReportStoryCard
                index={slideIndex}
                labels={{
                  previous: t('sharing.previous'),
                  next: t('sharing.next'),
                  page: (page, total) => t('documentExport.page', { page, total }),
                }}
                onIndexChange={setSlideIndex}
                slides={report.slides}
                testID="footprint-story-deck"
              />
            ) : (
              <ReportStoryCard.Poster
                dateRange={report.dateRangeLabel}
                eyebrow={t('aiUsage.footprint.posterEyebrow', { period: report.periodLabel })}
                footnote={t('aiUsage.footprint.privacyFootnote')}
                heroStats={report.heroStats}
                personaBadge={report.personaBadge}
                slides={report.slides}
                subtitle={report.subtitle}
                testID="footprint-poster-preview"
                title={report.title}
              />
            )}
          </ContentStack>
        )}
      </PageContainer>
    </BottomSheet>
  );
}
