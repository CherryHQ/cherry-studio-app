import { createInstance } from 'i18next';

import { formatForLocale } from '@/frontend/i18n/format';
import en from '@/frontend/i18n/locales/en-us.json';
import zh from '@/frontend/i18n/locales/zh-cn.json';
import { SkillsError } from '@/shared/contracts/skills';
import type { SkillPackageIssue } from '@/shared/data/types/skill';

import {
  formatByteSize,
  formatSkillDescription,
  formatSkillError,
  formatSkillErrorToast,
  formatSkillIssue,
  matchingBuiltInSkills,
  toSkillErrorSummary,
} from '../skillFeedback';

const i18n = createInstance();
beforeAll(async () => {
  await i18n.init({
    lng: 'en-US',
    keySeparator: false,
    interpolation: { escapeValue: false },
    resources: { 'en-US': { translation: en }, 'zh-CN': { translation: zh } },
  });
});

test.each<[number, string]>([
  [0, '0 B'],
  [512, '512 B'],
  [1024, '1 KB'],
  [1536, '1.5 KB'],
  [1_572_864, '1.5 MB'],
  [2_097_152, '2 MB'],
  [8_388_608, '8 MB'],
  [33_554_432, '32 MB'],
  [67_108_864, '64 MB'],
  [1_073_741_824, '1 GB'],
])('formats %i bytes as %s, including exact limits in ceiling mode', (bytes, expected) => {
  expect(formatByteSize(bytes, formatForLocale('en-US'))).toBe(expected);
  expect(formatByteSize(bytes, formatForLocale('en-US'), { rounding: 'ceil' })).toBe(expected);
});

test.each<[number, string, string]>([
  [2_097_153, '2 MB', '2.01 MB'],
  [8_388_609, '8 MB', '8.01 MB'],
])('rounds %i bytes up for an actual measurement', (bytes, nearest, ceil) => {
  expect(formatByteSize(bytes, formatForLocale('en-US'))).toBe(nearest);
  expect(formatByteSize(bytes, formatForLocale('en-US'), { rounding: 'ceil' })).toBe(ceil);
});

test.each([
  ['cherry-office', '演示文稿'],
  ['cherry-html', 'HTML'],
  ['cherry-miniapp', '小程序'],
])('localizes app-owned %s without relabeling user skills', (name, label) => {
  const skill = { name, description: 'Custom instructions' };
  const t = i18n.getFixedT('zh-CN');
  const description = formatSkillDescription({ ...skill, source: 'builtin' }, t);
  expect(description).toContain('官方内置');
  expect(description).toContain(label);
  expect(formatSkillDescription({ ...skill, source: 'marketplace' }, t)).toBe(skill.description);
});

test('matches only the current localized built-in descriptions for library queries', () => {
  const zh = i18n.getFixedT('zh-CN');
  const en = i18n.getFixedT('en-US');
  expect(matchingBuiltInSkills(' 演示文稿 ', zh)).toEqual(['cherry-office']);
  expect(matchingBuiltInSkills('演示文稿', en)).toEqual([]);
  expect(matchingBuiltInSkills('网页文件', zh)).toEqual(['cherry-html']);
  expect(matchingBuiltInSkills('官方内置', zh).sort()).toEqual([
    'cherry-html',
    'cherry-miniapp',
    'cherry-office',
  ]);
  expect(matchingBuiltInSkills('eXcEl', en)).toEqual(['cherry-office']);
  expect(matchingBuiltInSkills('   ', zh)).toEqual([]);
});

test('uses the active language for decimal separators', () => {
  expect(formatByteSize(1_572_864, formatForLocale('fr-FR'))).toBe('1,5 MB');
});

test.each<[SkillPackageIssue, string, string, string]>([
  [
    { code: 'too-many-files', subject: null, size: { actual: 201, limit: 200, unit: 'files' } },
    'The package has too many files.',
    'Actual 201 files · Limit 200 files',
    'The package has too many files · Actual 201 files · Limit 200 files',
  ],
  [
    {
      code: 'file-too-large',
      subject: 'assets/large.bin',
      size: { actual: 2_097_153, limit: 2_097_152, unit: 'bytes' },
    },
    'File too large',
    'Actual 2.01 MB · Limit 2 MB',
    'File too large · assets/large.bin · Actual 2.01 MB · Limit 2 MB',
  ],
  [
    {
      code: 'file-too-large',
      subject: 'SKILL.md',
      size: { actual: 28_400, limit: 24_000, unit: 'chars' },
    },
    'File too large',
    'Actual 28,400 characters · Limit 24,000 characters',
    'File too large · SKILL.md · Actual 28,400 characters · Limit 24,000 characters',
  ],
  [
    {
      code: 'package-too-large',
      subject: null,
      size: { actual: 8_388_609, limit: 8_388_608, unit: 'bytes' },
    },
    'The Skill package is too large.',
    'Actual 8.01 MB · Limit 8 MB',
    'The Skill package is too large · Actual 8.01 MB · Limit 8 MB',
  ],
])(
  'formats size issue %j for rows, error states and toasts',
  (issue, title, description, toast) => {
    const error = toSkillErrorSummary(
      new SkillsError('package-invalid', 'Validation failed', { issues: [issue] }),
    );
    expect(formatSkillIssue(issue, i18n.t, formatForLocale('en-US'))).toEqual({
      title,
      description,
      subject: issue.subject ?? undefined,
    });
    expect(formatSkillError(error, i18n.t, formatForLocale('en-US'))).toEqual({
      title,
      description: issue.subject ? `${issue.subject} · ${description}` : description,
    });
    expect(formatSkillErrorToast(error, i18n.t, formatForLocale('en-US'))).toBe(toast);
  },
);

test.each([
  [
    { limit: 2_097_152, unit: 'bytes', subject: 'notes/SKILL.md' },
    'File too large',
    'notes/SKILL.md · Limit 2 MB',
    'File too large · notes/SKILL.md · Limit 2 MB',
  ],
  [
    { limit: 67_108_864, unit: 'bytes', archive: true },
    'The Skill ZIP archive is too large.',
    'Limit 64 MB',
    'The Skill ZIP archive is too large · Limit 64 MB',
  ],
  [
    { actual: 8_388_609, limit: 8_388_608, unit: 'bytes' },
    'The Skill package is too large.',
    'Actual 8.01 MB · Limit 8 MB',
    'The Skill package is too large · Actual 8.01 MB · Limit 8 MB',
  ],
] satisfies [SkillsError['details'], string, string, string][])(
  'formats preflight error %j without inventing measurements',
  (details, title, description, toast) => {
    const summary = toSkillErrorSummary(
      new SkillsError('package-too-large', 'Too large', { details }),
    );
    expect(summary.details).toEqual(details);
    expect(formatSkillError(summary, i18n.t, formatForLocale('en-US'))).toEqual({
      title,
      description,
    });
    expect(formatSkillErrorToast(summary, i18n.t, formatForLocale('en-US'))).toBe(toast);
  },
);

test('summarizes secondary issues beneath the primary reason', () => {
  const issues = [
    {
      code: 'file-too-large',
      subject: 'notes/SKILL.md',
      size: { limit: 2_097_152, unit: 'bytes' },
    },
    { code: 'path-unsafe', subject: '../unsafe.md' },
  ] satisfies SkillPackageIssue[];
  const summary = toSkillErrorSummary(new SkillsError('package-invalid', 'Invalid', { issues }));

  expect(summary.issues).toEqual(issues);
  expect(formatSkillError(summary, i18n.t, formatForLocale('en-US'))).toEqual({
    title: 'File too large',
    description: 'notes/SKILL.md · Limit 2 MB\n1 more issue',
  });
  expect(formatSkillErrorToast(summary, i18n.t, formatForLocale('en-US'))).toBe(
    'File too large · notes/SKILL.md · Limit 2 MB',
  );
});

test('formats the Chinese title and limits as separate text', () => {
  const t = i18n.getFixedT('zh-CN');
  const summary = {
    code: 'package-too-large',
    details: { actual: 8_388_609, limit: 8_388_608, unit: 'bytes' },
  } as const;
  expect(formatSkillError(summary, t, formatForLocale('zh-CN'))).toEqual({
    title: '技能包过大',
    description: '当前 8.01 MB · 上限 8 MB',
  });
});

test('falls back to operation-failed for an unknown error', () => {
  const summary = toSkillErrorSummary(new Error('Internal failure'));
  const title = 'The Skill request could not be completed. Try again.';
  expect(summary).toEqual({ code: 'operation-failed' });
  expect(formatSkillError(summary, i18n.t, formatForLocale('en-US'))).toEqual({ title });
  expect(formatSkillErrorToast(summary, i18n.t, formatForLocale('en-US'))).toBe(title);
});
