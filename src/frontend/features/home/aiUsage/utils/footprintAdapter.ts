import type { ActivityHeatmapWeekItem } from '@cherrystudio/ui/components';
import type { TFunction } from 'i18next';

import type { ExportDocument } from '@/shared/contracts/documentExport';
import type {
  AiUsageRecordStatsBucket,
  AiUsageRecordTimelineBucket,
} from '@/shared/data/api/schemas/aiUsageRecords';
import type { AiUsageRecordEntry } from '@/shared/data/types/aiUsageRecord';
import {
  type ActivityHeatmapModel,
  type DailyActivityRecord,
  type FootprintInvocationSample,
  type FootprintPeriod,
  type FootprintRankedItemInput,
  type FootprintReportDocument,
  type ReportCopyPack,
  getIsoWeekNumber,
  resolveTrailingYearWindow,
} from '@/shared/footprintReport';

import { usageTimelineTotals } from './aiUsageAnalytics';

/** Trailing 365-day local window strictly within `AI_USAGE_RECORD_MAX_RANGE_DAYS` (366). */
export function trailingYearWindow(now: Date = new Date()): { from: number; to: number } {
  return resolveTrailingYearWindow(now);
}

/** Formats concise issue codes (`W51`, `12/17`, `Dec`, `2026`) for the 4 Editorial Cover Shelf issues. */
export function buildEditorialCoverIssueCodes(
  referenceDate: Date,
  locale: string,
): Record<FootprintPeriod, string> {
  const week = String(getIsoWeekNumber(referenceDate)).padStart(2, '0');
  const day = new Intl.DateTimeFormat(locale, { month: '2-digit', day: '2-digit' }).format(
    referenceDate,
  );
  const month = new Intl.DateTimeFormat(locale, { month: 'short' }).format(referenceDate);
  const year = String(referenceDate.getFullYear());
  return {
    weekly: `W${week}`,
    daily: day,
    monthly: month,
    yearly: year,
  };
}

/** Merges timeline buckets into per-day collaboration records for the annual heatmap. */
export function adaptTimelineBucketsToDailyRecords(
  buckets: readonly AiUsageRecordTimelineBucket[],
): DailyActivityRecord[] {
  return usageTimelineTotals(buckets).map((bucket) => ({
    date: bucket.date,
    requests: bucket.requestCount,
    tokens: bucket.totalTokens,
  }));
}

/** Projects usage entries into privacy-safe invocation samples (timestamps + modalities only). */
export function adaptUsageEntriesToSamples(
  entries: readonly AiUsageRecordEntry[],
): FootprintInvocationSample[] {
  return entries.map((entry) => ({
    createdAt: entry.createdAt,
    modality: entry.modality,
    sourceType: entry.sourceType,
    sourceId: entry.sourceId,
    sourceName: entry.sourceName,
    modelId: entry.modelId,
    modelName: entry.modelName,
    imageCount: entry.imageCount,
    requestCount: entry.requestCount,
    hasMiniAppOutput: entry.sourceType === 'mini-app',
  }));
}

/** Converts aggregated stats buckets (`source` or `model`) into ranked footprint inputs. */
export function adaptStatsBucketsToRankings(
  buckets: readonly AiUsageRecordStatsBucket[],
): FootprintRankedItemInput[] {
  return buckets.flatMap((bucket): FootprintRankedItemInput[] => {
    if (bucket.groupBy === 'source') {
      const name = bucket.sourceName ?? bucket.sourceId;
      return name ? [{ id: bucket.sourceId, name, collaborations: bucket.requestCount }] : [];
    }
    if (bucket.groupBy === 'model') {
      const name = bucket.modelId;
      return name ? [{ id: bucket.modelId, name, collaborations: bucket.requestCount }] : [];
    }
    return [];
  });
}

/** Builds a localized `ReportCopyPack` from i18next keys across all 13 supported locales. */
export function buildReportCopyPack(t: TFunction): ReportCopyPack {
  return {
    periodLabels: {
      daily: t('aiUsage.footprint.periodDailyLabel'),
      weekly: t('aiUsage.footprint.periodWeeklyLabel'),
      monthly: t('aiUsage.footprint.periodMonthlyLabel'),
      yearly: t('aiUsage.footprint.periodYearlyLabel'),
    },
    periodTitles: {
      daily: t('aiUsage.footprint.periodDailyTitle'),
      weekly: t('aiUsage.footprint.periodWeeklyTitle'),
      monthly: t('aiUsage.footprint.periodMonthlyTitle'),
      yearly: t('aiUsage.footprint.periodYearlyTitle'),
    },
    personaTitles: {
      early_bird: t('aiUsage.footprint.personaEarlyBird'),
      morning_maker: t('aiUsage.footprint.personaMorningMaker'),
      afternoon_builder: t('aiUsage.footprint.personaAfternoonBuilder'),
      evening_thinker: t('aiUsage.footprint.personaEveningThinker'),
      night_owl: t('aiUsage.footprint.personaNightOwl'),
      balanced: t('aiUsage.footprint.personaBalanced'),
    },
    personaInsights: {
      early_bird: t('aiUsage.footprint.personaEarlyBirdInsight'),
      morning_maker: t('aiUsage.footprint.personaMorningMakerInsight'),
      afternoon_builder: t('aiUsage.footprint.personaAfternoonBuilderInsight'),
      evening_thinker: t('aiUsage.footprint.personaEveningThinkerInsight'),
      night_owl: t('aiUsage.footprint.personaNightOwlInsight'),
      balanced: t('aiUsage.footprint.personaBalancedInsight'),
    },
    coverEyebrow: t('aiUsage.footprint.coverEyebrow'),
    rhythmEyebrow: t('aiUsage.footprint.rhythmEyebrow'),
    creationsEyebrow: t('aiUsage.footprint.creationsEyebrow'),
    insightEyebrow: t('aiUsage.footprint.insightEyebrow'),
    daysTogetherLabel: t('aiUsage.footprint.daysTogetherLabel'),
    collaborationsLabel: t('aiUsage.footprint.collaborationsLabel'),
    activeDaysLabel: t('aiUsage.footprint.activeDaysLabel'),
    streakLabel: t('aiUsage.footprint.streakLabel'),
    favoriteAgentLabel: t('aiUsage.footprint.favoriteAgentLabel'),
    favoriteModelLabel: t('aiUsage.footprint.favoriteModelLabel'),
    peakWindowLabel: t('aiUsage.footprint.peakWindowLabel'),
    creationsLabel: t('aiUsage.footprint.creationsLabel'),
    imagesLabel: t('aiUsage.footprint.imagesLabel'),
    documentsLabel: t('aiUsage.footprint.documentsLabel'),
    miniAppsLabel: t('aiUsage.footprint.miniAppsLabel'),
    codeTurnsLabel: t('aiUsage.footprint.codeTurnsLabel'),
    quietPeriodSubtitle: t('aiUsage.footprint.quietPeriodSubtitle'),
    activePeriodSubtitle: t('aiUsage.footprint.activePeriodSubtitle'),
    quietWarmInsight: t('aiUsage.footprint.quietWarmInsight'),
    quietNextSuggestion: t('aiUsage.footprint.quietNextSuggestion'),
    activeNextSuggestion: t('aiUsage.footprint.activeNextSuggestion'),
    partnerFallback: t('aiUsage.footprint.partnerFallback'),
    privacyFootnote: t('aiUsage.footprint.privacyFootnote'),
  };
}

/** Localizes week month headers for CherryUI `ActivityHeatmap`. */
export function localizeHeatmapWeeks(
  model: ActivityHeatmapModel,
  locale: string,
): ActivityHeatmapWeekItem[] {
  const monthFormatter = new Intl.DateTimeFormat(locale, { month: 'short' });
  const monthNames = Array.from({ length: 12 }, (_, month) =>
    monthFormatter.format(new Date(2026, month, 15, 12)),
  );
  return model.weeks.map((week) => ({
    weekIndex: week.weekIndex,
    monthLabel: week.monthLabelIndex !== null ? monthNames[week.monthLabelIndex] : null,
    cells: week.cells.map((cell) => ({
      date: cell.date,
      count: cell.count,
      level: cell.level,
      dayOfWeek: cell.dayOfWeek,
      isInRange: cell.isInRange,
      isToday: cell.isToday,
    })),
  }));
}

/** Returns 7 short weekday labels ordered Sun..Sat in the active locale. */
export function localizedWeekdayLabels(
  locale: string,
): readonly [string, string, string, string, string, string, string] {
  const formatter = new Intl.DateTimeFormat(locale, { weekday: 'narrow' });
  // 2026-01-04 is a Sunday.
  return [
    formatter.format(new Date(2026, 0, 4, 12)),
    formatter.format(new Date(2026, 0, 5, 12)),
    formatter.format(new Date(2026, 0, 6, 12)),
    formatter.format(new Date(2026, 0, 7, 12)),
    formatter.format(new Date(2026, 0, 8, 12)),
    formatter.format(new Date(2026, 0, 9, 12)),
    formatter.format(new Date(2026, 0, 10, 12)),
  ];
}

/** Converts an editorial `FootprintReportDocument` into a frozen `ExportDocument` for `/share`. */
export function buildFootprintExportDocument(
  report: FootprintReportDocument,
  labels: {
    highlightsHeading: string;
    reflectionHeading: string;
    nextStepLabel: string;
  },
): ExportDocument {
  return {
    title: report.title,
    header: {
      title: `${report.periodLabel} · ${report.personaBadge}`,
      date: report.dateRangeLabel,
    },
    sections: [
      {
        id: 'footprint-cover',
        heading: report.title,
        metadata: report.heroStats.map((stat) => ({
          label: stat.label,
          value: stat.detail ? `${stat.value} (${stat.detail})` : stat.value,
        })),
        blocks: [{ kind: 'text', text: report.subtitle }],
      },
      {
        id: 'footprint-highlights',
        heading: labels.highlightsHeading,
        blocks: [
          {
            kind: 'markdown',
            source: report.highlights
              .map((item) =>
                [
                  `### ${item.eyebrow} — ${item.title}${item.metric ? ` (${item.metric})` : ''}`,
                  item.body,
                ].join('\n\n'),
              )
              .join('\n\n'),
          },
        ],
      },
      {
        id: 'footprint-reflection',
        heading: labels.reflectionHeading,
        blocks: [
          { kind: 'text', text: report.warmInsight },
          {
            kind: 'markdown',
            source: `**${labels.nextStepLabel}:** ${report.nextPeriodSuggestion}`,
          },
        ],
      },
    ],
  };
}
