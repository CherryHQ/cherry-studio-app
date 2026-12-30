import type { TextKey, Translate } from '@/frontend/i18n';

export const SKILL_CATEGORY_OTHER = 'Other';
/** Skill domains with fewer entries than this fold into `Other`, matching desktop. */
export const MIN_SKILL_CATEGORY_SIZE = 5;

export const SKILL_CATEGORY_TITLE_KEYS: Record<string, TextKey> = {
  'AI & Agents': 'marketplace.skillCategory.aiAgents',
  Automation: 'marketplace.skillCategory.automation',
  Communication: 'marketplace.skillCategory.communication',
  'Data & Analytics': 'marketplace.skillCategory.dataAnalytics',
  Design: 'marketplace.skillCategory.design',
  'Developer Tools': 'marketplace.skillCategory.developerTools',
  Documentation: 'marketplace.skillCategory.documentation',
  Legal: 'marketplace.skillCategory.legal',
  Other: 'marketplace.skillCategory.other',
  'Product & Planning': 'marketplace.skillCategory.productPlanning',
  Productivity: 'marketplace.skillCategory.productivity',
  'Web Development': 'marketplace.skillCategory.webDevelopment',
};

/**
 * Orders categories by item count descending, with `other` last; categories
 * smaller than `minSize` resolve to `other`.
 */
export function rankSkillCategories(
  values: readonly string[],
  other = SKILL_CATEGORY_OTHER,
  minSize = MIN_SKILL_CATEGORY_SIZE,
) {
  const counts = new Map<string, number>();
  for (const raw of values) {
    const value = raw.trim() || other;
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  const resolve = (raw: string) => {
    const value = raw.trim() || other;
    return value !== other && (counts.get(value) ?? 0) >= minSize ? value : other;
  };
  const order = [...counts]
    .filter(([value, count]) => value !== other && count >= minSize)
    .sort(([, a], [, b]) => b - a)
    .map(([value]) => value);
  if (values.some((value) => resolve(value) === other)) order.push(other);
  return { order, resolve };
}

/** Uses the localized label for known domains and preserves new upstream domains verbatim. */
export function formatSkillCategoryLabel(domain: string, t: Translate): string {
  return Object.hasOwn(SKILL_CATEGORY_TITLE_KEYS, domain)
    ? t(SKILL_CATEGORY_TITLE_KEYS[domain]!)
    : domain;
}
