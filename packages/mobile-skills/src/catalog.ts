/** Stable installation keys and display names. This entry never imports the package files. */
export const BUILT_IN_OFFICE_SKILL_NAME = 'cherry-office';
export const BUILT_IN_HTML_SKILL_NAME = 'cherry-html';
export const BUILT_IN_FOOTPRINT_REPORT_SKILL_NAME = 'cherry-footprint-report';
export const BUILT_IN_SKILL_NAMES = [
  BUILT_IN_OFFICE_SKILL_NAME,
  BUILT_IN_HTML_SKILL_NAME,
  BUILT_IN_FOOTPRINT_REPORT_SKILL_NAME,
] as const;
export type BuiltInSkillName = (typeof BUILT_IN_SKILL_NAMES)[number];
export const BUILT_IN_SKILL_TITLES: Record<BuiltInSkillName, string> = {
  [BUILT_IN_OFFICE_SKILL_NAME]: 'Cherry Office',
  [BUILT_IN_HTML_SKILL_NAME]: 'Cherry HTML',
  [BUILT_IN_FOOTPRINT_REPORT_SKILL_NAME]: 'Cherry Footprint Report',
};
