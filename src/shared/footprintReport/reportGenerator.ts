import { redactSummaryPayload, sanitizeEditorialText } from './redaction';
import type {
  FootprintPeriod,
  FootprintReportDocument,
  PeakRhythmPersonaId,
  RedactedFootprintSummary,
  ReportCardKind,
  ReportHeroStat,
  ReportHighlight,
  ReportStorySlide,
} from './types';

export interface ReportCopyPack {
  periodLabels: Record<FootprintPeriod, string>;
  periodTitles: Record<FootprintPeriod, string>;
  personaTitles: Record<PeakRhythmPersonaId, string>;
  personaInsights: Record<PeakRhythmPersonaId, string>;
  coverEyebrow: string;
  rhythmEyebrow: string;
  creationsEyebrow: string;
  insightEyebrow: string;
  daysTogetherLabel: string;
  collaborationsLabel: string;
  activeDaysLabel: string;
  streakLabel: string;
  favoriteAgentLabel: string;
  favoriteModelLabel: string;
  peakWindowLabel: string;
  creationsLabel: string;
  imagesLabel: string;
  documentsLabel: string;
  miniAppsLabel: string;
  codeTurnsLabel: string;
  quietPeriodSubtitle: string;
  activePeriodSubtitle: string;
  quietWarmInsight: string;
  quietNextSuggestion: string;
  activeNextSuggestion: string;
  partnerFallback: string;
  privacyFootnote: string;
}

export const DEFAULT_REPORT_COPY: ReportCopyPack = {
  periodLabels: {
    daily: 'Daily Report',
    weekly: 'Weekly Report',
    monthly: 'Monthly Report',
    yearly: 'Annual Report',
  },
  periodTitles: {
    daily: 'Today in Cherry Studio',
    weekly: 'Your Week with Cherry',
    monthly: 'Your Month in Review',
    yearly: 'Your Year with Cherry',
  },
  personaTitles: {
    early_bird: 'Dawn Thinker',
    morning_maker: 'Morning Maker',
    afternoon_builder: 'Afternoon Builder',
    evening_thinker: 'Evening Explorer',
    night_owl: 'Night Owl',
    balanced: 'Steady Collaborator',
  },
  personaInsights: {
    early_bird: 'Your sharpest ideas arrive in the quiet hours before the day speeds up.',
    morning_maker: 'You turn fresh morning focus into crisp plans, drafts, and decisions.',
    afternoon_builder: 'Deep midday momentum is where your clearest breakthroughs happen.',
    evening_thinker: 'When the day winds down, you shift into thoughtful synthesis and reflection.',
    night_owl: 'Late-night quiet is your creative studio—unhurried, focused, and original.',
    balanced: 'Your collaborations flow steadily across the day whenever curiosity strikes.',
  },
  coverEyebrow: 'CHERRY FOOTPRINT',
  rhythmEyebrow: 'ACTIVE RHYTHM',
  creationsEyebrow: 'CREATIONS & OUTPUTS',
  insightEyebrow: 'NEXT CHAPTER',
  daysTogetherLabel: 'Days together',
  collaborationsLabel: 'Collaborations',
  activeDaysLabel: 'Active days',
  streakLabel: 'Active streak',
  favoriteAgentLabel: 'Top partner',
  favoriteModelLabel: 'Go-to model',
  peakWindowLabel: 'Peak hours',
  creationsLabel: 'Creations',
  imagesLabel: 'Images',
  documentsLabel: 'Documents',
  miniAppsLabel: 'Mini apps',
  codeTurnsLabel: 'Code turns',
  quietPeriodSubtitle: 'A quiet stretch—ready whenever your next idea lands.',
  activePeriodSubtitle: 'Every conversation left a trace of curiosity and craft.',
  quietWarmInsight:
    'Even quiet chapters count. Whenever you want to think out loud, Cherry is right here.',
  quietNextSuggestion:
    'Try starting one focused session with your favorite Agent to spark a new streak.',
  activeNextSuggestion:
    'Keep a reusable prompt or Skill for your most frequent workflow to move even faster next period.',
  partnerFallback: 'Cherry Studio',
  privacyFootnote: 'Built from local aggregate counts only — no chat transcripts included.',
};

const VALID_CARD_KINDS = new Set<ReportCardKind>(['cover', 'rhythm', 'creations', 'insight']);

function mergeCopy(overrides?: Partial<ReportCopyPack>): ReportCopyPack {
  if (!overrides) return DEFAULT_REPORT_COPY;
  return {
    ...DEFAULT_REPORT_COPY,
    ...overrides,
    periodLabels: { ...DEFAULT_REPORT_COPY.periodLabels, ...overrides.periodLabels },
    periodTitles: { ...DEFAULT_REPORT_COPY.periodTitles, ...overrides.periodTitles },
    personaTitles: { ...DEFAULT_REPORT_COPY.personaTitles, ...overrides.personaTitles },
    personaInsights: { ...DEFAULT_REPORT_COPY.personaInsights, ...overrides.personaInsights },
  };
}

function createNumberFormatter(locale: string): (value: number) => string {
  try {
    const formatter = new Intl.NumberFormat(locale);
    return (value) => formatter.format(value);
  } catch {
    return (value) => String(value);
  }
}

/**
 * Deterministic offline Wrapped-style report generator.
 * Produces rich editorial cards with zero model or network dependency.
 */
export function generateDeterministicFootprintReport(
  rawSummary: RedactedFootprintSummary,
  copyOverrides?: Partial<ReportCopyPack>,
  now: Date = new Date(),
): FootprintReportDocument {
  const summary = redactSummaryPayload(rawSummary);
  const copy = mergeCopy(copyOverrides);
  const fmt = createNumberFormatter(summary.locale || 'en-US');
  const periodLabel = copy.periodLabels[summary.period];
  const dateRangeLabel =
    summary.periodStart === summary.periodEnd
      ? summary.periodStart
      : `${summary.periodStart} – ${summary.periodEnd}`;
  const personaBadge = copy.personaTitles[summary.rhythm.persona];
  const hasActivity = summary.totalCollaborations > 0;

  const daysTogetherStr = fmt(summary.daysTogether);
  const collaborationsStr = fmt(summary.totalCollaborations);
  const activeDaysStr = fmt(summary.activeDays);
  const streakStr = fmt(summary.currentStreak);
  const creationsStr = fmt(summary.creations.totalCreations);
  const subtitle = hasActivity ? copy.activePeriodSubtitle : copy.quietPeriodSubtitle;
  const warmInsight = hasActivity
    ? copy.personaInsights[summary.rhythm.persona]
    : copy.quietWarmInsight;
  const nextPeriodSuggestion = hasActivity ? copy.activeNextSuggestion : copy.quietNextSuggestion;

  const heroStats: ReportHeroStat[] = [
    {
      id: 'collaborations',
      label: copy.collaborationsLabel,
      value: collaborationsStr,
      detail: `${activeDaysStr} ${copy.activeDaysLabel.toLowerCase()}`,
    },
    {
      id: 'days-together',
      label: copy.daysTogetherLabel,
      value: daysTogetherStr,
      detail: summary.currentStreak > 0 ? `${streakStr} · ${copy.streakLabel}` : undefined,
    },
    {
      id: 'creations',
      label: copy.creationsLabel,
      value: creationsStr,
      detail: summary.rhythm.peakWindowLabel ?? personaBadge,
    },
  ];

  const topPartnerName =
    summary.favoriteAgent?.name ?? summary.favoriteModel?.name ?? copy.partnerFallback;
  const topPartnerShare =
    summary.favoriteAgent?.sharePercent ?? summary.favoriteModel?.sharePercent ?? null;

  const creationEntries = [
    { id: 'images', label: copy.imagesLabel, count: summary.creations.images },
    { id: 'documents', label: copy.documentsLabel, count: summary.creations.documents },
    { id: 'mini-apps', label: copy.miniAppsLabel, count: summary.creations.miniApps },
    { id: 'code-turns', label: copy.codeTurnsLabel, count: summary.creations.codeTurns },
  ] as const;

  const creationsBreakdown =
    creationEntries
      .filter((entry) => entry.count > 0)
      .map((entry) => `${entry.label}: ${fmt(entry.count)}`)
      .join(' · ') || copy.activePeriodSubtitle;

  const highlights: ReportHighlight[] = [
    {
      id: 'partner',
      eyebrow: copy.favoriteAgentLabel,
      title: topPartnerName,
      metric: topPartnerShare !== null ? `${topPartnerShare}%` : undefined,
      body: summary.favoriteModel
        ? `${copy.favoriteModelLabel}: ${summary.favoriteModel.name} (${summary.favoriteModel.sharePercent}%).`
        : copy.activePeriodSubtitle,
    },
    {
      id: 'rhythm',
      eyebrow: copy.rhythmEyebrow,
      title: personaBadge,
      metric: summary.rhythm.peakWindowLabel ?? undefined,
      body: copy.personaInsights[summary.rhythm.persona],
    },
    {
      id: 'creations',
      eyebrow: copy.creationsEyebrow,
      title: `${creationsStr} ${copy.creationsLabel}`,
      metric: summary.peakDay
        ? `${summary.peakDay.date} · ${fmt(summary.peakDay.count)}`
        : undefined,
      body: creationsBreakdown,
    },
  ];

  const title = copy.periodTitles[summary.period];
  const slides: ReportStorySlide[] = [
    {
      id: 'slide-cover',
      kind: 'cover',
      eyebrow: `${copy.coverEyebrow} · ${periodLabel.toUpperCase()}`,
      headline: title,
      subheadline: dateRangeLabel,
      badge: personaBadge,
      metrics: heroStats,
      body: subtitle,
      footnote: copy.privacyFootnote,
    },
    {
      id: 'slide-rhythm',
      kind: 'rhythm',
      eyebrow: copy.rhythmEyebrow,
      headline: personaBadge,
      subheadline: summary.rhythm.peakWindowLabel ?? dateRangeLabel,
      badge: summary.currentStreak > 0 ? `${streakStr} · ${copy.streakLabel}` : undefined,
      metrics: [
        {
          id: 'peak-window',
          label: copy.peakWindowLabel,
          value: summary.rhythm.peakWindowLabel ?? '—',
        },
        { id: 'active-days', label: copy.activeDaysLabel, value: activeDaysStr },
        { id: 'top-partner', label: copy.favoriteAgentLabel, value: topPartnerName },
      ],
      body: copy.personaInsights[summary.rhythm.persona],
    },
    {
      id: 'slide-creations',
      kind: 'creations',
      eyebrow: copy.creationsEyebrow,
      headline: `${creationsStr} ${copy.creationsLabel}`,
      subheadline: summary.favoriteModel?.name ?? topPartnerName,
      metrics: creationEntries.map((entry) => ({
        id: entry.id,
        label: entry.label,
        value: fmt(entry.count),
      })),
      body: creationsBreakdown,
    },
    {
      id: 'slide-insight',
      kind: 'insight',
      eyebrow: copy.insightEyebrow,
      headline: title,
      subheadline: dateRangeLabel,
      badge: personaBadge,
      metrics: [
        { id: 'days-together-closing', label: copy.daysTogetherLabel, value: daysTogetherStr },
        { id: 'collaborations-closing', label: copy.collaborationsLabel, value: collaborationsStr },
      ],
      body: `${warmInsight}\n\n${nextPeriodSuggestion}`,
      footnote: copy.privacyFootnote,
    },
  ];

  return {
    schemaVersion: 1,
    period: summary.period,
    periodLabel,
    dateRangeLabel,
    generatedAt: now.toISOString(),
    source: 'deterministic-fallback',
    title,
    subtitle,
    personaBadge,
    personaId: summary.rhythm.persona,
    heroStats,
    highlights,
    warmInsight,
    nextPeriodSuggestion,
    slides,
  };
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw);
  const candidate = (fenced ? fenced[1] : raw)?.trim();
  if (!candidate) return null;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace < 0 || lastBrace <= firstBrace) return null;
  try {
    const parsed: unknown = JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function readText(obj: Record<string, unknown>, key: string, maxChars: number): string | null {
  const value = obj[key];
  return sanitizeEditorialText(typeof value === 'string' ? value : null, maxChars);
}

function parseRecords<T>(
  raw: unknown,
  max: number,
  min: number,
  fallback: readonly T[],
  map: (record: Record<string, unknown>, index: number) => T | null,
): readonly T[] {
  if (!Array.isArray(raw)) return fallback;
  const parsed: T[] = [];
  for (let index = 0; index < raw.length && parsed.length < max; index += 1) {
    const item = raw[index];
    if (!item || typeof item !== 'object') continue;
    const mapped = map(item as Record<string, unknown>, index);
    if (mapped) parsed.push(mapped);
  }
  return parsed.length >= min ? parsed : fallback;
}

const readMetrics = (raw: unknown, fallback: readonly ReportHeroStat[]) =>
  parseRecords<ReportHeroStat>(raw, 4, 1, fallback, (record, index) => {
    const label = readText(record, 'label', 32);
    const value = readText(record, 'value', 32);
    if (!label || !value) return null;
    const detail = readText(record, 'detail', 48);
    return {
      id: readText(record, 'id', 24) ?? `stat-${index}`,
      label,
      value,
      ...(detail ? { detail } : {}),
    };
  });

const readHighlights = (raw: unknown, fallback: readonly ReportHighlight[]) =>
  parseRecords<ReportHighlight>(raw, 4, 1, fallback, (record, index) => {
    const title = readText(record, 'title', 64);
    const body = readText(record, 'body', 200);
    if (!title || !body) return null;
    const metric = readText(record, 'metric', 36);
    return {
      id: readText(record, 'id', 24) ?? `highlight-${index}`,
      eyebrow: readText(record, 'eyebrow', 32) ?? fallback[index]?.eyebrow ?? 'HIGHLIGHT',
      title,
      body,
      ...(metric ? { metric } : {}),
    };
  });

const readSlides = (raw: unknown, fallback: readonly ReportStorySlide[]) =>
  parseRecords<ReportStorySlide>(raw, 6, 2, fallback, (record, index) => {
    const headline = readText(record, 'headline', 72);
    const body = readText(record, 'body', 280);
    if (!headline || !body) return null;
    const rawKind = typeof record.kind === 'string' ? (record.kind as ReportCardKind) : undefined;
    const subheadline = readText(record, 'subheadline', 64);
    const badge = readText(record, 'badge', 36);
    const footnote = readText(record, 'footnote', 96);
    return {
      id: readText(record, 'id', 24) ?? `slide-${index}`,
      kind:
        rawKind && VALID_CARD_KINDS.has(rawKind) ? rawKind : (fallback[index]?.kind ?? 'insight'),
      eyebrow: readText(record, 'eyebrow', 40) ?? fallback[index]?.eyebrow ?? 'CHERRY FOOTPRINT',
      headline,
      ...(subheadline ? { subheadline } : {}),
      ...(badge ? { badge } : {}),
      metrics: readMetrics(record.metrics, fallback[index]?.metrics ?? []),
      body,
      ...(footnote ? { footnote } : {}),
    };
  });

/**
 * Safely parses JSON generated by the `cherry-footprint-report` Skill, merging with
 * the deterministic fallback whenever fields are missing, invalid, or malformed.
 */
export function parseSkillFootprintReportJson(
  raw: string,
  fallbackSummary: RedactedFootprintSummary,
  copyOverrides?: Partial<ReportCopyPack>,
  now: Date = new Date(),
): FootprintReportDocument {
  const baseline = generateDeterministicFootprintReport(fallbackSummary, copyOverrides, now);
  const parsed = extractJsonObject(raw);
  if (!parsed) return baseline;

  const title = readText(parsed, 'title', 72);
  const warmInsight = readText(parsed, 'warmInsight', 240);
  if (!title && !warmInsight && !Array.isArray(parsed.slides)) return baseline;

  return {
    ...baseline,
    source: 'skill-ai',
    title: title ?? baseline.title,
    subtitle: readText(parsed, 'subtitle', 140) ?? baseline.subtitle,
    personaBadge: readText(parsed, 'personaBadge', 36) ?? baseline.personaBadge,
    heroStats: readMetrics(parsed.heroStats, baseline.heroStats),
    highlights: readHighlights(parsed.highlights, baseline.highlights),
    warmInsight: warmInsight ?? baseline.warmInsight,
    nextPeriodSuggestion:
      readText(parsed, 'nextPeriodSuggestion', 200) ?? baseline.nextPeriodSuggestion,
    slides: readSlides(parsed.slides, baseline.slides),
  };
}

/** Formats a report document into clean editorial Markdown for sharing or export. */
export function formatFootprintReportMarkdown(report: FootprintReportDocument): string {
  const lines: string[] = [
    `# ${report.title}`,
    '',
    `**${report.periodLabel}** · ${report.dateRangeLabel} · ${report.personaBadge}`,
    '',
    `> ${report.subtitle}`,
    '',
  ];

  if (report.heroStats.length > 0) {
    lines.push(
      '## Highlights',
      '',
      ...report.heroStats.map((stat) =>
        stat.detail
          ? `- **${stat.label}**: ${stat.value} (${stat.detail})`
          : `- **${stat.label}**: ${stat.value}`,
      ),
      '',
    );
  }

  for (const highlight of report.highlights) {
    lines.push(`### ${highlight.eyebrow} — ${highlight.title}`);
    if (highlight.metric) lines.push(`_${highlight.metric}_`);
    lines.push('', highlight.body, '');
  }

  lines.push(
    '## Reflection',
    '',
    report.warmInsight,
    '',
    `**Next:** ${report.nextPeriodSuggestion}`,
  );
  return lines.join('\n').trim();
}

/** Builds a compact, privacy-redacted Skill prompt payload for `cherry-footprint-report`. */
export function buildSkillReportPromptInput(rawSummary: RedactedFootprintSummary): string {
  const summary = redactSummaryPayload(rawSummary);
  return [
    'Use the `cherry-footprint-report` Skill to synthesize an editorial Wrapped-style report from this privacy-redacted local footprint summary.',
    'Do not ask for or quote private chat transcripts. Keep every number faithful to the JSON below.',
    '',
    '```json',
    JSON.stringify(summary, null, 2),
    '```',
  ].join('\n');
}
