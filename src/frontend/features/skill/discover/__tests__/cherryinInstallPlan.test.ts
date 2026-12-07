import type { SkillInspection } from '@/shared/contracts/skills';

import { planCherryinSkillAction } from '../cherryinInstallPlan';

function inspection(
  candidateId: string,
  options: { hasPackage?: boolean; url?: string } = {},
): SkillInspection {
  const { hasPackage = true, url = `https://cherryin.example/skills/${candidateId}` } = options;
  return {
    candidate: {
      candidateId,
      description: 'Desc',
      name: candidateId,
      source: { kind: 'cherryin', url },
    },
    issues: [],
    package: hasPackage
      ? {
          description: 'Desc',
          files: [],
          name: candidateId,
        }
      : null,
  } as unknown as SkillInspection;
}

describe('planCherryinSkillAction', () => {
  const neverInstalled = () => undefined;

  test('returns feedback when resolution yields no installable candidates', () => {
    expect(
      planCherryinSkillAction({
        checked: [],
        hadInspections: false,
        isCollection: false,
        isInstalled: neverInstalled,
        selected: new Set(),
      }),
    ).toEqual({
      kind: 'feedback',
      messageKey: 'skills.marketplace.noInstallablePackage',
      variant: 'danger',
    });
  });

  test('returns invalidPackage feedback instead of doing nothing when a single skill has no package', () => {
    expect(
      planCherryinSkillAction({
        checked: [inspection('broken', { hasPackage: false })],
        hadInspections: false,
        isCollection: false,
        isInstalled: neverInstalled,
        selected: new Set(),
      }),
    ).toEqual({
      kind: 'feedback',
      messageKey: 'skills.candidate.invalidPackage',
      variant: 'danger',
    });
  });

  test('opens an already-installed single skill or installs a valid single skill', () => {
    const valid = inspection('ok');
    expect(
      planCherryinSkillAction({
        checked: [valid],
        hadInspections: false,
        isCollection: false,
        isInstalled: () => 'skill-123',
        selected: new Set(),
      }),
    ).toEqual({ kind: 'open', skillId: 'skill-123' });

    expect(
      planCherryinSkillAction({
        checked: [valid],
        hadInspections: false,
        isCollection: false,
        isInstalled: neverInstalled,
        selected: new Set(),
      }),
    ).toEqual({ kind: 'install', items: [valid] });
  });

  test('reveals a valid collection on first tap, or reports feedback when nothing is installable', () => {
    const a = inspection('a');
    const b = inspection('b');
    expect(
      planCherryinSkillAction({
        checked: [a, b],
        hadInspections: false,
        isCollection: true,
        isInstalled: neverInstalled,
        selected: new Set(),
      }),
    ).toEqual({ kind: 'reveal_collection' });

    expect(
      planCherryinSkillAction({
        checked: [inspection('x', { hasPackage: false }), inspection('y', { hasPackage: false })],
        hadInspections: false,
        isCollection: true,
        isInstalled: neverInstalled,
        selected: new Set(),
      }),
    ).toEqual({
      kind: 'feedback',
      messageKey: 'skills.candidate.invalidPackage',
      variant: 'danger',
    });
  });

  test('returns feedback instead of installing zero items when no collection skills are selected', () => {
    const a = inspection('a');
    const b = inspection('b');
    expect(
      planCherryinSkillAction({
        checked: [a, b],
        hadInspections: true,
        isCollection: true,
        isInstalled: neverInstalled,
        selected: new Set(),
      }),
    ).toEqual({
      kind: 'feedback',
      messageKey: 'skills.marketplace.selectSkillToInstall',
      variant: 'danger',
    });

    expect(
      planCherryinSkillAction({
        checked: [a, b],
        hadInspections: true,
        isCollection: true,
        isInstalled: neverInstalled,
        selected: new Set(['b']),
      }),
    ).toEqual({ kind: 'install', items: [b] });
  });
});
