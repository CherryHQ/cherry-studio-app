import type { SkillCandidate } from '@/shared/data/types/skill';

import { planCherryinSkillAction } from '../cherryinInstallPlan';

const candidate = (name: string): SkillCandidate => ({
  candidateId: name,
  name,
  description: 'Desc',
  source: { registry: 'cherryin', locator: name, revision: '1', url: null },
  tags: [],
  author: null,
  version: null,
  installedSkillId: null,
});

const notInstalled = () => undefined;

test('returns feedback if no Skill package was found', () => {
  expect(
    planCherryinSkillAction({
      members: [],
      isCollection: false,
      isInstalled: notInstalled,
      selected: new Set(),
    }),
  ).toMatchObject({ kind: 'feedback', messageKey: 'skills.marketplace.noInstallablePackage' });
});

test('opens an installed single Skill and installs a new one', () => {
  const single = {
    members: [candidate('notes')],
    isCollection: false,
    selected: new Set<string>(),
  };
  expect(planCherryinSkillAction({ ...single, isInstalled: () => 'installed' })).toEqual({
    kind: 'open',
    skillId: 'installed',
  });
  expect(planCherryinSkillAction({ ...single, isInstalled: notInstalled })).toEqual({
    kind: 'install',
    items: single.members,
  });
});

test('reveals a collection from candidate metadata and installs only selected new members', () => {
  const a = candidate('a');
  const b = candidate('b');
  const c = candidate('c');
  const collection = {
    members: [a, b, c],
    isCollection: true,
    isInstalled: (item: SkillCandidate) => (item === c ? 'installed-c' : undefined),
  };
  expect(planCherryinSkillAction({ ...collection, selected: new Set() })).toEqual({
    kind: 'reveal_collection',
  });
  expect(planCherryinSkillAction({ ...collection, selected: new Set(['b', 'c']) })).toEqual({
    kind: 'install',
    items: [b],
  });
});
