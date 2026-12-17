import CopyIcon from '@cherrystudio/app-icons/icons/copy';
import DownloadIcon from '@cherrystudio/app-icons/icons/download';
import ShareIcon from '@cherrystudio/app-icons/icons/share';
import { BottomSheet, Button, ReportStoryCard, Tabs, useToast } from '@cherrystudio/ui/components';
import { ContentStack, Inline, PageContainer } from '@cherrystudio/ui/layout';
import * as Clipboard from 'expo-clipboard';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useDocumentExport } from '@/frontend/appShell/sharing';
import {
  type FootprintReportDocument,
  type RedactedFootprintSummary,
  buildSkillReportPromptInput,
} from '@/shared/footprintReport';

import { buildFootprintExportDocument } from '../utils/footprintAdapter';

type ReportViewMode = 'story' | 'poster';

export function FootprintReportSheet({
  report,
  summary,
  onClose,
}: {
  report: FootprintReportDocument;
  summary: RedactedFootprintSummary;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const documentExport = useDocumentExport();
  const [viewMode, setViewMode] = useState<ReportViewMode>('story');
  const [slideIndex, setSlideIndex] = useState(0);
  const [isExporting, setIsExporting] = useState(false);

  const openExport = async (mode: 'poster' | 'share') => {
    if (isExporting) return;
    setIsExporting(true);
    try {
      const exportDoc = buildFootprintExportDocument(report, {
        highlightsHeading: t('aiUsage.footprint.exportHighlights'),
        reflectionHeading: t('aiUsage.footprint.exportReflection'),
        nextStepLabel: t('aiUsage.footprint.exportNextStep'),
      });
      await documentExport.open({
        input: { kind: 'document', document: exportDoc },
        initialFormat: 'image',
        allowedFormats: mode === 'poster' ? ['image'] : ['image', 'html', 'markdown'],
      });
    } finally {
      setIsExporting(false);
    }
  };

  const copySkillPrompt = async () => {
    await Clipboard.setStringAsync(buildSkillReportPromptInput(summary));
    toast.show({
      label: t('aiUsage.footprint.promptCopiedToast'),
      variant: 'success',
    });
  };

  return (
    <BottomSheet
      open
      onClose={onClose}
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
              disabled={isExporting}
              haptic="light"
              icon={<DownloadIcon />}
              loading={isExporting}
              onPress={() => void openExport('poster')}
              size="lg"
              testID="footprint-save-poster-button"
            >
              {t('aiUsage.footprint.saveSharePoster')}
            </Button>
          </ContentStack>
          <Button
            accessibilityLabel={t('aiUsage.footprint.shareReport')}
            disabled={isExporting}
            haptic="selection"
            icon={<ShareIcon />}
            onPress={() => void openExport('share')}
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
              eyebrow={`${t('aiUsage.footprint.coverEyebrow')} · ${report.periodLabel}`}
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
