import { createInstance } from 'i18next';

import en from '@/frontend/i18n/locales/en-us.json';
import { SkillsError } from '@/shared/contracts/skills';
import type { SkillPackageIssue } from '@/shared/data/types/skill';

import { formatSkillError, formatSkillIssue, toSkillErrorSummary } from '../skillFeedback';

const i18n = createInstance();
beforeAll(async () => {
  await i18n.init({
    lng: 'en-US',
    keySeparator: false,
    interpolation: { escapeValue: false },
    resources: { 'en-US': { translation: en } },
  });
});

test.each<[SkillPackageIssue, string]>([
  [
    { code: 'too-many-files', subject: null, size: { actual: 201, limit: 200, unit: 'files' } },
    'The package has too many files. (Actual 201 files · Limit 200 files)',
  ],
  [
    {
      code: 'file-too-large',
      subject: 'assets/large.bin',
      size: { actual: 2_097_153, limit: 2_097_152, unit: 'bytes' },
    },
    'File too large: assets/large.bin. (Actual 2,097,153 B · Limit 2,097,152 B)',
  ],
  [
    {
      code: 'file-too-large',
      subject: 'SKILL.md',
      size: { actual: 28_400, limit: 24_000, unit: 'chars' },
    },
    'File too large: SKILL.md. (Actual 28,400 characters · Limit 24,000 characters)',
  ],
  [
    {
      code: 'package-too-large',
      subject: null,
      size: { actual: 8_388_609, limit: 8_388_608, unit: 'bytes' },
    },
    'The package exceeds the size limit. (Actual 8,388,609 B · Limit 8,388,608 B)',
  ],
])('formats size issue %j with the exact value and limit', (issue, message) => {
  expect(formatSkillIssue(issue, i18n.t, 'en-US')).toBe(message);
});

test.each([
  [
    { limit: 2_097_152, unit: 'bytes', subject: 'notes/SKILL.md' },
    'File too large: notes/SKILL.md. (Limit 2,097,152 B)',
  ],
  [
    { limit: 33_554_432, unit: 'bytes', archive: true },
    'The Skill ZIP archive is too large. (Limit 33,554,432 B)',
  ],
  [
    { actual: 8_500_000, limit: 8_388_608, unit: 'bytes' },
    'The Skill package is too large. (Actual 8,500,000 B · Limit 8,388,608 B)',
  ],
] satisfies [SkillsError['details'], string][])(
  'formats size error %j without inventing measurements',
  (details, message) => {
    const error = new SkillsError('package-too-large', 'Too large', { details });
    expect(formatSkillError(toSkillErrorSummary(error), i18n.t, 'en-US')).toBe(message);
  },
);
