import type { TFunction } from 'i18next';

import {
  isSkillsError,
  type SkillsErrorCode,
  type SkillSizeDetails,
} from '@/shared/contracts/skills';
import type { SkillPackageIssue, SkillSizeUnit } from '@/shared/data/types/skill';

export type SkillErrorSummary = {
  code: SkillsErrorCode;
  details?: SkillSizeDetails;
};

export function toSkillErrorSummary(error: unknown): SkillErrorSummary {
  if (isSkillsError(error)) {
    return error.details ? { code: error.code, details: error.details } : { code: error.code };
  }
  return { code: 'source-unreachable' };
}

function isSkillErrorSummary(value: unknown): value is SkillErrorSummary {
  return (
    value !== null &&
    typeof value === 'object' &&
    !(value instanceof Error) &&
    'code' in value &&
    typeof (value as { code?: unknown }).code === 'string'
  );
}

const KIB = 1024;
const MIB = 1024 * 1024;

function formatBinaryBytes(bytes: number, language: string, roundUp: boolean): string {
  if (bytes >= MIB) {
    const raw = bytes / MIB;
    const rounded = roundUp ? Math.ceil(raw * 100 - 1e-9) / 100 : Math.round(raw * 100) / 100;
    return `${rounded.toLocaleString(language, { maximumFractionDigits: 2 })} MiB`;
  }
  if (bytes >= KIB) {
    const raw = bytes / KIB;
    const rounded = roundUp ? Math.ceil(raw * 100 - 1e-9) / 100 : Math.round(raw * 100) / 100;
    return `${rounded.toLocaleString(language, { maximumFractionDigits: 2 })} KiB`;
  }
  return `${bytes.toLocaleString(language)} B`;
}

export function formatSkillSize(
  value: number,
  unit: SkillSizeUnit,
  t: TFunction,
  language: string,
  options: { roundUp?: boolean } = {},
): string {
  switch (unit) {
    case 'bytes':
      return formatBinaryBytes(value, language, options.roundUp === true);
    case 'chars':
      return t('skills.size.chars', { count: value, value: value.toLocaleString(language) });
    case 'files':
      return t('skills.size.files', { count: value, value: value.toLocaleString(language) });
  }
}

export function formatSkillIssue(issue: SkillPackageIssue, t: TFunction, language: string): string {
  if (
    issue.code === 'file-too-large' &&
    issue.actual !== undefined &&
    issue.limit !== undefined &&
    issue.unit
  ) {
    return t('skills.issue.file-too-large.detail', {
      subject: issue.subject ?? '',
      actual: formatSkillSize(issue.actual, issue.unit, t, language, { roundUp: true }),
      limit: formatSkillSize(issue.limit, issue.unit, t, language),
    });
  }
  if (
    issue.code === 'package-too-large' &&
    issue.actual !== undefined &&
    issue.limit !== undefined &&
    issue.unit
  ) {
    return t('skills.issue.package-too-large.detail', {
      actual: formatSkillSize(issue.actual, issue.unit, t, language, { roundUp: true }),
      limit: formatSkillSize(issue.limit, issue.unit, t, language),
    });
  }
  return t(`skills.issue.${issue.code}`, { subject: issue.subject ?? '' });
}

export function formatSkillError(
  error: unknown | SkillErrorSummary,
  t: TFunction,
  language: string,
): string {
  const summary = isSkillErrorSummary(error) ? error : toSkillErrorSummary(error);
  if (summary.code === 'package-too-large' && summary.details) {
    const limit = formatSkillSize(summary.details.limit, summary.details.unit, t, language);
    if (summary.details.actual !== undefined) {
      const actual = formatSkillSize(summary.details.actual, summary.details.unit, t, language, {
        roundUp: true,
      });
      return t('skills.error.package-too-large.detail', { actual, limit });
    }
    return t('skills.error.package-too-large.limit', { limit });
  }
  return t(`skills.error.${summary.code}`);
}
