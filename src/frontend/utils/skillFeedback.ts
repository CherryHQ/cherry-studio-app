import {
  BUILT_IN_SKILL_NAMES,
  BUILT_IN_SKILLS,
  isBuiltInSkillName,
} from '@cherrystudio/mobile-skills';

import type { Translate, LocaleFormat } from '@/frontend/i18n';
import { isSkillsError, type SkillsError } from '@/shared/contracts/skills';
import type { Skill, SkillPackageIssue, SkillSizeDetails } from '@/shared/data/types/skill';

function builtInDescription(name: string, t: Translate) {
  return isBuiltInSkillName(name) ? t(BUILT_IN_SKILLS[name].descriptionKey) : undefined;
}

export function formatSkillDescription(
  skill: Pick<Skill, 'name' | 'source' | 'description'>,
  t: Translate,
): string {
  if (skill.source === 'builtin') return builtInDescription(skill.name, t) ?? skill.description;
  return skill.description;
}

/** Match the same copy that the library renders, before the service paginates. */
export function matchingBuiltInSkills(query: string, t: Translate) {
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
  format: LocaleFormat,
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
  return `${format.number(value, { maximumFractionDigits: 2 })} ${unit}`;
}

export function toSkillErrorSummary(error: unknown): SkillErrorSummary {
  if (isSkillsError(error)) {
    const { code, details, issues } = error;
    return { code, details, issues };
  }
  return { code: 'operation-failed' };
}

function formatSize(size: SkillSizeDetails, t: Translate, format: LocaleFormat): string {
  function formatAmount(count: number, rounding: 'nearest' | 'ceil') {
    switch (size.unit) {
      case 'bytes':
        return formatByteSize(count, format, { rounding });
      case 'chars':
        return t('skills.size.chars', { count, value: format.number(count) });
      case 'files':
        return t('skills.size.files', { count, value: format.number(count) });
    }
  }
  const limit = formatAmount(size.limit, 'nearest');
  return size.actual === undefined
    ? t('skills.size.limit', { limit })
    : t('skills.size.actualAndLimit', { actual: formatAmount(size.actual, 'ceil'), limit });
}

export function formatSkillIssue(
  issue: SkillPackageIssue,
  t: Translate,
  format: LocaleFormat,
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
    description: size ? formatSize(size, t, format) : undefined,
  };
}

function formatPrimaryError(
  { code, details, issues }: SkillErrorSummary,
  t: Translate,
  format: LocaleFormat,
): SkillFeedbackMessage {
  const issue = issues?.[0];
  if (issue) {
    const { title, subject, description } = formatSkillIssue(issue, t, format);
    return { title, description: [subject, description].filter(Boolean).join(' · ') || undefined };
  }
  if (details?.subject) {
    return {
      title: t('skills.issue.file-too-large'),
      description: `${details.subject} · ${formatSize(details, t, format)}`,
    };
  }
  return {
    title: details?.archive ? t('skills.error.archive-too-large') : t(`skills.error.${code}`),
    description: details ? formatSize(details, t, format) : undefined,
  };
}

export function formatSkillError(
  error: SkillErrorSummary,
  t: Translate,
  format: LocaleFormat,
): SkillFeedbackMessage {
  const message = formatPrimaryError(error, t, format);
  const additionalCount = (error.issues?.length ?? 0) - 1;
  if (additionalCount <= 0) return message;

  const additional = t('skills.issue.additional', {
    count: additionalCount,
    value: format.number(additionalCount),
  });
  return {
    title: message.title,
    description: [message.description, additional].filter(Boolean).join('\n'),
  };
}

export function formatSkillErrorToast(
  error: SkillErrorSummary,
  t: Translate,
  format: LocaleFormat,
): string {
  const { title, description } = formatPrimaryError(error, t, format);
  return description
    ? `${title.replace(/[.。]$/, '')} · ${description.replace(/[\r\n]+/g, ' ')}`
    : title;
}
