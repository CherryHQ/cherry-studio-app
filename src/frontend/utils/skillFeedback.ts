import type { TFunction } from 'i18next';

import { isSkillsError, type SkillsError } from '@/shared/contracts/skills';
import type { SkillPackageIssue, SkillSizeDetails } from '@/shared/data/types/skill';

export type SkillErrorSummary = Pick<SkillsError, 'code' | 'details' | 'issues'>;

export function toSkillErrorSummary(error: unknown): SkillErrorSummary {
  if (isSkillsError(error)) {
    const { code, details, issues } = error;
    return { code, details, issues };
  }
  return { code: 'source-unreachable' };
}

function formatSize(size: SkillSizeDetails, t: TFunction, language: string): string {
  const format = (count: number) => {
    const value = count.toLocaleString(language);
    switch (size.unit) {
      case 'bytes':
        return `${value} B`;
      case 'chars':
        return t('skills.size.chars', { count, value });
      case 'files':
        return t('skills.size.files', { count, value });
    }
  };
  const limit = format(size.limit);
  return size.actual === undefined
    ? t('skills.size.limit', { limit })
    : t('skills.size.actualAndLimit', { actual: format(size.actual), limit });
}

export function formatSkillIssue(issue: SkillPackageIssue, t: TFunction, language: string): string {
  const message =
    issue.code === 'package-invalid'
      ? t('skills.error.package-invalid')
      : t(`skills.issue.${issue.code}`, { subject: issue.subject ?? '' });
  return issue.size ? `${message} ${formatSize(issue.size, t, language)}` : message;
}

export function formatSkillError(error: SkillErrorSummary, t: TFunction, language: string): string {
  if (error.issues?.length) {
    return error.issues.map((issue) => formatSkillIssue(issue, t, language)).join('\n');
  }
  const { details } = error;
  if (!details) return t(`skills.error.${error.code}`);
  const message = details.subject
    ? t('skills.issue.file-too-large', { subject: details.subject })
    : details.archive
      ? t('skills.error.archive-too-large')
      : t(`skills.error.${error.code}`);
  return `${message} ${formatSize(details, t, language)}`;
}
