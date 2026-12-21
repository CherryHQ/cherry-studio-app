/** Stable installation keys, display titles, and i18n description keys. Never imports package files. */
export const BUILT_IN_SKILLS = {
  'cherry-office': {
    title: 'Cherry Office',
    descriptionKey: 'skills.builtIn.office',
  },
  'cherry-html': {
    title: 'Cherry HTML',
    descriptionKey: 'skills.builtIn.html',
  },
  'cherry-avatar': {
    title: 'Cherry Avatar',
    descriptionKey: 'skills.builtIn.avatar',
  },
} as const satisfies Record<string, { readonly title: string; readonly descriptionKey: string }>;

export type BuiltInSkillName = keyof typeof BUILT_IN_SKILLS;
export const BUILT_IN_OFFICE_SKILL_NAME = 'cherry-office' satisfies BuiltInSkillName;
export const BUILT_IN_HTML_SKILL_NAME = 'cherry-html' satisfies BuiltInSkillName;
export const BUILT_IN_AVATAR_SKILL_NAME = 'cherry-avatar' satisfies BuiltInSkillName;
export const BUILT_IN_SKILL_NAMES = [
  BUILT_IN_OFFICE_SKILL_NAME,
  BUILT_IN_HTML_SKILL_NAME,
  BUILT_IN_AVATAR_SKILL_NAME,
] as const satisfies readonly BuiltInSkillName[];

export const BUILT_IN_SKILL_TITLES: Record<BuiltInSkillName, string> = {
  'cherry-office': BUILT_IN_SKILLS['cherry-office'].title,
  'cherry-html': BUILT_IN_SKILLS['cherry-html'].title,
  'cherry-avatar': BUILT_IN_SKILLS['cherry-avatar'].title,
};

export function isBuiltInSkillName(name: string): name is BuiltInSkillName {
  return Object.hasOwn(BUILT_IN_SKILLS, name);
}
