import type { SkillCandidate } from '@/shared/data/types/skill';

export type CherryinInstallPlan =
  | { kind: 'feedback'; messageKey: string; variant: 'danger' }
  | { kind: 'install'; items: SkillCandidate[] }
  | { kind: 'open'; skillId: string }
  | { kind: 'reveal_collection' };

export function planCherryinSkillAction({
  members,
  isCollection,
  isInstalled,
  selected,
}: {
  members: readonly SkillCandidate[];
  isCollection: boolean;
  isInstalled: (candidate: SkillCandidate) => string | undefined;
  selected: ReadonlySet<string>;
}): CherryinInstallPlan {
  if (members.length === 0) {
    return {
      kind: 'feedback',
      messageKey: 'skills.marketplace.noInstallablePackage',
      variant: 'danger',
    };
  }

  if (!isCollection) {
    const item = members[0]!;
    const skillId = isInstalled(item);
    return skillId ? { kind: 'open', skillId } : { kind: 'install', items: [item] };
  }

  const items = members.filter((item) => selected.has(item.candidateId) && !isInstalled(item));
  return items.length ? { kind: 'install', items } : { kind: 'reveal_collection' };
}
