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

function formatNumber(value: number, locale: string): string {
  try {
    return new Intl.NumberFormat(locale).format(value);
  } catch {
    return String(value);
  }
}

function formatDateRange(start: string, end: string): string {
  return start === end ? start : `${start} – ${end}`;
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
  const locale = summary.locale || 'en-US';
  const periodLabel = copy.periodLabels[summary.period];
  const dateRangeLabel = formatDateRange(summary.periodStart, summary.periodEnd);
  const personaBadge = copy.personaTitles[summary.rhythm.persona];
  const hasActivity = summary.totalCollaborations > 0;

  const daysTogetherStr = formatNumber(summary.daysTogether, locale);
  const collaborationsStr = formatNumber(summary.totalCollaborations, locale);
  const activeDaysStr = formatNumber(summary.activeDays, locale);
  const streakStr = formatNumber(summary.currentStreak, locale);
  const creationsStr = formatNumber(summary.creations.totalCreations, locale);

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
        ? `${summary.peakDay.date} · ${formatNumber(summary.peakDay.count, locale)}`
        : undefined,
      body:
        [
          summary.creations.images > 0
            ? `${copy.imagesLabel}: ${formatNumber(summary.creations.images, locale)}`
            : null,
          summary.creations.documents > 0
            ? `${copy.documentsLabel}: ${formatNumber(summary.creations.documents, locale)}`
            : null,
          summary.creations.miniApps > 0
            ? `${copy.miniAppsLabel}: ${formatNumber(summary.creations.miniApps, locale)}`
            : null,
          summary.creations.codeTurns > 0
            ? `${copy.codeTurnsLabel}: ${formatNumber(summary.creations.codeTurns, locale)}`
            : null,
        ]
          .filter(Boolean)
          .join(' · ') || copy.activePeriodSubtitle,
    },
  ];

  const warmInsight = hasActivity
    ? copy.personaInsights[summary.rhythm.persona]
    : copy.quietWarmInsight;
  const nextPeriodSuggestion = hasActivity ? copy.activeNextSuggestion : copy.quietNextSuggestion;

  const slides: ReportStorySlide[] = [
    {
      id: 'slide-cover',
      kind: 'cover',
      eyebrow: `${copy.coverEyebrow} · ${periodLabel.toUpperCase()}`,
      headline: copy.periodTitles[summary.period],
      subheadline: dateRangeLabel,
      badge: personaBadge,
      metrics: heroStats,
      body: hasActivity ? copy.activePeriodSubtitle : copy.quietPeriodSubtitle,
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
        {
          id: 'active-days',
          label: copy.activeDaysLabel,
          value: activeDaysStr,
        },
        {
          id: 'top-partner',
          label: copy.favoriteAgentLabel,
          value: topPartnerName,
        },
      ],
      body: copy.personaInsights[summary.rhythm.persona],
    },
    {
      id: 'slide-creations',
      kind: 'creations',
      eyebrow: copy.creationsEyebrow,
      headline: `${creationsStr} ${copy.creationsLabel}`,
      subheadline: summary.favoriteModel?.name ?? topPartnerName,
      metrics: [
        {
          id: 'images',
          label: copy.imagesLabel,
          value: formatNumber(summary.creations.images, locale),
        },
        {
          id: 'documents',
          label: copy.documentsLabel,
          value: formatNumber(summary.creations.documents, locale),
        },
        {
          id: 'mini-apps',
          label: copy.miniAppsLabel,
          value: formatNumber(summary.creations.miniApps, locale),
        },
        {
          id: 'code-turns',
          label: copy.codeTurnsLabel,
          value: formatNumber(summary.creations.codeTurns, locale),
        },
      ],
      body: highlights[2]!.body,
    },
    {
      id: 'slide-insight',
      kind: 'insight',
      eyebrow: copy.insightEyebrow,
      headline: copy.periodTitles[summary.period],
      subheadline: dateRangeLabel,
      badge: personaBadge,
      metrics: [
        {
          id: 'days-together-closing',
          label: copy.daysTogetherLabel,
          value: daysTogetherStr,
        },
        {
          id: 'collaborations-closing',
          label: copy.collaborationsLabel,
          value: collaborationsStr,
        },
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
    title: copy.periodTitles[summary.period],
    subtitle: hasActivity ? copy.activePeriodSubtitle : copy.quietPeriodSubtitle,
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

const VALID_CARD_KINDS = new Set<ReportCardKind>(['cover', 'rhythm', 'creations', 'insight']);

function readMetrics(raw: unknown, fallback: readonly ReportHeroStat[]): readonly ReportHeroStat[] {
  if (!Array.isArray(raw)) return fallback;
  const parsed: ReportHeroStat[] = [];
  for (let index = 0; index < raw.length && parsed.length < 4; index += 1) {
    const item = raw[index];
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const label = sanitizeEditorialText(typeof record.label === 'string' ? record.label : null, 32);
    const value = sanitizeEditorialText(typeof record.value === 'string' ? record.value : null, 32);
    if (!label || !value) continue;
    const detail = sanitizeEditorialText(
      typeof record.detail === 'string' ? record.detail : null,
      48,
    );
    parsed.push({
      id:
        sanitizeEditorialText(typeof record.id === 'string' ? record.id : null, 24) ??
        `stat-${index}`,
      label,
      value,
      ...(detail ? { detail } : {}),
    });
  }
  return parsed.length > 0 ? parsed : fallback;
}

function readHighlights(
  raw: unknown,
  fallback: readonly ReportHighlight[],
): readonly ReportHighlight[] {
  if (!Array.isArray(raw)) return fallback;
  const parsed: ReportHighlight[] = [];
  for (let index = 0; index < raw.length && parsed.length < 4; index += 1) {
    const item = raw[index];
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const title = sanitizeEditorialText(typeof record.title === 'string' ? record.title : null, 64);
    const body = sanitizeEditorialText(typeof record.body === 'string' ? record.body : null, 200);
    if (!title || !body) continue;
    const eyebrow =
      sanitizeEditorialText(typeof record.eyebrow === 'string' ? record.eyebrow : null, 32) ??
      fallback[index]?.eyebrow ??
      'HIGHLIGHT';
    const metric = sanitizeEditorialText(
      typeof record.metric === 'string' ? record.metric : null,
      36,
    );
    parsed.push({
      id:
        sanitizeEditorialText(typeof record.id === 'string' ? record.id : null, 24) ??
        `highlight-${index}`,
      eyebrow,
      title,
      body,
      ...(metric ? { metric } : {}),
    });
  }
  return parsed.length > 0 ? parsed : fallback;
}

function readSlides(
  raw: unknown,
  fallback: readonly ReportStorySlide[],
): readonly ReportStorySlide[] {
  if (!Array.isArray(raw)) return fallback;
  const parsed: ReportStorySlide[] = [];
  for (let index = 0; index < raw.length && parsed.length < 6; index += 1) {
    const item = raw[index];
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const headline = sanitizeEditorialText(
      typeof record.headline === 'string' ? record.headline : null,
      72,
    );
    const body = sanitizeEditorialText(typeof record.body === 'string' ? record.body : null, 280);
    if (!headline || !body) continue;
    const rawKind = typeof record.kind === 'string' ? (record.kind as ReportCardKind) : undefined;
    const kind: ReportCardKind =
      rawKind && VALID_CARD_KINDS.has(rawKind) ? rawKind : (fallback[index]?.kind ?? 'insight');
    const eyebrow =
      sanitizeEditorialText(typeof record.eyebrow === 'string' ? record.eyebrow : null, 40) ??
      fallback[index]?.eyebrow ??
      'CHERRY FOOTPRINT';
    const subheadline = sanitizeEditorialText(
      typeof record.subheadline === 'string' ? record.subheadline : null,
      64,
    );
    const badge = sanitizeEditorialText(typeof record.badge === 'string' ? record.badge : null, 36);
    const footnote = sanitizeEditorialText(
      typeof record.footnote === 'string' ? record.footnote : null,
      96,
    );
    parsed.push({
      id:
        sanitizeEditorialText(typeof record.id === 'string' ? record.id : null, 24) ??
        `slide-${index}`,
      kind,
      eyebrow,
      headline,
      ...(subheadline ? { subheadline } : {}),
      ...(badge ? { badge } : {}),
      metrics: readMetrics(record.metrics, fallback[index]?.metrics ?? []),
      body,
      ...(footnote ? { footnote } : {}),
    });
  }
  return parsed.length >= 2 ? parsed : fallback;
}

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

  const title = sanitizeEditorialText(typeof parsed.title === 'string' ? parsed.title : null, 72);
  const subtitle = sanitizeEditorialText(
    typeof parsed.subtitle === 'string' ? parsed.subtitle : null,
    140,
  );
  const personaBadge = sanitizeEditorialText(
    typeof parsed.personaBadge === 'string' ? parsed.personaBadge : null,
    36,
  );
  const warmInsight = sanitizeEditorialText(
    typeof parsed.warmInsight === 'string' ? parsed.warmInsight : null,
    240,
  );
  const nextPeriodSuggestion = sanitizeEditorialText(
    typeof parsed.nextPeriodSuggestion === 'string' ? parsed.nextPeriodSuggestion : null,
    200,
  );

  const hasMeaningfulAiCopy = Boolean(title || warmInsight || Array.isArray(parsed.slides));
  if (!hasMeaningfulAiCopy) return baseline;

  return {
    ...baseline,
    source: 'skill-ai',
    title: title ?? baseline.title,
    subtitle: subtitle ?? baseline.subtitle,
    personaBadge: personaBadge ?? baseline.personaBadge,
    heroStats: readMetrics(parsed.heroStats, baseline.heroStats),
    highlights: readHighlights(parsed.highlights, baseline.highlights),
    warmInsight: warmInsight ?? baseline.warmInsight,
    nextPeriodSuggestion: nextPeriodSuggestion ?? baseline.nextPeriodSuggestion,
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
    lines.push('## Highlights', '');
    for (const stat of report.heroStats) {
      lines.push(
        stat.detail
          ? `- **${stat.label}**: ${stat.value} (${stat.detail})`
          : `- **${stat.label}**: ${stat.value}`,
      );
    }
    lines.push('');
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
