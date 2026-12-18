import { aggregateFootprintPeriod } from '../aggregator';
import { assertPrivacySafeSummary, redactSummaryPayload, sanitizeDisplayLabel } from '../redaction';
import {
  buildSkillReportPromptInput,
  generateDeterministicFootprintReport,
  parseSkillFootprintReportJson,
} from '../reportGenerator';

describe('privacy redaction', () => {
  it('strips URLs, emails, local paths, HTML tags, and API key patterns from display labels', () => {
    const dirty =
      '<b>Writer</b> sk-1234567890abcdef123456 https://secret.example.com/path alice@example.com /Users/alice/private.txt';
    expect(sanitizeDisplayLabel(dirty)).toBe('Writer');
  });

  it.each([
    'Writer (/Users/alice/private.txt)',
    'Writer [/home/alice/private.txt]',
    'Writer “/tmp/alice/private.txt”',
    "Writer:'/var/alice/private.txt'",
    'Writer，/private/alice/private.txt',
    'Writer [C:\\Users\\alice\\My Documents\\private.txt]',
    'Writer=(D:/alice/private.txt)',
    'Writer: \\\\server\\alice\\private.txt',
  ])('redacts local paths at punctuation boundaries in %s', (name) => {
    expect(() => assertPrivacySafeSummary({ name })).toThrow(/Unredacted sensitive/);
    const label = sanitizeDisplayLabel(name);
    expect(label).toContain('Writer');
    expect(label).not.toMatch(/alice|private\.txt/);
    expect(sanitizeDisplayLabel('provider/model-v2')).toBe('provider/model-v2');
  });

  it('rejects forbidden transcript keys and secret strings via assertPrivacySafeSummary', () => {
    expect(() => assertPrivacySafeSummary({ transcripts: ['hello private world'] })).toThrow(
      /Forbidden private field/,
    );
    expect(() =>
      assertPrivacySafeSummary({
        favoriteAgent: { name: 'Bearer eyJhbGciOiJIUzI1NiJ9', sharePercent: 50, collaborations: 2 },
      }),
    ).toThrow(/Unredacted sensitive value/);
  });
});

describe('aggregateFootprintPeriod & editorial report synthesis', () => {
  const referenceDate = new Date(2026, 11, 17, 12, 0, 0);

  it('aggregates weekly activity, top partners, creations, and guarantees privacy redaction', () => {
    const summary = aggregateFootprintPeriod({
      period: 'weekly',
      referenceDate,
      locale: 'en-US',
      firstRecordAt: new Date(2026, 8, 1, 10, 0, 0).getTime(),
      dailyRecords: [
        { date: '2026-12-17', requests: 10 },
        { date: '2026-12-16', requests: 8 },
        { date: '2026-12-14', requests: 6 },
        { date: '2026-11-01', requests: 99 }, // Outside weekly window
      ],
      agentRankings: [
        { id: 'agent-1', name: 'Writing Studio https://internal.example.com', collaborations: 15 },
        { id: 'agent-2', name: 'Code Reviewer', collaborations: 9 },
      ],
      modelRankings: [
        { id: 'claude-sonnet-4', name: 'claude-sonnet-4', collaborations: 18 },
        { id: 'gpt-5', name: 'gpt-5', collaborations: 6 },
      ],
      invocationSamples: [
        {
          createdAt: new Date(2026, 11, 17, 22, 15).getTime(),
          modality: 'language',
          sourceType: 'agent',
          hasCodeOutput: true,
        },
        {
          createdAt: new Date(2026, 11, 16, 22, 40).getTime(),
          modality: 'image',
          imageCount: 2,
        },
        {
          createdAt: new Date(2026, 11, 16, 23, 5).getTime(),
          modality: 'language',
          sourceType: 'mini-app',
        },
      ],
      totalImages: 3,
      extraCreations: { documents: 2 },
    });

    expect(summary.period).toBe('weekly');
    expect(summary.periodStart).toBe('2026-12-11');
    expect(summary.periodEnd).toBe('2026-12-17');
    expect(summary.totalCollaborations).toBe(24);
    expect(summary.activeDays).toBe(3);
    expect(summary.favoriteAgent).toEqual({
      name: 'Writing Studio',
      collaborations: 15,
      sharePercent: 63,
    });
    expect(summary.favoriteModel).toEqual({
      name: 'claude-sonnet-4',
      collaborations: 18,
      sharePercent: 75,
    });
    expect(summary.rhythm.persona).toBe('night_owl');
    expect(summary.creations).toEqual({
      totalCreations: 7,
      documents: 2,
      images: 3,
      miniApps: 1,
      codeTurns: 1,
    });
    expect(summary.privacy.redacted).toBe(true);
    expect(() => assertPrivacySafeSummary(summary)).not.toThrow();
    expect(() => assertPrivacySafeSummary(redactSummaryPayload(summary))).not.toThrow();

    const promptPayload = buildSkillReportPromptInput(summary, 'Use cherry-footprint-report');
    expect(promptPayload).toContain('cherry-footprint-report');
    expect(promptPayload).not.toContain('internal.example.com');
  });

  it('preserves recorded image zeros and omits unavailable output metrics', () => {
    const input = {
      period: 'daily' as const,
      referenceDate,
      dailyRecords: [{ date: '2026-12-17', requests: 8 }],
      invocationSamples: [
        {
          createdAt: referenceDate.getTime(),
          modality: 'image' as const,
          imageCount: 0,
          requestCount: 8,
        },
      ],
    };
    const summary = aggregateFootprintPeriod(input);
    expect(summary.creations).toEqual({ images: 0, miniApps: 0, totalCreations: 0 });
    expect(
      aggregateFootprintPeriod({
        ...input,
        totalImages: 0,
        invocationSamples: [{ createdAt: referenceDate.getTime(), imageCount: 3 }],
      }).creations.images,
    ).toBe(0);
    const metrics = generateDeterministicFootprintReport(summary).slides[2]?.metrics;
    expect(metrics?.map((metric) => metric.id)).toEqual(['images', 'mini-apps']);
  });

  it('generates a complete deterministic offline report with 4 slides', () => {
    const summary = aggregateFootprintPeriod({
      period: 'yearly',
      referenceDate,
      locale: 'en-US',
      dailyRecords: [{ date: '2026-12-17', requests: 5 }],
    });

    const report = generateDeterministicFootprintReport(summary, undefined, referenceDate);
    expect(report.source).toBe('deterministic-fallback');
    expect(report.slides).toHaveLength(4);
    expect(report.slides.map((slide) => slide.kind)).toEqual([
      'cover',
      'rhythm',
      'creations',
      'insight',
    ]);
  });

  it('parses fenced Skill JSON safely and falls back cleanly on malformed output', () => {
    const summary = aggregateFootprintPeriod({
      period: 'daily',
      referenceDate,
      locale: 'en-US',
      dailyRecords: [{ date: '2026-12-17', requests: 9 }],
    });

    const skillOutput = [
      'Here is your report:',
      '```json',
      JSON.stringify({
        title: '<b>Quiet Breakthrough Day</b>',
        subtitle: 'Nine crisp sessions with Cherry.',
        personaBadge: 'Focus Architect',
        warmInsight: 'You kept every prompt concise and purposeful.',
        nextPeriodSuggestion: 'Turn your research checklist into a reusable Skill.',
        slides: [
          {
            id: 's1',
            kind: 'cover',
            eyebrow: 'DAILY EDITION',
            headline: 'Quiet Breakthrough Day',
            metrics: [{ id: 'c1', label: 'Sessions', value: '9' }],
            body: 'Nine crisp sessions moved the week forward.',
          },
          {
            id: 's2',
            kind: 'insight',
            eyebrow: 'CLOSING',
            headline: 'Keep the cadence',
            metrics: [],
            body: 'Short daily loops compound quickly.',
          },
        ],
      }),
      '```',
    ].join('\n');

    const parsed = parseSkillFootprintReportJson(skillOutput, summary, undefined, referenceDate);
    expect(parsed.source).toBe('skill-ai');
    expect(parsed.title).toBe('Quiet Breakthrough Day');
    expect(parsed.personaBadge).toBe('Focus Architect');
    expect(parsed.slides).toHaveLength(2);

    const fallback = parseSkillFootprintReportJson(
      'not valid json at all',
      summary,
      undefined,
      referenceDate,
    );
    expect(fallback.source).toBe('deterministic-fallback');
    expect(fallback.slides).toHaveLength(4);
  });
});
