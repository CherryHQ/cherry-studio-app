import {
  Analytics,
  ContentState,
  type EditorialCoverItem,
  EditorialCoverShelf,
  useToast,
} from '@cherrystudio/ui/components';
import { useHeaderInset } from '@cherrystudio/ui/layout';
import { useRouter } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { RouteHeader } from '@/frontend/appShell/header';
import { useDocumentExport } from '@/frontend/appShell/sharing';
import { useQuery } from '@/frontend/data';
import { DocumentExportError } from '@/shared/contracts/documentExport';
import {
  type FootprintPeriod,
  type FootprintReportDocument,
  aggregateFootprintPeriod,
  buildActivityHeatmap,
  buildEditorialCoverMetrics,
  generateDeterministicFootprintReport,
  resolvePeriodWindow,
} from '@/shared/footprintReport';

import { FootprintAnalyticsSection } from './components/FootprintAnalyticsSection';
import {
  type FootprintReportExportMode,
  FootprintReportSheet,
} from './components/FootprintReportSheet';
import { useFootprintAnalytics } from './hooks/useFootprintAnalytics';
import { formatUsageNumber } from './utils/aiUsageAnalytics';
import { buildAiUsageRecordsRouteParams } from './utils/aiUsageRecordsRouteParams';
import {
  adaptStatsBucketsToRankings,
  adaptTimelineBucketsToDailyRecords,
  adaptUsageEntriesToSamples,
  buildEditorialCoverIssueCodes,
  buildFootprintExportDocument,
  buildReportCopyPack,
  trailingYearWindow,
} from './utils/footprintAdapter';

/**
 * Footprint & Progressive Analytics Center (`/home/ai-usage`):
 * - Layer 1: Compact Days-Together pulse header + horizontal snap-scrolling Editorial Cover Shelf.
 * - Layer 2: Progressive filterable analytics (range/metric toolbar, Rest=Silent cross-filter chips,
 *            unified KPI + Trend/Heatmap surface, interactive cross-filtering breakdown).
 * - Layer 3: Filtered call-records drill-down + quiet secondary deep-billing link.
 */
export function AiUsageScreen() {
  const { i18n, t } = useTranslation();
  const locale = i18n.resolvedLanguage ?? i18n.language;
  const router = useRouter();
  const { toast } = useToast();
  const documentExport = useDocumentExport();
  const contentTopInset = useHeaderInset(useHeaderHeight());

  const [referenceDate, setReferenceDate] = useState(() => new Date());
  const [openReportPeriod, setOpenReportPeriod] = useState<FootprintPeriod | null>(null);
  const isExportingRef = useRef(false);

  const yearWindow = useMemo(() => trailingYearWindow(referenceDate), [referenceDate]);

  // Layer 1 trailing-year timeline & all-time origin anchor.
  const yearTimelineQuery = useQuery('/ai-usage-records/timeline', {
    keepPreviousData: true,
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

  const yearDailyRecords = useMemo(
    () => adaptTimelineBucketsToDailyRecords(yearTimelineQuery.data?.buckets ?? []),
    [yearTimelineQuery.data?.buckets],
  );
  const firstRecordAt = allTimeQuery.data?.firstRecordAt ?? null;

  // On-demand period enrichment queries run only while an issue sheet is open.
  const activeIssuePeriod: FootprintPeriod = openReportPeriod ?? 'weekly';
  const issueWindow = useMemo(
    () => resolvePeriodWindow(activeIssuePeriod, referenceDate),
    [activeIssuePeriod, referenceDate],
  );
  const issueQueriesEnabled = openReportPeriod !== null;
  const reportModelQuery = useQuery('/ai-usage-records/analytics', {
    enabled: issueQueriesEnabled,
    query: {
      from: issueWindow.fromMs,
      to: issueWindow.toMs,
      groupBy: 'model',
      metric: 'requests',
      limit: 10,
    },
  });
  const reportSourceQuery = useQuery('/ai-usage-records/analytics', {
    enabled: issueQueriesEnabled,
    query: {
      from: issueWindow.fromMs,
      to: issueWindow.toMs,
      groupBy: 'source',
      metric: 'requests',
      limit: 10,
    },
  });
  const reportRecordsQuery = useQuery('/ai-usage-records', {
    enabled: issueQueriesEnabled,
    query: {
      from: issueWindow.fromMs,
      to: issueWindow.toMs,
      limit: 200,
      sortBy: 'createdAt',
      sortOrder: 'desc',
    },
  });

  // Layer 2 & 3 interactive filterable analytics state & queries.
  const analytics = useFootprintAnalytics({
    yearWindow,
    unfilteredYearDailyRecords: yearDailyRecords,
  });

  const isLoading = yearTimelineQuery.isLoading && !yearTimelineQuery.data;
  const hasError = yearTimelineQuery.isError && !yearTimelineQuery.data;
  const isRefreshing =
    yearTimelineQuery.isRefreshing || allTimeQuery.isRefreshing || analytics.isRefreshing;

  const refresh = () => {
    setReferenceDate(new Date());
    void Promise.all([
      yearTimelineQuery.refetch(),
      allTimeQuery.refetch(),
      analytics.refreshAnalytics(),
      ...(issueQueriesEnabled
        ? [reportModelQuery.refetch(), reportSourceQuery.refetch(), reportRecordsQuery.refetch()]
        : []),
    ]);
  };

  const annualPulse = useMemo(
    () =>
      buildActivityHeatmap({
        dailyRecords: yearDailyRecords,
        referenceDate,
        firstRecordAt,
        spanDays: 365,
      }),
    [firstRecordAt, referenceDate, yearDailyRecords],
  );

  const coverMetrics = useMemo(
    () => buildEditorialCoverMetrics(yearDailyRecords, referenceDate),
    [referenceDate, yearDailyRecords],
  );
  const issueCodes = useMemo(
    () => buildEditorialCoverIssueCodes(referenceDate, locale),
    [locale, referenceDate],
  );

  const coverItems: EditorialCoverItem[] = [
    {
      id: 'issue-weekly',
      tone: 'inverted',
      visualKind: 'bars',
      issueTag: t('aiUsage.footprint.coverIssueTag', {
        period: t('aiUsage.footprint.periodWeekly'),
        code: issueCodes.weekly,
      }),
      headline: t('aiUsage.footprint.periodWeeklyTitle'),
      statLine:
        coverMetrics.weekly.collaborations > 0
          ? t('aiUsage.footprint.coverStatSummary', {
              collaborations: formatUsageNumber(coverMetrics.weekly.collaborations, locale),
              activeDays: formatUsageNumber(coverMetrics.weekly.activeDays, locale),
            })
          : t('aiUsage.footprint.coverQuietStat'),
      actionLabel: t('aiUsage.footprint.coverOpenAction'),
      sparkline: coverMetrics.weekly.sparkline,
      accessibilityLabel: `${t('aiUsage.footprint.periodWeeklyLabel')}, ${issueCodes.weekly}`,
      onPress: () => setOpenReportPeriod('weekly'),
      testID: 'footprint-cover-weekly',
    },
    {
      id: 'issue-daily',
      tone: 'pulse',
      visualKind: 'line',
      issueTag: t('aiUsage.footprint.coverIssueTag', {
        period: t('aiUsage.footprint.periodDaily'),
        code: issueCodes.daily,
      }),
      headline: t('aiUsage.footprint.periodDailyTitle'),
      statLine:
        coverMetrics.daily.collaborations > 0 || annualPulse.currentStreak > 0
          ? t('aiUsage.footprint.coverDailyStat', {
              collaborations: formatUsageNumber(coverMetrics.daily.collaborations, locale),
              streak: formatUsageNumber(annualPulse.currentStreak, locale),
            })
          : t('aiUsage.footprint.coverQuietStat'),
      actionLabel: t('aiUsage.footprint.coverOpenAction'),
      sparkline: coverMetrics.daily.sparkline,
      accessibilityLabel: `${t('aiUsage.footprint.periodDailyLabel')}, ${issueCodes.daily}`,
      onPress: () => setOpenReportPeriod('daily'),
      testID: 'footprint-cover-daily',
    },
    {
      id: 'issue-monthly',
      tone: 'paper',
      visualKind: 'bars',
      issueTag: t('aiUsage.footprint.coverIssueTag', {
        period: t('aiUsage.footprint.periodMonthly'),
        code: issueCodes.monthly,
      }),
      headline: t('aiUsage.footprint.periodMonthlyTitle'),
      statLine:
        coverMetrics.monthly.collaborations > 0
          ? t('aiUsage.footprint.coverStatSummary', {
              collaborations: formatUsageNumber(coverMetrics.monthly.collaborations, locale),
              activeDays: formatUsageNumber(coverMetrics.monthly.activeDays, locale),
            })
          : t('aiUsage.footprint.coverQuietStat'),
      actionLabel: t('aiUsage.footprint.coverOpenAction'),
      sparkline: coverMetrics.monthly.sparkline,
      accessibilityLabel: `${t('aiUsage.footprint.periodMonthlyLabel')}, ${issueCodes.monthly}`,
      onPress: () => setOpenReportPeriod('monthly'),
      testID: 'footprint-cover-monthly',
    },
    {
      id: 'issue-yearly',
      tone: 'archive',
      visualKind: 'bars',
      issueTag: t('aiUsage.footprint.coverIssueTag', {
        period: t('aiUsage.footprint.periodYearly'),
        code: issueCodes.yearly,
      }),
      headline: t('aiUsage.footprint.periodYearlyTitle'),
      statLine:
        coverMetrics.yearly.collaborations > 0
          ? t('aiUsage.footprint.coverStatSummary', {
              collaborations: formatUsageNumber(coverMetrics.yearly.collaborations, locale),
              activeDays: formatUsageNumber(coverMetrics.yearly.activeDays, locale),
            })
          : t('aiUsage.footprint.coverQuietStat'),
      actionLabel: t('aiUsage.footprint.coverOpenAction'),
      sparkline: coverMetrics.yearly.sparkline,
      accessibilityLabel: `${t('aiUsage.footprint.periodYearlyLabel')}, ${issueCodes.yearly}`,
      onPress: () => setOpenReportPeriod('yearly'),
      testID: 'footprint-cover-yearly',
    },
  ];

  const activeReport = useMemo(() => {
    if (!openReportPeriod) return null;
    const copyPack = buildReportCopyPack(t);
    const summary = aggregateFootprintPeriod({
      period: openReportPeriod,
      referenceDate,
      locale,
      firstRecordAt,
      dailyRecords: yearDailyRecords,
      agentRankings: adaptStatsBucketsToRankings(reportSourceQuery.data?.stats.buckets ?? []),
      modelRankings: adaptStatsBucketsToRankings(reportModelQuery.data?.stats.buckets ?? []),
      invocationSamples: adaptUsageEntriesToSamples(reportRecordsQuery.data?.items ?? []),
      totalImages: reportModelQuery.data?.composition.imageCount ?? 0,
    });
    return generateDeterministicFootprintReport(summary, copyPack, referenceDate);
  }, [
    firstRecordAt,
    locale,
    openReportPeriod,
    referenceDate,
    reportModelQuery.data,
    reportRecordsQuery.data,
    reportSourceQuery.data,
    t,
    yearDailyRecords,
  ]);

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
          ) : !yearTimelineQuery.data ? null : (
            <>
              <Analytics.FootprintPulseHeader
                eyebrow={t('aiUsage.footprint.heroEyebrow')}
                headlineUnit={t('aiUsage.footprint.daysTogetherUnit')}
                headlineValue={formatUsageNumber(annualPulse.daysTogether, locale)}
                streakBadge={
                  annualPulse.currentStreak > 0
                    ? t('aiUsage.footprint.streakBadge', {
                        value: formatUsageNumber(annualPulse.currentStreak, locale),
                      })
                    : undefined
                }
                subtitle={
                  annualPulse.totalCollaborations > 0
                    ? t('aiUsage.footprint.heroSubtitle', {
                        collaborations: formatUsageNumber(annualPulse.totalCollaborations, locale),
                        activeDays: formatUsageNumber(annualPulse.activeDays, locale),
                      })
                    : t('aiUsage.footprint.heroSubtitleEmpty')
                }
                testID="footprint-pulse-header"
              />

              <EditorialCoverShelf
                accessibilityLabel={t('aiUsage.footprint.coverShelfAccessibility')}
                items={coverItems}
                testID="footprint-cover-shelf"
              />

              <FootprintAnalyticsSection
                analyticsData={analytics.analyticsQuery.data}
                analyticsError={analytics.analyticsQuery.isError}
                breakdownData={analytics.breakdownData}
                chartMode={analytics.chartMode}
                datePickerOpen={analytics.datePickerOpen}
                filters={analytics.filters}
                firstRecordAt={firstRecordAt}
                groupBy={analytics.groupBy}
                heatmapDailyRecords={analytics.heatmapDailyRecords}
                locale={locale}
                metric={analytics.metric}
                onClearScope={analytics.clearScope}
                onOpenDetails={() => router.push('/home/ai-usage-details')}
                onOpenRecords={(input) =>
                  router.push({
                    pathname: '/home/ai-usage-records',
                    params: buildAiUsageRecordsRouteParams(input),
                  })
                }
                onRetry={() => void analytics.refreshAnalytics()}
                onSelectChartMode={analytics.setChartMode}
                onSelectGroupBy={analytics.setGroupBy}
                onSelectHeatmapCell={analytics.setSelectedHeatmapCell}
                onSelectMetric={analytics.selectMetric}
                onSelectRange={analytics.selectRange}
                onSelectTrendIndex={analytics.setSelectedTrendIndex}
                onSetDatePickerOpen={analytics.setDatePickerOpen}
                onShiftRange={analytics.shiftRange}
                onToggleBucketScope={analytics.toggleBucketScope}
                primaryCurrency={analytics.primaryCurrency}
                range={analytics.range}
                referenceDate={referenceDate}
                scopes={analytics.scopes}
                selectedHeatmapCell={analytics.selectedHeatmapCell}
                selectedTrendIndex={analytics.selectedTrendIndex}
                spanDays={analytics.spanDays}
                todayEnd={analytics.todayEnd}
              />
            </>
          )}
        </Analytics.Content>
      </Analytics.Page>
      <RouteHeader title={t('aiUsage.footprint.title')} />
      {activeReport ? (
        <FootprintReportSheet
          key={openReportPeriod ?? 'report'}
          onClosed={() => setOpenReportPeriod(null)}
          onExport={handleExportReport}
          report={activeReport}
        />
      ) : null}
    </>
  );
}
