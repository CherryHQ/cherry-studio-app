import SparklesIcon from '@cherrystudio/app-icons/icons/sparkles';
import {
  ActivityHeatmap,
  type ActivityHeatmapCellItem,
  Analytics,
  Button,
  ContentState,
  Tabs,
  useToast,
} from '@cherrystudio/ui/components';
import { useHeaderInset } from '@cherrystudio/ui/layout';
import { useRouter } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { RouteHeader } from '@/frontend/appShell/header';
import { useDocumentExport } from '@/frontend/appShell/sharing';
import { useQuery } from '@/frontend/data';
import { formatCompactNumber } from '@/frontend/utils/compactNumber';
import { DocumentExportError } from '@/shared/contracts/documentExport';
import {
  type FootprintPeriod,
  type FootprintReportDocument,
  aggregateFootprintPeriod,
  buildActivityHeatmap,
  generateDeterministicFootprintReport,
  parseLocalDateKey,
  resolvePeriodWindow,
} from '@/shared/footprintReport';

import {
  type FootprintReportExportMode,
  FootprintReportSheet,
} from './components/FootprintReportSheet';
import { customUsageRange, formatUsageNumber } from './utils/aiUsageAnalytics';
import { buildAiUsageRecordsRouteParams } from './utils/aiUsageRecordsRouteParams';
import {
  adaptStatsBucketsToRankings,
  adaptTimelineBucketsToDailyRecords,
  adaptUsageEntriesToSamples,
  buildFootprintExportDocument,
  buildReportCopyPack,
  localizeHeatmapWeeks,
  localizedWeekdayLabels,
  trailingYearWindow,
} from './utils/footprintAdapter';

/**
 * Footprint & AI Report Center — primary landing experience for `/home/ai-usage`.
 * Leads with personal rhythm and shareable editorial recaps while keeping raw token/cost
 * auditing tucked into `/home/ai-usage-details`.
 */
export function AiUsageScreen() {
  const { i18n, t } = useTranslation();
  const locale = i18n.resolvedLanguage ?? i18n.language;
  const router = useRouter();
  const { toast } = useToast();
  const documentExport = useDocumentExport();
  const contentTopInset = useHeaderInset(useHeaderHeight());

  const [referenceDate, setReferenceDate] = useState(() => new Date());
  const [reportPeriod, setReportPeriod] = useState<FootprintPeriod>('weekly');
  const [selectedCell, setSelectedCell] = useState<ActivityHeatmapCellItem>();
  const [reportSheetOpen, setReportSheetOpen] = useState(false);
  const isExportingRef = useRef(false);

  const yearWindow = trailingYearWindow(referenceDate);
  const periodWindow = resolvePeriodWindow(reportPeriod, referenceDate);

  const timelineQuery = useQuery('/ai-usage-records/timeline', {
    query: {
      from: yearWindow.from,
      to: yearWindow.to,
      metric: 'requests',
      limit: 50,
    },
  });
  const allTimeQuery = useQuery('/ai-usage-records/analytics', {
    query: {
      from: 0,
      to: yearWindow.to,
      groupBy: 'model',
      metric: 'requests',
      limit: 1,
    },
  });
  const periodModelQuery = useQuery('/ai-usage-records/analytics', {
    query: {
      from: periodWindow.fromMs,
      to: periodWindow.toMs,
      groupBy: 'model',
      metric: 'requests',
      limit: 10,
    },
  });
  const periodSourceQuery = useQuery('/ai-usage-records/analytics', {
    query: {
      from: periodWindow.fromMs,
      to: periodWindow.toMs,
      groupBy: 'source',
      metric: 'requests',
      limit: 10,
    },
  });
  const periodRecordsQuery = useQuery('/ai-usage-records', {
    query: {
      from: periodWindow.fromMs,
      to: periodWindow.toMs,
      limit: 200,
      sortBy: 'createdAt',
      sortOrder: 'desc',
    },
  });

  const isLoading = timelineQuery.isLoading && !timelineQuery.data;
  const isRefreshing =
    timelineQuery.isRefreshing ||
    allTimeQuery.isRefreshing ||
    periodModelQuery.isRefreshing ||
    periodSourceQuery.isRefreshing ||
    periodRecordsQuery.isRefreshing;
  const hasError = timelineQuery.isError && !timelineQuery.data;

  const refresh = () => {
    setReferenceDate(new Date());
    void Promise.all([
      timelineQuery.refetch(),
      allTimeQuery.refetch(),
      periodModelQuery.refetch(),
      periodSourceQuery.refetch(),
      periodRecordsQuery.refetch(),
    ]);
  };

  const dailyRecords = adaptTimelineBucketsToDailyRecords(timelineQuery.data?.buckets ?? []);
  const firstRecordAt = allTimeQuery.data?.firstRecordAt ?? null;
  const heatmapModel = buildActivityHeatmap({
    dailyRecords,
    referenceDate,
    firstRecordAt,
    spanDays: 365,
  });

  const copyPack = buildReportCopyPack(t);
  const periodSummary = aggregateFootprintPeriod({
    period: reportPeriod,
    referenceDate,
    locale,
    firstRecordAt,
    dailyRecords,
    agentRankings: adaptStatsBucketsToRankings(periodSourceQuery.data?.stats.buckets ?? []),
    modelRankings: adaptStatsBucketsToRankings(periodModelQuery.data?.stats.buckets ?? []),
    invocationSamples: adaptUsageEntriesToSamples(periodRecordsQuery.data?.items ?? []),
    totalImages: periodModelQuery.data?.composition.imageCount ?? 0,
  });
  const activeReport = generateDeterministicFootprintReport(periodSummary, copyPack, referenceDate);

  const heatmapWeeks = localizeHeatmapWeeks(heatmapModel, locale);
  const weekdayLabels = localizedWeekdayLabels(locale);
  const dayDateFormatter = new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });

  const formatCellDate = (dateKey: string) => {
    const parsed = parseLocalDateKey(dateKey);
    return parsed ? dayDateFormatter.format(parsed) : dateKey;
  };

  const openDayRecords = (dateKey: string) => {
    const dayRange = customUsageRange(dateKey, dateKey);
    if (!dayRange) return;
    router.push({
      pathname: '/home/ai-usage-records',
      params: buildAiUsageRecordsRouteParams({
        range: dayRange,
        filters: {},
        scopeLabel: formatCellDate(dateKey),
      }),
    });
  };

  const topPartnerTitle =
    periodSummary.favoriteAgent?.name ??
    periodSummary.favoriteModel?.name ??
    t('aiUsage.footprint.favoritePartnerEmpty');
  const topPartnerDetail = periodSummary.favoriteAgent
    ? periodSummary.favoriteModel
      ? t('aiUsage.footprint.favoritePartnerShare', {
          share: periodSummary.favoriteAgent.sharePercent,
          model: periodSummary.favoriteModel.name,
        })
      : t('aiUsage.footprint.favoritePartnerShareOnly', {
          share: periodSummary.favoriteAgent.sharePercent,
        })
    : periodSummary.favoriteModel
      ? t('aiUsage.footprint.favoritePartnerShareOnly', {
          share: periodSummary.favoriteModel.sharePercent,
        })
      : t('aiUsage.footprint.quietPeriodSubtitle');

  const rhythmDetail = periodSummary.rhythm.peakWindowLabel
    ? t('aiUsage.footprint.peakRhythmDetail', { window: periodSummary.rhythm.peakWindowLabel })
    : t('aiUsage.footprint.peakRhythmEmptyDetail');

  const handleExportReport = (mode: FootprintReportExportMode, report: FootprintReportDocument) => {
    if (isExportingRef.current) return;
    isExportingRef.current = true;
    void (async () => {
      try {
        const exportDoc = buildFootprintExportDocument(report, {
          highlightsHeading: t('aiUsage.footprint.exportHighlights'),
          reflectionHeading: t('aiUsage.footprint.exportReflection'),
          nextStepLabel: t('aiUsage.footprint.exportNextStep'),
        });
        const result = await documentExport.open({
          input: { kind: 'document', document: exportDoc },
          initialFormat: 'image',
          allowedFormats: mode === 'poster' ? ['image'] : ['image', 'html', 'markdown'],
        });
        if (result === 'busy') {
          toast.show({ label: t('documentExport.errors.busy'), variant: 'danger' });
        }
      } catch (error) {
        const label =
          error instanceof DocumentExportError && error.code === 'size-limit'
            ? t('documentExport.errors.size-limit')
            : t('documentExport.errors.storage-failed');
        toast.show({ label, variant: 'danger' });
      } finally {
        isExportingRef.current = false;
      }
    })();
  };

  const creationParts = [
    periodSummary.creations.images > 0
      ? t('aiUsage.footprint.creationItemCount', {
          label: t('aiUsage.footprint.imagesLabel'),
          count: formatUsageNumber(periodSummary.creations.images, locale),
        })
      : null,
    periodSummary.creations.documents > 0
      ? t('aiUsage.footprint.creationItemCount', {
          label: t('aiUsage.footprint.documentsLabel'),
          count: formatUsageNumber(periodSummary.creations.documents, locale),
        })
      : null,
    periodSummary.creations.miniApps > 0
      ? t('aiUsage.footprint.creationItemCount', {
          label: t('aiUsage.footprint.miniAppsLabel'),
          count: formatUsageNumber(periodSummary.creations.miniApps, locale),
        })
      : null,
    periodSummary.creations.codeTurns > 0
      ? t('aiUsage.footprint.creationItemCount', {
          label: t('aiUsage.footprint.codeTurnsLabel'),
          count: formatUsageNumber(periodSummary.creations.codeTurns, locale),
        })
      : null,
  ].filter(Boolean);
  const creationsDetail =
    creationParts.length > 0
      ? creationParts.join(' · ')
      : t('aiUsage.footprint.creationsEmptyDetail');

  const periodTokens = periodModelQuery.data?.composition.totalTokens ?? null;
  const rawBillingDetail =
    periodTokens !== null && periodTokens > 0
      ? t('aiUsage.footprint.rawBillingTokens', { count: formatCompactNumber(periodTokens) })
      : undefined;

  return (
    <>
      <Analytics.Page topInset={contentTopInset} testID="ai-usage-content">
        <Analytics.Content refreshing={isRefreshing} onRefresh={refresh}>
          {hasError ? (
            <ContentState.Error
              title={t('aiUsage.loadError')}
              primaryAction={{ children: t('aiUsage.retry'), onPress: refresh }}
            />
          ) : isLoading ? (
            <ContentState.Loading title={t('aiUsage.loading')} />
          ) : !timelineQuery.data ? null : (
            <>
              <Analytics.FootprintHero
                eyebrow={t('aiUsage.footprint.heroEyebrow')}
                headlineUnit={t('aiUsage.footprint.daysTogetherUnit')}
                headlineValue={formatUsageNumber(heatmapModel.daysTogether, locale)}
                streakBadge={
                  heatmapModel.currentStreak > 0
                    ? t('aiUsage.footprint.streakBadge', {
                        value: formatUsageNumber(heatmapModel.currentStreak, locale),
                      })
                    : undefined
                }
                subtitle={
                  heatmapModel.totalCollaborations > 0
                    ? t('aiUsage.footprint.heroSubtitle', {
                        collaborations: formatUsageNumber(heatmapModel.totalCollaborations, locale),
                        activeDays: formatUsageNumber(heatmapModel.activeDays, locale),
                      })
                    : t('aiUsage.footprint.heroSubtitleEmpty')
                }
                testID="footprint-hero"
              >
                <ActivityHeatmap
                  accessibilityLabel={t('aiUsage.footprint.heatmapAccessibility')}
                  formatCellAccessibilityLabel={(cell) =>
                    t('aiUsage.footprint.heatmapCellAccessibility', {
                      date: formatCellDate(cell.date),
                      count: formatUsageNumber(cell.count, locale),
                    })
                  }
                  legendLabels={{
                    less: t('aiUsage.footprint.heatmapLess'),
                    more: t('aiUsage.footprint.heatmapMore'),
                    hint: t('aiUsage.footprint.heatmapHint'),
                    clear: t('aiUsage.footprint.heatmapClear'),
                  }}
                  onSelectDate={setSelectedCell}
                  selectedDate={selectedCell?.date}
                  selection={
                    selectedCell
                      ? {
                          date: selectedCell.date,
                          dateLabel: formatCellDate(selectedCell.date),
                          countLabel: t('aiUsage.footprint.tooltipCount', {
                            value: formatUsageNumber(selectedCell.count, locale),
                          }),
                          actionLabel:
                            selectedCell.count > 0 ? t('aiUsage.viewDetails') : undefined,
                          onAction:
                            selectedCell.count > 0
                              ? () => openDayRecords(selectedCell.date)
                              : undefined,
                        }
                      : undefined
                  }
                  testID="footprint-heatmap"
                  weekdayLabels={weekdayLabels}
                  weeks={heatmapWeeks}
                />
              </Analytics.FootprintHero>

              <Analytics.FootprintSummaryGrid
                items={[
                  {
                    id: 'favorite-partner',
                    label: t('aiUsage.footprint.favoritePartnerCardTitle'),
                    value: topPartnerTitle,
                    detail: topPartnerDetail,
                    testID: 'footprint-card-partner',
                  },
                  {
                    id: 'peak-rhythm',
                    label: t('aiUsage.footprint.peakRhythmCardTitle'),
                    value: copyPack.personaTitles[periodSummary.rhythm.persona],
                    detail: rhythmDetail,
                    badge: periodSummary.rhythm.peakWindowLabel ?? undefined,
                    testID: 'footprint-card-rhythm',
                  },
                  {
                    id: 'creations',
                    label: t('aiUsage.footprint.creationsLabel'),
                    value: formatUsageNumber(periodSummary.creations.totalCreations, locale),
                    detail: creationsDetail,
                    testID: 'footprint-card-creations',
                  },
                ]}
                testID="footprint-summary-cards"
              />

              <Analytics.FootprintReportStudio
                action={
                  <Button
                    haptic="light"
                    icon={<SparklesIcon />}
                    onPress={() => setReportSheetOpen(true)}
                    size="lg"
                    testID="footprint-generate-report-button"
                  >
                    {t('aiUsage.footprint.generateReport')}
                  </Button>
                }
                description={t('aiUsage.footprint.reportStudioDescription')}
                eyebrow={t('aiUsage.footprint.reportStudioEyebrow')}
                periodControl={
                  <Tabs
                    accessibilityLabel={t('aiUsage.footprint.periodSelectorLabel')}
                    items={[
                      {
                        value: 'daily',
                        label: t('aiUsage.footprint.periodDaily'),
                        testID: 'footprint-period-daily',
                      },
                      {
                        value: 'weekly',
                        label: t('aiUsage.footprint.periodWeekly'),
                        testID: 'footprint-period-weekly',
                      },
                      {
                        value: 'monthly',
                        label: t('aiUsage.footprint.periodMonthly'),
                        testID: 'footprint-period-monthly',
                      },
                      {
                        value: 'yearly',
                        label: t('aiUsage.footprint.periodYearly'),
                        testID: 'footprint-period-yearly',
                      },
                    ]}
                    onValueChange={(next) => setReportPeriod(next)}
                    testID="footprint-period-tabs"
                    value={reportPeriod}
                    variant="segmented"
                  />
                }
                testID="footprint-report-studio"
                title={t('aiUsage.footprint.reportStudioTitle')}
              />

              <Analytics.FootprintQuietLink
                detail={rawBillingDetail}
                label={t('aiUsage.footprint.rawBillingLink')}
                onPress={() => router.push('/home/ai-usage-details')}
                testID="ai-usage-raw-billing-link"
              />
            </>
          )}
        </Analytics.Content>
      </Analytics.Page>
      <RouteHeader title={t('aiUsage.footprint.title')} />
      {reportSheetOpen ? (
        <FootprintReportSheet
          onClosed={() => setReportSheetOpen(false)}
          onExport={handleExportReport}
          report={activeReport}
          summary={periodSummary}
        />
      ) : null}
    </>
  );
}
