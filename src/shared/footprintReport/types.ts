/** Core domain contracts for Cherry Studio's Footprint & AI Report Center. */

export type FootprintPeriod = 'daily' | 'weekly' | 'monthly' | 'yearly';

export type HeatmapIntensity = 0 | 1 | 2 | 3 | 4;

export type PeakRhythmPersonaId =
  | 'early_bird'
  | 'morning_maker'
  | 'afternoon_builder'
  | 'evening_thinker'
  | 'night_owl'
  | 'balanced';

export type FootprintModality = 'language' | 'image' | 'embedding' | 'rerank';

export type FootprintSourceType = 'assistant' | 'agent' | 'mini-app';

export interface DailyActivityRecord {
  /** Local calendar date key (`YYYY-MM-DD`). */
  date: string;
  /** Collaboration/request count for that local day. */
  requests: number;
  /** Optional total tokens for that day (kept secondary). */
  tokens?: number;
  /** Optional generated image count for that day. */
  images?: number;
}

export interface ActivityHeatmapCell {
  date: string;
  count: number;
  tokens: number;
  level: HeatmapIntensity;
  weekIndex: number;
  /** 0 = Sunday .. 6 = Saturday. */
  dayOfWeek: number;
  isInRange: boolean;
  isToday: boolean;
}

export interface ActivityHeatmapWeek {
  weekIndex: number;
  startDate: string;
  /** 0-indexed month number (0..11) when a new month starts in this week column. */
  monthLabelIndex: number | null;
  cells: readonly ActivityHeatmapCell[];
}

export interface ActivityHeatmapModel {
  weeks: readonly ActivityHeatmapWeek[];
  totalDays: number;
  activeDays: number;
  totalCollaborations: number;
  daysTogether: number;
  currentStreak: number;
  longestStreak: number;
  maxDailyCount: number;
  peakDay: { date: string; count: number } | null;
  startDate: string;
  endDate: string;
}

export interface BuildActivityHeatmapInput {
  dailyRecords: readonly DailyActivityRecord[];
  /** Reference "today" date; defaults to current local date. */
  referenceDate?: Date;
  /** Earliest recorded usage timestamp in ms, used to compute `daysTogether`. */
  firstRecordAt?: number | null;
  /** Trailing day span (defaults to 365). */
  spanDays?: number;
}

export interface HourlyRhythmSummary {
  persona: PeakRhythmPersonaId;
  peakHour: number | null;
  peakWindowStart: number | null;
  peakWindowEnd: number | null;
  peakWindowLabel: string | null;
  sampleCount: number;
  /** 24-element array indexed by local hour `0..23`. */
  bucketCounts: readonly number[];
}

export interface FootprintRankedItemInput {
  id?: string | null;
  name?: string | null;
  collaborations: number;
}

export interface FootprintInvocationSample {
  createdAt: string | number;
  modality?: FootprintModality;
  sourceType?: FootprintSourceType | null;
  sourceId?: string | null;
  sourceName?: string | null;
  modelId?: string | null;
  modelName?: string | null;
  imageCount?: number | null;
  requestCount?: number;
  /** Optional lightweight creative flags supplied by callers (never raw content). */
  hasDocumentOutput?: boolean;
  hasCodeOutput?: boolean;
  hasMiniAppOutput?: boolean;
}

export interface CreationOutputsSummary {
  totalCreations: number;
  documents?: number;
  images: number;
  miniApps: number;
  codeTurns?: number;
}

export type RedactedOmittedField =
  | 'transcripts'
  | 'prompts'
  | 'apiKeys'
  | 'filePaths'
  | 'urls'
  | 'personalIdentifiers';

export interface RedactedFootprintSummary {
  schemaVersion: 1;
  period: FootprintPeriod;
  periodStart: string;
  periodEnd: string;
  locale: string;
  daysTogether: number;
  activeDays: number;
  totalCollaborations: number;
  currentStreak: number;
  longestStreak: number;
  peakDay: { date: string; count: number } | null;
  favoriteAgent: { name: string; sharePercent: number; collaborations: number } | null;
  favoriteModel: { name: string; sharePercent: number; collaborations: number } | null;
  rhythm: {
    sampleCount: number;
    persona: PeakRhythmPersonaId;
    peakHour: number | null;
    peakWindowLabel: string | null;
  };
  creations: CreationOutputsSummary;
  privacy: {
    redacted: true;
    omittedFields: readonly RedactedOmittedField[];
  };
}

export interface AggregateFootprintPeriodInput {
  period: FootprintPeriod;
  referenceDate?: Date;
  locale?: string;
  firstRecordAt?: number | null;
  annualActivity?: Pick<ActivityHeatmapModel, 'daysTogether' | 'currentStreak' | 'longestStreak'>;
  dailyRecords: readonly DailyActivityRecord[];
  /** Optional explicit ranked Agent/source buckets from aggregated queries. */
  agentRankings?: readonly FootprintRankedItemInput[];
  /** Optional explicit ranked model buckets from aggregated queries. */
  modelRankings?: readonly FootprintRankedItemInput[];
  /** Optional bounded sample of recent invocations for local-hour rhythm & modality splits. */
  invocationSamples?: readonly FootprintInvocationSample[];
  /** Optional explicit image count from aggregate composition query. */
  totalImages?: number | null;
  /** Optional explicit document/file/mini-app counts from library metadata. */
  extraCreations?: Partial<Omit<CreationOutputsSummary, 'totalCreations'>>;
}

export type ReportCardKind = 'cover' | 'rhythm' | 'creations' | 'insight';

export interface ReportHeroStat {
  id: string;
  label: string;
  value: string;
  detail?: string;
}

export interface ReportHighlight {
  id: string;
  eyebrow: string;
  title: string;
  body: string;
  metric?: string;
}

export interface ReportStorySlide {
  id: string;
  kind: ReportCardKind;
  eyebrow: string;
  headline: string;
  subheadline?: string;
  badge?: string;
  metrics: readonly ReportHeroStat[];
  body: string;
  footnote?: string;
}

export interface FootprintReportDocument {
  schemaVersion: 1;
  period: FootprintPeriod;
  periodLabel: string;
  dateRangeLabel: string;
  generatedAt: string;
  source: 'skill-ai' | 'deterministic-fallback';
  title: string;
  subtitle: string;
  personaBadge: string;
  personaId: PeakRhythmPersonaId;
  heroStats: readonly ReportHeroStat[];
  highlights: readonly ReportHighlight[];
  warmInsight: string;
  nextPeriodSuggestion: string;
  slides: readonly ReportStorySlide[];
}

export interface PeriodWindow {
  period: FootprintPeriod;
  startDate: string;
  endDate: string;
  fromMs: number;
  toMs: number;
}
