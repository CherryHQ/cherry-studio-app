import { BUILT_IN_FOOTPRINT_REPORT_SKILL_NAME } from '@cherrystudio/mobile-skills';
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
import { useStartSkillChat } from '@/frontend/hooks/useStartSkillChat';
import { DocumentExportError } from '@/shared/contracts/documentExport';
import {
  type FootprintPeriod,
  type FootprintReportDocument,
  collectRedactedFootprintSummary,
  summarizeActivity,
  buildSkillReportPromptInput,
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
  adaptTimelineBucketsToDailyRecords,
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
  const skillChat = useStartSkillChat();
  const contentTopInset = useHeaderInset(useHeaderHeight());

  const [referenceDate, setReferenceDate] = useState(() => new Date());
  const [openReportPeriod, setOpenReportPeriod] = useState<FootprintPeriod | null>(null);
  const isExportingRef = useRef(false);

  const yearWindow = useMemo(() => trailingYearWindow(referenceDate), [referenceDate]);

  // Layer 1 trailing-year timeline & all-time origin anchor.
  const yearTimelineQuery = useQuery('/ai-usage-records/timeline', {
    query: {
      from: yearWindow.from,
      to: yearWindow.to,
      metric: 'requests',
      limit: 50,
    },
  });
  const oldestRecordQuery = useQuery('/ai-usage-records', {
    query: {
      to: yearWindow.to,
      sortBy: 'createdAt',
      sortOrder: 'asc',
      limit: 1,
    },
  });

  const yearDailyRecords = useMemo(
    () => adaptTimelineBucketsToDailyRecords(yearTimelineQuery.data?.buckets ?? []),
    [yearTimelineQuery.data?.buckets],
  );
  const oldestRecord = oldestRecordQuery.data?.items[0];
  const firstRecordAt = oldestRecord ? Date.parse(oldestRecord.createdAt) : null;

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
  const reportSourceQuery = useQuery('/ai-usage-records/stats', {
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

  const baseQueries = [yearTimelineQuery, oldestRecordQuery];
  const isLoading = baseQueries.some((query) => query.isPending);
  const hasError = baseQueries.some((query) => query.isError && !query.data);
  const reportQueries = [...baseQueries, reportModelQuery, reportSourceQuery, reportRecordsQuery];
  const reportError = reportQueries.some((query) => query.isError);
  const reportReady = reportQueries.every((query) => query.isSuccess && !query.isRefreshing);
  const isRefreshing =
    yearTimelineQuery.isRefreshing || oldestRecordQuery.isRefreshing || analytics.isRefreshing;

  const refresh = () => {
    setReferenceDate(new Date());
    void Promise.all([
      yearTimelineQuery.refetch(),
      oldestRecordQuery.refetch(),
      analytics.refreshAnalytics(),
      ...(issueQueriesEnabled
        ? [reportModelQuery.refetch(), reportSourceQuery.refetch(), reportRecordsQuery.refetch()]
        : []),
    ]);
  };

  const annualPulse = useMemo(
    () =>
      summarizeActivity({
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

  const activityCounts = (collaborations: number, activeDays: number) => ({
    collaborations: t('aiUsage.footprint.tooltipCount', {
      count: collaborations,
      formattedCount: formatUsageNumber(collaborations, locale),
    }),
    activeDays: t('aiUsage.footprint.activeDaysCount', {
      count: activeDays,
      formattedCount: formatUsageNumber(activeDays, locale),
    }),
  });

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
          ? t(
              'aiUsage.footprint.coverStatSummary',
              activityCounts(coverMetrics.weekly.collaborations, coverMetrics.weekly.activeDays),
            )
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
          ? t(
              'aiUsage.footprint.coverStatSummary',
              activityCounts(coverMetrics.monthly.collaborations, coverMetrics.monthly.activeDays),
            )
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
          ? t(
              'aiUsage.footprint.coverStatSummary',
              activityCounts(coverMetrics.yearly.collaborations, coverMetrics.yearly.activeDays),
            )
          : t('aiUsage.footprint.coverQuietStat'),
      actionLabel: t('aiUsage.footprint.coverOpenAction'),
      sparkline: coverMetrics.yearly.sparkline,
      accessibilityLabel: `${t('aiUsage.footprint.periodYearlyLabel')}, ${issueCodes.yearly}`,
      onPress: () => setOpenReportPeriod('yearly'),
      testID: 'footprint-cover-yearly',
    },
  ];

  const activeReport = useMemo(() => {
    if (
      !openReportPeriod ||
      !reportReady ||
      !reportModelQuery.data ||
      !reportSourceQuery.data ||
      !reportRecordsQuery.data
    )
      return null;
    const summary = collectRedactedFootprintSummary({
      period: openReportPeriod,
      referenceDate,
      locale,
      annualActivity: annualPulse,
      dailyRecords: yearDailyRecords,
      sources: reportSourceQuery.data.buckets,
      models: reportModelQuery.data.stats.buckets,
      recentRecords: reportRecordsQuery.data.items,
      totalImages: reportModelQuery.data.composition.imageCount,
    });
    return {
      summary,
      report: generateDeterministicFootprintReport(summary, buildReportCopyPack(t), referenceDate),
    };
  }, [
    annualPulse,
    locale,
    openReportPeriod,
    referenceDate,
    reportReady,
    reportModelQuery.data,
    reportRecordsQuery.data,
    reportSourceQuery.data,
    t,
    yearDailyRecords,
  ]);

  const generateWithAi = () => {
    if (!activeReport) return;
    try {
      const skillName = BUILT_IN_FOOTPRINT_REPORT_SKILL_NAME;
      const draft = buildSkillReportPromptInput(
        activeReport.summary,
        t('aiUsage.footprint.generatePrompt', { skill: skillName }),
      );
      void skillChat.open({ skillName, draft });
    } catch {
      // A rejected privacy check must never hand off an unchecked summary.
      toast.show({ label: t('aiUsage.loadError'), variant: 'danger' });
    }
  };

  const handleExportReport = (mode: FootprintReportExportMode, report: FootprintReportDocument) => {
    if (isExportingRef.current) return;
    isExportingRef.current = true;
    void (async () => {
      try {
        const exportDoc = buildFootprintExportDocument(
          report,
          t('aiUsage.footprint.posterEyebrow', { period: report.periodLabel }),
          t('aiUsage.footprint.privacyFootnote'),
        );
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
                headlineUnit={t('aiUsage.footprint.daysTogetherUnit', {
                  count: annualPulse.daysTogether,
                })}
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
                    ? t(
                        'aiUsage.footprint.heroSubtitle',
                        activityCounts(annualPulse.totalCollaborations, annualPulse.activeDays),
                      )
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
                analytics={analytics}
                locale={locale}
                referenceDate={referenceDate}
                onOpenDetails={() => router.push('/home/ai-usage-details')}
                onOpenRecords={(input) =>
                  router.push({
                    pathname: '/home/ai-usage-records',
                    params: buildAiUsageRecordsRouteParams(input),
                  })
                }
              />
            </>
          )}
        </Analytics.Content>
      </Analytics.Page>
      <RouteHeader title={t('aiUsage.footprint.title')} />
      {openReportPeriod ? (
        <FootprintReportSheet
          key={openReportPeriod}
          hasError={reportError}
          onRetry={() => {
            for (const query of reportQueries) if (query.isError) void query.refetch();
          }}
          onGenerate={skillChat.isAvailable && !skillChat.isOpening ? generateWithAi : undefined}
          onClosed={() => setOpenReportPeriod(null)}
          onExport={handleExportReport}
          report={activeReport?.report}
        />
      ) : null}
    </>
  );
}
