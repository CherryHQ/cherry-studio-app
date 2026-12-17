import CopyIcon from '@cherrystudio/app-icons/icons/copy';
import DownloadIcon from '@cherrystudio/app-icons/icons/download';
import ShareIcon from '@cherrystudio/app-icons/icons/share';
import { BottomSheet, Button, ReportStoryCard, Tabs, useToast } from '@cherrystudio/ui/components';
import { ContentStack, Inline, PageContainer } from '@cherrystudio/ui/layout';
import * as Clipboard from 'expo-clipboard';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  type FootprintReportDocument,
  type RedactedFootprintSummary,
  buildSkillReportPromptInput,
} from '@/shared/footprintReport';

type ReportViewMode = 'story' | 'poster';
export type FootprintReportExportMode = 'poster' | 'share';

export function FootprintReportSheet({
  report,
  summary,
  onClosed,
  onExport,
}: {
  report: FootprintReportDocument;
  summary: RedactedFootprintSummary;
  onClosed: () => void;
  onExport: (mode: FootprintReportExportMode, report: FootprintReportDocument) => void;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [isOpen, setIsOpen] = useState(true);
  const [viewMode, setViewMode] = useState<ReportViewMode>('story');
  const [slideIndex, setSlideIndex] = useState(0);
  const pendingExportRef = useRef<FootprintReportExportMode | undefined>(undefined);

  const handleClose = () => setIsOpen(false);
  const handleRequestExport = (mode: FootprintReportExportMode) => {
    if (!isOpen) return;
    pendingExportRef.current = mode;
    setIsOpen(false);
  };
  const handleClosed = () => {
    const mode = pendingExportRef.current;
    pendingExportRef.current = undefined;
    onClosed();
    if (mode) onExport(mode, report);
  };

  const copySkillPrompt = async () => {
    try {
      await Clipboard.setStringAsync(buildSkillReportPromptInput(summary));
      toast.show({
        label: t('aiUsage.footprint.promptCopiedToast'),
        variant: 'success',
      });
    } catch {
      toast.show({
        label: t('documentExport.errors.storage-failed'),
        variant: 'danger',
      });
    }
  };

  return (
    <BottomSheet
      open={isOpen}
      onClose={handleClose}
      onClosed={handleClosed}
      size="large"
      title={t('aiUsage.footprint.reportSheetTitle')}
      headerAction={
        <Button
          accessibilityLabel={t('aiUsage.footprint.copySkillPrompt')}
          icon={<CopyIcon />}
          onPress={() => void copySkillPrompt()}
          size="sm"
          variant="ghost"
          testID="footprint-copy-skill-prompt"
        >
          {t('aiUsage.footprint.copySkillPrompt')}
        </Button>
      }
      footer={
        <Inline gap="item">
          <ContentStack size="remaining">
            <Button
              disabled={!isOpen}
              haptic="light"
              icon={<DownloadIcon />}
              onPress={() => handleRequestExport('poster')}
              size="lg"
              testID="footprint-save-poster-button"
            >
              {t('aiUsage.footprint.saveSharePoster')}
            </Button>
          </ContentStack>
          <Button
            accessibilityLabel={t('aiUsage.footprint.shareReport')}
            disabled={!isOpen}
            haptic="selection"
            icon={<ShareIcon />}
            onPress={() => handleRequestExport('share')}
            size="lg"
            variant="secondary"
            testID="footprint-share-report-button"
          >
            {t('aiUsage.footprint.shareReport')}
          </Button>
        </Inline>
      }
    >
      <PageContainer flex gutter="default">
        <ContentStack gap="group" size="fill">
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
      </PageContainer>
    </BottomSheet>
  );
}
