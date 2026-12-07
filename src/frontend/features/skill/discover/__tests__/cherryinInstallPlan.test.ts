import type { SkillInspection } from '@/shared/contracts/skills';

import {
  planCherryinSkillAction,
  skillErrorTranslationKey,
  summarizeCherryinInstallOutcome,
} from '../cherryinInstallPlan';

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

describe('summarizeCherryinInstallOutcome', () => {
  test('reports candidate-expired with danger toast and footer error key', () => {
    expect(
      summarizeCherryinInstallOutcome({
        itemsCount: 1,
        installedSkillIds: [],
        failures: { 'cand-1': 'candidate-expired' },
        isCollection: false,
      }),
    ).toEqual({
      kind: 'expired',
      errorKey: 'skills.error.candidate-expired',
      toast: { labelKey: 'skills.error.candidate-expired', variant: 'danger' },
    });
  });

  test('opens a newly installed single non-collection skill with success toast', () => {
    expect(
      summarizeCherryinInstallOutcome({
        itemsCount: 1,
        installedSkillIds: ['skill-1'],
        failures: {},
        isCollection: false,
      }),
    ).toEqual({
      kind: 'opened_single',
      skillId: 'skill-1',
      toast: { labelKey: 'skills.toast.installed', variant: 'success' },
    });
  });

  test('surfaces concrete failure key when a single skill install fails', () => {
    expect(
      summarizeCherryinInstallOutcome({
        itemsCount: 1,
        installedSkillIds: [],
        failures: { 'cand-1': 'already-installed' },
        isCollection: false,
      }),
    ).toEqual({
      kind: 'single_failed',
      errorKey: 'skills.error.already-installed',
      failedIds: ['cand-1'],
      toast: { labelKey: 'skills.error.already-installed', variant: 'danger' },
    });

    expect(
      summarizeCherryinInstallOutcome({
        itemsCount: 1,
        installedSkillIds: [],
        failures: { 'cand-2': 'package-invalid' },
        isCollection: true,
      }),
    ).toEqual({
      kind: 'single_failed',
      errorKey: 'skills.error.package-invalid',
      failedIds: ['cand-2'],
      toast: { labelKey: 'skills.error.package-invalid', variant: 'danger' },
    });
  });

  test('returns aggregate installResult for multi-item batches and single collection successes', () => {
    expect(
      summarizeCherryinInstallOutcome({
        itemsCount: 2,
        installedSkillIds: ['skill-a'],
        failures: { 'cand-b': 'source-unreachable' },
        isCollection: true,
      }),
    ).toEqual({
      kind: 'batch_result',
      failedIds: ['cand-b'],
      toast: {
        labelKey: 'skills.marketplace.installResult',
        params: { installed: 1, failed: 1 },
        variant: 'danger',
      },
    });

    expect(
      summarizeCherryinInstallOutcome({
        itemsCount: 1,
        installedSkillIds: ['skill-a'],
        failures: {},
        isCollection: true,
      }),
    ).toEqual({
      kind: 'batch_result',
      failedIds: [],
      toast: {
        labelKey: 'skills.marketplace.installResult',
        params: { installed: 1, failed: 0 },
        variant: 'success',
      },
    });
  });

  test('maps every SkillsErrorCode to a valid translated skills.error.* key', () => {
    expect(skillErrorTranslationKey('package-too-large')).toBe('skills.error.package-too-large');
    expect(skillErrorTranslationKey('storage-unavailable')).toBe('skills.error.source-unreachable');
    expect(skillErrorTranslationKey('content-changed')).toBe('skills.error.package-invalid');
  });
});
