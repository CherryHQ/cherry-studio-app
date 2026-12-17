import {
  BUILT_IN_FOOTPRINT_REPORT_SKILL_NAME,
  BUILT_IN_HTML_SKILL_NAME,
  BUILT_IN_OFFICE_SKILL_NAME,
  BUILT_IN_SKILL_NAMES,
} from '@cherrystudio/mobile-skills';
import type { TFunction } from 'i18next';

import { isSkillsError, type SkillsError } from '@/shared/contracts/skills';
import type { Skill, SkillPackageIssue, SkillSizeDetails } from '@/shared/data/types/skill';

function builtInDescription(name: string, t: TFunction) {
  if (name === BUILT_IN_OFFICE_SKILL_NAME) return t('skills.builtIn.office');
  if (name === BUILT_IN_HTML_SKILL_NAME) return t('skills.builtIn.html');
  if (name === BUILT_IN_FOOTPRINT_REPORT_SKILL_NAME) return t('skills.builtIn.footprintReport');
}

export function formatSkillDescription(
  skill: Pick<Skill, 'name' | 'source' | 'description'>,
  t: TFunction,
): string {
  if (skill.source === 'builtin') return builtInDescription(skill.name, t) ?? skill.description;
  return skill.description;
}

/** Match the same copy that the library renders, before the service paginates. */
export function matchingBuiltInSkills(query: string, t: TFunction) {
  const search = query.trim().toLowerCase();
  if (!search) return [];
  return BUILT_IN_SKILL_NAMES.filter((name) =>
    builtInDescription(name, t)?.toLowerCase().includes(search),
  );
}

export type SkillErrorSummary = Pick<SkillsError, 'details' | 'issues'> & {
  code: SkillsError['code'] | 'operation-failed';
};

export type SkillFeedbackMessage = { title: string; description?: string };

type SkillIssueMessage = SkillFeedbackMessage & { subject?: string };

const byteUnits = [
  { unit: 'GB', divisor: 1024 ** 3 },
  { unit: 'MB', divisor: 1024 ** 2 },
  { unit: 'KB', divisor: 1024 },
] as const;

export function formatByteSize(
  bytes: number,
  language: string,
  { rounding = 'nearest' }: { rounding?: 'nearest' | 'ceil' } = {},
): string {
  const { unit, divisor } = byteUnits.find(({ divisor }) => bytes >= divisor) ?? {
    unit: 'B',
    divisor: 1,
  };
  const whole = Math.floor(bytes / divisor);
  const remainder = bytes % divisor;
  // Round the remainder in integer hundredths, so exact multiples stay exact.
  const value =
    rounding === 'ceil' ? whole + Math.ceil((remainder * 100) / divisor) / 100 : bytes / divisor;
  return `${value.toLocaleString(language, { maximumFractionDigits: 2 })} ${unit}`;
}

export function toSkillErrorSummary(error: unknown): SkillErrorSummary {
  if (isSkillsError(error)) {
    const { code, details, issues } = error;
    return { code, details, issues };
  }
  return { code: 'operation-failed' };
}

function formatSize(size: SkillSizeDetails, t: TFunction, language: string): string {
  function format(count: number, rounding: 'nearest' | 'ceil') {
    switch (size.unit) {
      case 'bytes':
        return formatByteSize(count, language, { rounding });
      case 'chars':
        return t('skills.size.chars', { count, value: count.toLocaleString(language) });
      case 'files':
        return t('skills.size.files', { count, value: count.toLocaleString(language) });
    }
  }
  const limit = format(size.limit, 'nearest');
  return size.actual === undefined
    ? t('skills.size.limit', { limit })
    : t('skills.size.actualAndLimit', { actual: format(size.actual, 'ceil'), limit });
}

export function formatSkillIssue(
  issue: SkillPackageIssue,
  t: TFunction,
  language: string,
): SkillIssueMessage {
  const { code, size } = issue;
  return {
    title:
      code === 'package-invalid' || code === 'package-too-large'
        ? t(`skills.error.${code}`)
        : t(`skills.issue.${code}`),
    // The missing entry is named in its title. Invalid frontmatter can contain parser diagnostics.
    subject:
      code === 'entry-missing' || code === 'frontmatter-invalid'
        ? undefined
        : (issue.subject ?? undefined),
    description: size ? formatSize(size, t, language) : undefined,
  };
}

function formatPrimaryError(
  { code, details, issues }: SkillErrorSummary,
  t: TFunction,
  language: string,
): SkillFeedbackMessage {
  const issue = issues?.[0];
  if (issue) {
    const { title, subject, description } = formatSkillIssue(issue, t, language);
    return { title, description: [subject, description].filter(Boolean).join(' · ') || undefined };
  }
  if (details?.subject) {
    return {
      title: t('skills.issue.file-too-large'),
      description: `${details.subject} · ${formatSize(details, t, language)}`,
    };
  }
  return {
    title: details?.archive ? t('skills.error.archive-too-large') : t(`skills.error.${code}`),
    description: details ? formatSize(details, t, language) : undefined,
  };
}

export function formatSkillError(
  error: SkillErrorSummary,
  t: TFunction,
  language: string,
): SkillFeedbackMessage {
  const message = formatPrimaryError(error, t, language);
  const additionalCount = (error.issues?.length ?? 0) - 1;
  if (additionalCount <= 0) return message;

  const additional = t('skills.issue.additional', {
    count: additionalCount,
    value: additionalCount.toLocaleString(language),
  });
  return {
    title: message.title,
    description: [message.description, additional].filter(Boolean).join('\n'),
  };
}

export function formatSkillErrorToast(
  error: SkillErrorSummary,
  t: TFunction,
  language: string,
): string {
  const { title, description } = formatPrimaryError(error, t, language);
  return description
    ? `${title.replace(/[.。]$/, '')} · ${description.replace(/[\r\n]+/g, ' ')}`
    : title;
}
