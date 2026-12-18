import {
  BUILT_IN_HTML_SKILL_NAME,
  BUILT_IN_OFFICE_SKILL_NAME,
  BUILT_IN_SOCIAL_RESEARCH_SKILL_NAME,
  type BuiltInSkillName,
} from './catalog';

// Static paths keep each guide in the offline bundle. Read only the requested tree.
const sources = {
  [BUILT_IN_OFFICE_SKILL_NAME]: () => ({
    'SKILL.md': require('../skills/cherry-office/SKILL.md'),
    'LICENSE.txt': require('../skills/cherry-office/LICENSE.txt'),
    'references/presentation.md': require('../skills/cherry-office/references/presentation.md'),
    'references/document.md': require('../skills/cherry-office/references/document.md'),
    'references/workbook.md': require('../skills/cherry-office/references/workbook.md'),
  }),
  [BUILT_IN_HTML_SKILL_NAME]: () => ({
    'SKILL.md': require('../skills/cherry-html/SKILL.md'),
    'LICENSE.txt': require('../skills/cherry-html/LICENSE.txt'),
    'references/visual-design.md': require('../skills/cherry-html/references/visual-design.md'),
    'references/dashboard.md': require('../skills/cherry-html/references/dashboard.md'),
    'references/dashboard-charts.md': require('../skills/cherry-html/references/dashboard-charts.md'),
    'references/dashboard-filters.md': require('../skills/cherry-html/references/dashboard-filters.md'),
    'references/dashboard-styles.md': require('../skills/cherry-html/references/dashboard-styles.md'),
    'references/playground.md': require('../skills/cherry-html/references/playground.md'),
    'templates/code-map.md': require('../skills/cherry-html/templates/code-map.md'),
    'templates/concept-map.md': require('../skills/cherry-html/templates/concept-map.md'),
    'templates/data-explorer.md': require('../skills/cherry-html/templates/data-explorer.md'),
    'templates/design-playground.md': require('../skills/cherry-html/templates/design-playground.md'),
    'templates/diff-review.md': require('../skills/cherry-html/templates/diff-review.md'),
    'templates/document-critique.md': require('../skills/cherry-html/templates/document-critique.md'),
    'references/interactive.md': require('../skills/cherry-html/references/interactive.md'),
    'references/presentation.md': require('../skills/cherry-html/references/presentation.md'),
    'references/delivery.md': require('../skills/cherry-html/references/delivery.md'),
  }),
  [BUILT_IN_SOCIAL_RESEARCH_SKILL_NAME]: () => ({
    'SKILL.md': require('../skills/cherry-social-research/SKILL.md'),
    'LICENSE.txt': require('../skills/cherry-social-research/LICENSE.txt'),
    'references/cross-platform-research.md': require('../skills/cherry-social-research/references/cross-platform-research.md'),
    'references/semi-auto-publishing.md': require('../skills/cherry-social-research/references/semi-auto-publishing.md'),
  }),
} satisfies Record<BuiltInSkillName, () => Record<string, string>>;

export function getBuiltInSkillFiles(name: BuiltInSkillName): ReadonlyMap<string, Uint8Array> {
  const encoder = new TextEncoder();
  return new Map(
    Object.entries(sources[name]()).map(([path, text]) => [path, encoder.encode(text)]),
  );
}
