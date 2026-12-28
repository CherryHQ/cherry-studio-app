import type { Translate } from '@/frontend/i18n';

import {
  formatSkillCategoryLabel,
  MIN_SKILL_CATEGORY_SIZE,
  rankSkillCategories,
  SKILL_CATEGORY_OTHER,
} from '../skills/skillCategories';

describe('skillCategories', () => {
  it('ranks domains by descending count, folds small domains into Other, and keeps Other last', () => {
    const domains = [
      ...Array(8).fill('Documentation'),
      ...Array(6).fill('Design'),
      ...Array(2).fill('Legal'),
      ...Array(10).fill('Other'),
      ...Array(5).fill('Developer Tools'),
      'Communication',
      '',
    ];

    const ranked = rankSkillCategories(domains, SKILL_CATEGORY_OTHER, MIN_SKILL_CATEGORY_SIZE);

    expect(ranked.order).toEqual(['Documentation', 'Design', 'Developer Tools', 'Other']);
    expect(ranked.resolve('Documentation')).toBe('Documentation');
    expect(ranked.resolve('Legal')).toBe('Other');
    expect(ranked.resolve('Communication')).toBe('Other');
    expect(ranked.resolve('')).toBe('Other');
  });

  it('translates known domains and preserves new upstream domains verbatim', () => {
    const t = ((key: string) => `t:${key}`) as Translate;
    expect(formatSkillCategoryLabel('Developer Tools', t)).toBe(
      't:marketplace.skillCategory.developerTools',
    );
    expect(formatSkillCategoryLabel('Finance & Tax', t)).toBe('Finance & Tax');
  });
});
