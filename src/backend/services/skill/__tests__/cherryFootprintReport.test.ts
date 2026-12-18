import { BUILT_IN_FOOTPRINT_REPORT_SKILL_NAME } from '@cherrystudio/mobile-skills';
import { getBuiltInSkillFiles } from '@cherrystudio/mobile-skills/files';

import { validateSkillPackage } from '@/backend/services/skill';
import { CHERRY_SKILL_COMPATIBILITY } from '@/shared/data/types/skill';
import { aggregateFootprintPeriod, parseSkillFootprintReportJson } from '@/shared/footprintReport';

const files = getBuiltInSkillFiles(BUILT_IN_FOOTPRINT_REPORT_SKILL_NAME);
const read = (path: string) => new TextDecoder().decode(files.get(path));

describe('cherry-footprint-report built-in Skill', () => {
  it('passes package validation with Cherry Studio compatibility and license', async () => {
    const result = await validateSkillPackage(files, {
      expectedName: BUILT_IN_FOOTPRINT_REPORT_SKILL_NAME,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.package.name).toBe(BUILT_IN_FOOTPRINT_REPORT_SKILL_NAME);
    expect(result.package.compatibility).toBe(CHERRY_SKILL_COMPATIBILITY);
    expect(result.package.manifest.map((entry) => entry.path)).toContain('LICENSE.txt');
  });

  it('reaches every shipped reference markdown file from SKILL.md', () => {
    const entry = read('SKILL.md');
    const links = new Set(entry.match(/references\/[a-z-]+\.md/g) ?? []);
    const shippedRefs = [...files.keys()].filter((path) => path.startsWith('references/')).sort();
    expect([...links].sort()).toEqual(shippedRefs);
  });

  it('keeps the schema example in references/report-schema.md valid for parseSkillFootprintReportJson', () => {
    const schemaGuide = read('references/report-schema.md');
    const jsonBlock = schemaGuide.split('```json\n')[1]?.split('```')[0];
    expect(jsonBlock).toBeTruthy();

    const fallbackSummary = aggregateFootprintPeriod({
      period: 'weekly',
      referenceDate: new Date(2026, 11, 17, 12),
      dailyRecords: [{ date: '2026-12-17', requests: 28 }],
    });
    const parsed = parseSkillFootprintReportJson(jsonBlock!, fallbackSummary);
    expect(parsed.source).toBe('skill-ai');
    expect(parsed.title).toBe('Your Week with Cherry');
    expect(parsed.personaBadge).toBe('Night Owl');
  });
});
