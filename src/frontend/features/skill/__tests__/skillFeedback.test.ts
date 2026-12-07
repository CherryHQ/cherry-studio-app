import type { TFunction } from 'i18next';

import { SkillsError } from '@/shared/contracts/skills';

import {
  formatSkillError,
  formatSkillIssue,
  formatSkillSize,
  toSkillErrorSummary,
} from '../skillFeedback';

const t = ((key: string, params?: Record<string, unknown>) =>
  params ? `${key}:${JSON.stringify(params)}` : key) as unknown as TFunction;

describe('skillFeedback', () => {
  test('formats bytes with ceiling rounding on actual so limit + 1 byte never looks equal to limit', () => {
    expect(formatSkillSize(2 * 1024 * 1024 + 1, 'bytes', t, 'en-US', { roundUp: true })).toBe(
      '2.01 MiB',
    );
    expect(formatSkillSize(2 * 1024 * 1024, 'bytes', t, 'en-US')).toBe('2 MiB');
    expect(formatSkillSize(512 * 1024, 'bytes', t, 'en-US')).toBe('512 KiB');
    expect(formatSkillSize(900, 'bytes', t, 'en-US')).toBe('900 B');
  });

  test('formats file-too-large issues with measured bytes or characters vs limit', () => {
    expect(
      formatSkillIssue(
        {
          code: 'file-too-large',
          subject: 'assets/large.bin',
          actual: 3.5 * 1024 * 1024,
          limit: 2 * 1024 * 1024,
          unit: 'bytes',
        },
        t,
        'en-US',
      ),
    ).toBe(
      'skills.issue.file-too-large.detail:{"subject":"assets/large.bin","actual":"3.5 MiB","limit":"2 MiB"}',
    );

    expect(
      formatSkillIssue(
        {
          code: 'file-too-large',
          subject: 'SKILL.md',
          actual: 28_400,
          limit: 24_000,
          unit: 'chars',
        },
        t,
        'en-US',
      ),
    ).toBe(
      'skills.issue.file-too-large.detail:{"subject":"SKILL.md","actual":"skills.size.chars:{\\"count\\":28400,\\"value\\":\\"28,400\\"}","limit":"skills.size.chars:{\\"count\\":24000,\\"value\\":\\"24,000\\"}"}',
    );

    expect(formatSkillIssue({ code: 'file-too-large', subject: 'legacy.bin' }, t, 'en-US')).toBe(
      'skills.issue.file-too-large:{"subject":"legacy.bin"}',
    );
  });

  test('formats package-too-large issues and errors with actual/limit or limit-only details', () => {
    expect(
      formatSkillIssue(
        {
          code: 'package-too-large',
          subject: String(12 * 1024 * 1024),
          actual: 12 * 1024 * 1024,
          limit: 8 * 1024 * 1024,
          unit: 'bytes',
        },
        t,
        'en-US',
      ),
    ).toBe('skills.issue.package-too-large.detail:{"actual":"12 MiB","limit":"8 MiB"}');

    const withActual = new SkillsError('package-too-large', 'Too big', {
      details: { actual: 70 * 1024 * 1024, limit: 64 * 1024 * 1024, unit: 'bytes' },
    });
    expect(formatSkillError(withActual, t, 'en-US')).toBe(
      'skills.error.package-too-large.detail:{"actual":"70 MiB","limit":"64 MiB"}',
    );
    expect(formatSkillError(toSkillErrorSummary(withActual), t, 'en-US')).toBe(
      'skills.error.package-too-large.detail:{"actual":"70 MiB","limit":"64 MiB"}',
    );

    const limitOnly = new SkillsError('package-too-large', 'Limit exceeded', {
      details: { limit: 64 * 1024 * 1024, unit: 'bytes' },
    });
    expect(formatSkillError(limitOnly, t, 'en-US')).toBe(
      'skills.error.package-too-large.limit:{"limit":"64 MiB"}',
    );

    const generic = new SkillsError('package-too-large', 'Too big');
    expect(formatSkillError(generic, t, 'en-US')).toBe('skills.error.package-too-large');
  });
});
